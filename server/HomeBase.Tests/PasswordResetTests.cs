using System.Net;
using System.Net.Http.Json;
using HomeBase.Api.Data;
using HomeBase.Api.Features;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace HomeBase.Tests;

[Collection("app")]
public class PasswordResetTests(AppFixture fixture)
{
    private const string OldPassword = "test-password";
    private const string NewPassword = "a-new-password";

    private record MeDto(Guid Id, string Email);
    private record CodeDto(string Code, DateTimeOffset ExpiresAt);
    private record Person(HttpClient Client, Guid Id, string Email);

    private async Task<Person> Register(string name)
    {
        var client = await fixture.SignedIn(name);
        var me = await client.GetFromJsonAsync<MeDto>("/api/me");
        return new Person(client, me!.Id, me.Email);
    }

    private async Task<(Person Owner, Person Member)> Family()
    {
        var owner = await Register("Mom");
        var member = await Register("Sam");
        await owner.Client.PostAsJsonAsync("/api/household", new { name = "Our home" });
        var household = await owner.Client.GetFromJsonAsync<HouseholdDto>("/api/household");
        var join = await member.Client.PostAsJsonAsync("/api/household/join", new { code = household!.InviteCode });
        join.EnsureSuccessStatusCode();
        return (owner, member);
    }

    private static Task<HttpResponseMessage> AskForCode(Person asker, Person target) =>
        asker.Client.PostAsync($"/api/household/members/{target.Id}/reset-code", null);

    private static async Task<string> CodeFor(Person owner, Person target)
    {
        var response = await AskForCode(owner, target);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<CodeDto>())!.Code;
    }

    private static Task<HttpResponseMessage> Reset(HttpClient client, string email, string code, string password = NewPassword) =>
        client.PostAsJsonAsync("/api/auth/reset", new { email, code, password });

    private async Task<HttpStatusCode> SignIn(string email, string password) =>
        (await fixture.Client().PostAsJsonAsync("/api/auth/login", new { email, password })).StatusCode;

    private async Task<T> Database<T>(Func<AppDbContext, Task<T>> work)
    {
        using var scope = fixture.App.Services.CreateScope();
        return await work(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    private static string WrongVersionOf(string code) => (code[0] == 'A' ? 'B' : 'A') + code[1..];

    [Fact]
    public async Task A_code_from_the_owner_sets_a_new_password_and_signs_in()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);
        var phone = fixture.Client();

        // As a person might type it.
        var reset = await Reset(phone, member.Email.ToUpperInvariant(), $" {code[..4].ToLowerInvariant()}-{code[4..]} ");

        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);
        Assert.Equal(member.Id, (await phone.GetFromJsonAsync<MeDto>("/api/me"))!.Id);
        Assert.Equal(HttpStatusCode.NoContent, await SignIn(member.Email, NewPassword));
        Assert.Equal(HttpStatusCode.Unauthorized, await SignIn(member.Email, OldPassword));
    }

    [Fact]
    public async Task A_reset_signs_out_that_persons_other_phones_at_once_and_stops_their_alerts()
    {
        var (owner, member) = await Family();
        foreach (var person in new[] { owner, member })
        {
            var subscribe = await person.Client.PostAsJsonAsync("/api/push/subscription",
                new { endpoint = $"https://web.push.apple.com/{person.Id}", p256dh = "key", auth = "auth" });
            subscribe.EnsureSuccessStatusCode();
        }

        var reset = await Reset(fixture.Client(), member.Email, await CodeFor(owner, member));

        Assert.Equal(HttpStatusCode.NoContent, reset.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await member.Client.GetAsync("/api/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await member.Client.GetAsync("/api/household")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await owner.Client.GetAsync("/api/me")).StatusCode);
        Assert.Equal([owner.Id], await Database(db => db.PushDevices
            .Where(d => d.UserId == owner.Id || d.UserId == member.Id).Select(d => d.UserId).ToListAsync()));

        // The signed-out phone can be used again with the new password.
        await member.Client.PostAsJsonAsync("/api/auth/login", new { email = member.Email, password = NewPassword });
        Assert.Equal(HttpStatusCode.OK, (await member.Client.GetAsync("/api/me")).StatusCode);
    }

    [Fact]
    public async Task Only_the_owner_can_make_a_code_and_only_for_their_own_household()
    {
        var (owner, member) = await Family();
        var (otherOwner, otherMember) = await Family();
        var loner = await Register("Loner");
        var visitor = new Person(fixture.Client(), Guid.Empty, "");

        Assert.Equal(HttpStatusCode.Forbidden, (await AskForCode(member, owner)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await AskForCode(member, member)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskForCode(owner, otherMember)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskForCode(owner, otherOwner)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskForCode(owner, loner)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskForCode(loner, member)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await AskForCode(visitor, member)).StatusCode);

        var ids = new[] { owner.Id, member.Id, otherOwner.Id, otherMember.Id, loner.Id };
        Assert.False(await Database(db => db.PasswordResetCodes.AnyAsync(r => ids.Contains(r.UserId))));
    }

    [Fact]
    public async Task An_owner_cannot_make_a_code_for_themselves()
    {
        var (owner, _) = await Family();

        Assert.Equal(HttpStatusCode.BadRequest, (await AskForCode(owner, owner)).StatusCode);

        Assert.False(await Database(db => db.PasswordResetCodes.AnyAsync(r => r.UserId == owner.Id)));
    }

    [Fact]
    public async Task A_code_an_owner_made_for_themselves_earlier_no_longer_works()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);
        // The code is good, but now belongs to the owner, as the first version allowed.
        await Database(db => db.PasswordResetCodes.Where(r => r.UserId == member.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(r => r.UserId, owner.Id)));

        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), owner.Email, code)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await SignIn(owner.Email, OldPassword));
    }

    [Fact]
    public async Task A_code_works_once_even_when_sent_twice_at_the_same_moment()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);

        var both = await Task.WhenAll(
            Reset(fixture.Client(), member.Email, code, "first-password"),
            Reset(fixture.Client(), member.Email, code, "second-password"));

        Assert.Single(both, r => r.StatusCode == HttpStatusCode.NoContent);
        Assert.Single(both, r => r.StatusCode == HttpStatusCode.BadRequest);
        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), member.Email, code)).StatusCode);
    }

    [Fact]
    public async Task A_code_stops_working_after_too_many_wrong_tries()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);

        for (var i = 0; i < PasswordResets.MaxAttempts; i++)
            Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), member.Email, WrongVersionOf(code))).StatusCode);

        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), member.Email, code)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await SignIn(member.Email, OldPassword));

        var fresh = await CodeFor(owner, member);
        Assert.Equal(HttpStatusCode.NoContent, (await Reset(fixture.Client(), member.Email, fresh)).StatusCode);
    }

    [Fact]
    public async Task Guesses_sent_together_all_count()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);

        await Task.WhenAll(Enumerable.Range(0, 12).Select(_ => Reset(fixture.Client(), member.Email, WrongVersionOf(code))));

        Assert.Equal(PasswordResets.MaxAttempts, await Database(db =>
            db.PasswordResetCodes.Where(r => r.UserId == member.Id).Select(r => r.Attempts).SingleAsync()));
    }

    [Fact]
    public async Task A_code_expires_after_half_an_hour()
    {
        var (owner, member) = await Family();
        var made = await (await AskForCode(owner, member)).Content.ReadFromJsonAsync<CodeDto>();
        Assert.InRange(made!.ExpiresAt - DateTimeOffset.UtcNow, TimeSpan.FromMinutes(29), TimeSpan.FromMinutes(30.1));

        await Database(db => db.PasswordResetCodes.Where(r => r.UserId == member.Id)
            .ExecuteUpdateAsync(set => set.SetProperty(r => r.ExpiresAt, DateTimeOffset.UtcNow.AddSeconds(-1))));

        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), member.Email, made.Code)).StatusCode);
    }

    [Fact]
    public async Task A_new_code_replaces_the_old_one_and_a_code_only_fits_its_own_account()
    {
        var (owner, member) = await Family();
        var first = await CodeFor(owner, member);
        var second = await CodeFor(owner, member);

        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), member.Email, first)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), owner.Email, second)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Reset(fixture.Client(), member.Email, second)).StatusCode);
    }

    [Fact]
    public async Task The_reply_does_not_show_whether_an_account_exists()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);

        var replies = new[]
        {
            await Reset(fixture.Client(), "nobody@example.test", code),     // no account
            await Reset(fixture.Client(), owner.Email, code),               // account, no code
            await Reset(fixture.Client(), member.Email, WrongVersionOf(code)), // account, wrong code
        };

        Assert.All(replies, r => Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode));
        var details = new List<string>();
        foreach (var reply in replies)
            details.Add((await reply.Content.ReadFromJsonAsync<ProblemDto>())!.Detail);
        Assert.Single(details.Distinct());
    }

    private record ProblemDto(string Detail);

    [Fact]
    public async Task A_password_that_is_too_short_does_not_use_up_a_try()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);

        for (var i = 0; i <= PasswordResets.MaxAttempts; i++)
            Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), member.Email, code, "short")).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await Reset(fixture.Client(), member.Email, code)).StatusCode);
    }

    [Fact]
    public async Task The_code_is_not_stored_as_written()
    {
        var (owner, member) = await Family();
        var code = await CodeFor(owner, member);

        var stored = await Database(db => db.PasswordResetCodes.Where(r => r.UserId == member.Id).Select(r => r.CodeHash).SingleAsync());

        Assert.DoesNotContain(code, stored);
    }

    [Fact]
    public async Task A_reset_ends_a_sign_in_lockout()
    {
        var (owner, member) = await Family();
        for (var i = 0; i < 5; i++) await SignIn(member.Email, "wrong-password");
        Assert.Equal(HttpStatusCode.Unauthorized, await SignIn(member.Email, OldPassword));

        await Reset(fixture.Client(), member.Email, await CodeFor(owner, member));

        Assert.Equal(HttpStatusCode.NoContent, await SignIn(member.Email, NewPassword));
    }

    [Fact]
    public async Task Repeated_reset_attempts_are_limited()
    {
        await using var app = fixture.CreateApp(requestsPerMinute: 2);
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-HomeBase", "1");

        await Reset(client, "nobody@example.test", "ABCDEFGH");
        await Reset(client, "nobody@example.test", "ABCDEFGH");

        Assert.Equal(HttpStatusCode.TooManyRequests, (await Reset(client, "nobody@example.test", "ABCDEFGH")).StatusCode);
    }

    private record BackupDto(DateTimeOffset CreatedAt, DateTimeOffset? UsedAt);
    private record FamilyDto(BackupDto? BackupCode);

    private static Task<HttpResponseMessage> AskForBackup(Person asker, string password = OldPassword) =>
        asker.Client.PostAsJsonAsync("/api/household/backup-code", new { password });

    private static async Task<string> BackupFor(Person owner, string password = OldPassword)
    {
        var response = await AskForBackup(owner, password);
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<CodeDto>())!.Code;
    }

    private static async Task<BackupDto?> BackupStatus(HttpClient client) =>
        (await client.GetFromJsonAsync<FamilyDto>("/api/household"))!.BackupCode;

    [Fact]
    public async Task A_backup_code_lets_the_owner_back_in_once_and_signs_out_other_phones()
    {
        var (owner, member) = await Family();
        Assert.Null(await BackupStatus(owner.Client));
        var code = await BackupFor(owner);
        Assert.Null((await BackupStatus(owner.Client))!.UsedAt);
        Assert.Null(await BackupStatus(member.Client));
        var phone = fixture.Client();

        var reset = await Reset(phone, owner.Email, $" {code.ToLowerInvariant().Replace('-', ' ')} ");

        Assert.Equal(HttpStatusCode.OK, reset.StatusCode);
        Assert.Contains("usedBackupCode", await reset.Content.ReadAsStringAsync());
        Assert.NotNull((await BackupStatus(phone))!.UsedAt);
        Assert.Equal(HttpStatusCode.Unauthorized, (await owner.Client.GetAsync("/api/me")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, await SignIn(owner.Email, NewPassword));
        Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), owner.Email, code)).StatusCode);

        // A new one can be made, and it works.
        var next = await BackupFor(owner with { Client = phone }, NewPassword);
        Assert.Null((await BackupStatus(phone))!.UsedAt);
        Assert.Equal(HttpStatusCode.OK, (await Reset(fixture.Client(), owner.Email, next)).StatusCode);
    }

    [Fact]
    public async Task A_backup_code_sent_twice_at_the_same_moment_works_once()
    {
        var (owner, _) = await Family();
        var code = await BackupFor(owner);

        var both = await Task.WhenAll(
            Reset(fixture.Client(), owner.Email, code, "first-password"),
            Reset(fixture.Client(), owner.Email, code, "second-password"));

        Assert.Single(both, r => r.StatusCode == HttpStatusCode.OK);
        Assert.Single(both, r => r.StatusCode == HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Making_a_backup_code_needs_the_owner_and_their_current_password()
    {
        var (owner, member) = await Family();
        var loner = await Register("Loner");
        var code = await BackupFor(owner);

        Assert.Equal(HttpStatusCode.BadRequest, (await AskForBackup(owner, "wrong-password")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await AskForBackup(owner, "")).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await AskForBackup(member)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AskForBackup(loner)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await AskForBackup(new Person(fixture.Client(), Guid.Empty, ""))).StatusCode);

        // None of that replaced the code already made.
        Assert.Equal(HttpStatusCode.OK, (await Reset(fixture.Client(), owner.Email, code)).StatusCode);
    }

    [Fact]
    public async Task Guessing_the_password_to_make_a_backup_code_locks_out()
    {
        var (owner, _) = await Family();
        for (var i = 0; i < 5; i++) await AskForBackup(owner, "wrong-password");

        Assert.Equal(HttpStatusCode.BadRequest, (await AskForBackup(owner)).StatusCode);
        Assert.Null(await BackupStatus(owner.Client));
    }

    [Fact]
    public async Task Wrong_guesses_do_not_destroy_a_backup_code()
    {
        var (owner, _) = await Family();
        var code = await BackupFor(owner);

        for (var i = 0; i < PasswordResets.MaxAttempts * 2; i++)
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), owner.Email, WrongVersionOf(code))).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await Reset(fixture.Client(), owner.Email, "ABCDEFGH")).StatusCode);
        }

        Assert.Equal(HttpStatusCode.OK, (await Reset(fixture.Client(), owner.Email, code)).StatusCode);
    }

    [Fact]
    public async Task A_backup_code_and_a_normal_code_leave_each_other_alone()
    {
        var (owner, member) = await Family();
        var backup = await BackupFor(owner);
        var normal = await CodeFor(owner, member);

        // A guess as long as a backup code does not use up the normal code's tries.
        for (var i = 0; i < PasswordResets.MaxAttempts; i++) await Reset(fixture.Client(), member.Email, WrongVersionOf(backup));
        Assert.Equal(HttpStatusCode.NoContent, (await Reset(fixture.Client(), member.Email, normal)).StatusCode);

        // Making and using a normal code kept the backup, and making or using a backup keeps a normal code.
        var secondNormal = await CodeFor(owner, member);
        var phone = fixture.Client();
        Assert.Equal(HttpStatusCode.OK, (await Reset(phone, owner.Email, backup)).StatusCode);
        await BackupFor(owner with { Client = phone }, NewPassword);
        Assert.Equal(HttpStatusCode.NoContent, (await Reset(fixture.Client(), member.Email, secondNormal)).StatusCode);
    }

    [Fact]
    public async Task A_new_backup_code_replaces_the_old_one_and_failures_all_look_the_same()
    {
        var (owner, member) = await Family();
        var old = await BackupFor(owner);
        var code = await BackupFor(owner);

        var replies = new[]
        {
            await Reset(fixture.Client(), owner.Email, old),
            await Reset(fixture.Client(), member.Email, code),
            await Reset(fixture.Client(), "nobody@example.test", code),
            await Reset(fixture.Client(), owner.Email, "ABCDEFGH"),
        };

        Assert.All(replies, r => Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode));
        var details = new List<string>();
        foreach (var reply in replies)
            details.Add((await reply.Content.ReadFromJsonAsync<ProblemDto>())!.Detail);
        Assert.Single(details.Distinct());
        Assert.Equal(HttpStatusCode.OK, (await Reset(fixture.Client(), owner.Email, code)).StatusCode);
    }

    [Fact]
    public async Task A_backup_code_is_long_and_not_stored_as_written()
    {
        var (owner, _) = await Family();
        var code = await BackupFor(owner);

        var stored = await Database(db => db.BackupCodes.Where(b => b.UserId == owner.Id).Select(b => b.CodeHash).SingleAsync());

        Assert.Equal(PasswordResets.BackupCodeLength, code.Replace("-", "").Length);
        Assert.DoesNotContain(code, stored);
        Assert.DoesNotContain(code.Replace("-", ""), stored);
    }
}
