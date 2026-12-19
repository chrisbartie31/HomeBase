using System.Net;
using System.Net.Http.Json;
using HomeBase.Api.Data;
using HomeBase.Api.Features.Notifications;

namespace HomeBase.Tests;

public record ReminderDto(Guid Id, string Title, DateTimeOffset DueAt, string Repeat, List<Guid> AssigneeIds);
public record MeDto(Guid Id);

[Collection("app")]
public class NotificationTests(AppFixture fixture)
{
    private record Person(HttpClient Client, Guid Id, string Phone);

    private async Task<Person> WithPhone(HttpClient client)
    {
        var phone = $"https://web.push.apple.com/{Guid.NewGuid():N}";
        (await client.PostAsJsonAsync("/api/push/subscription", new { endpoint = phone, p256dh = "key", auth = "secret" }))
            .EnsureSuccessStatusCode();
        return new Person(client, (await client.GetFromJsonAsync<MeDto>("/api/me"))!.Id, phone);
    }

    private async Task<(Person Mom, Person Sam)> Family()
    {
        var mom = await fixture.SignedIn("Mom");
        var sam = await fixture.SignedIn("Sam");
        await mom.PostAsJsonAsync("/api/household", new { name = "Our home" });
        var household = await mom.GetFromJsonAsync<HouseholdDto>("/api/household");
        await sam.PostAsJsonAsync("/api/household/join", new { code = household!.InviteCode });
        return (await WithPhone(mom), await WithPhone(sam));
    }

    private static Task<HttpResponseMessage> Remind(Person from, DateTimeOffset dueAt, string repeat = "Never", params Guid[] who) =>
        from.Client.PostAsJsonAsync("/api/reminders", new { title = "Take bins out", dueAt, repeat, assigneeIds = who });

    private static Task<List<ReminderDto>?> List(Person person) =>
        person.Client.GetFromJsonAsync<List<ReminderDto>>("/api/reminders");

    private static Task<HttpResponseMessage> Change(
        Person from, Guid id, DateTimeOffset dueAt, string repeat = "Never", string title = "Take bins out", params Guid[] who) =>
        from.Client.PutAsJsonAsync($"/api/reminders/{id}", new { title, dueAt, repeat, assigneeIds = who });

    [Fact]
    public async Task Another_family_member_can_change_what_and_who()
    {
        var (mom, sam) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due, "Never", mom.Id);
        var id = Assert.Single((await List(mom))!).Id;

        (await Change(sam, id, due, title: "Water plants", who: [mom.Id, sam.Id])).EnsureSuccessStatusCode();

        var edited = Assert.Single((await List(mom))!);
        Assert.Equal("Water plants", edited.Title);
        Assert.Equal(new[] { mom.Id, sam.Id }.Order(), edited.AssigneeIds.Order());

        (await Change(sam, id, due, title: "Water plants", who: [sam.Id])).EnsureSuccessStatusCode();
        await fixture.RunJob(due.AddSeconds(1));

        Assert.Equal("Water plants", Assert.Single(fixture.Push.To(sam.Phone)).Body);
        Assert.Empty(fixture.Push.To(mom.Phone));
    }

    [Fact]
    public async Task A_new_time_moves_the_alert()
    {
        var (mom, sam) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due, "Never", sam.Id);
        var id = Assert.Single((await List(mom))!).Id;

        (await Change(mom, id, due.AddHours(2), who: [sam.Id])).EnsureSuccessStatusCode();

        await fixture.RunJob(due.AddSeconds(1));
        Assert.Empty(fixture.Push.To(sam.Phone));
        await fixture.RunJob(due.AddHours(2).AddSeconds(1));
        Assert.Single(fixture.Push.To(sam.Phone));
    }

    [Fact]
    public async Task A_sent_reminder_alerts_again_only_if_its_time_changes()
    {
        var (mom, sam) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due, "Never", sam.Id);
        var id = Assert.Single((await List(mom))!).Id;
        await fixture.RunJob(due.AddSeconds(1));

        (await Change(mom, id, due, title: "Bins", who: [sam.Id])).EnsureSuccessStatusCode();
        await fixture.RunJob(due.AddMinutes(1));
        Assert.Single(fixture.Push.To(sam.Phone));

        (await Change(mom, id, due.AddDays(1), who: [sam.Id])).EnsureSuccessStatusCode();
        await fixture.RunJob(due.AddDays(1).AddSeconds(1));
        Assert.Equal(2, fixture.Push.To(sam.Phone).Count);
    }

    [Fact]
    public async Task Repeating_can_be_turned_on_and_off()
    {
        var (mom, sam) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due, "Never", sam.Id);
        var id = Assert.Single((await List(mom))!).Id;

        (await Change(mom, id, due, "Daily", who: [sam.Id])).EnsureSuccessStatusCode();
        await fixture.RunJob(due.AddSeconds(1));
        var next = Assert.Single((await List(mom))!);
        Assert.Equal("Daily", next.Repeat);
        Assert.Equal(due.AddDays(1), next.DueAt, TimeSpan.FromSeconds(1));

        (await Change(mom, id, next.DueAt, who: [sam.Id])).EnsureSuccessStatusCode();
        await fixture.RunJob(due.AddDays(1).AddSeconds(1));
        await fixture.RunJob(due.AddDays(2).AddSeconds(1));

        Assert.Equal(2, fixture.Push.To(sam.Phone).Count);
    }

    [Fact]
    public async Task Changing_the_time_of_day_keeps_the_day_of_the_month()
    {
        var (mom, _) = await Family();
        // 31 January at 08:00 in the household's time zone, a couple of years ahead.
        var first = new DateTimeOffset(DateTime.UtcNow.Year + 2, 1, 31, 8, 0, 0, TimeSpan.FromHours(2)).ToUniversalTime();
        await Remind(mom, first, "Monthly");
        var id = Assert.Single((await List(mom))!).Id;
        await fixture.RunJob(first.AddSeconds(1));
        var february = Assert.Single((await List(mom))!).DueAt;

        (await Change(mom, id, february.AddHours(1), "Monthly")).EnsureSuccessStatusCode();
        await fixture.RunJob(february.AddHours(1).AddSeconds(1));

        var march = new DateTimeOffset(first.Year, 3, 31, 9, 0, 0, TimeSpan.FromHours(2));
        Assert.Equal(march, Assert.Single((await List(mom))!).DueAt);
    }

    [Fact]
    public async Task A_reminder_cannot_be_changed_by_outsiders_or_to_something_invalid()
    {
        var (mom, _) = await Family();
        var (neighbour, _) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due);
        var before = Assert.Single((await List(mom))!);

        var outsider = await Change(neighbour, before.Id, due, title: "Changed");
        var past = await Change(mom, before.Id, DateTimeOffset.UtcNow.AddHours(-1));
        var blank = await Change(mom, before.Id, due, title: " ");
        var stranger = await Change(mom, before.Id, due, who: [neighbour.Id]);

        Assert.Equal(HttpStatusCode.NotFound, outsider.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, past.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, blank.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, stranger.StatusCode);
        var after = Assert.Single((await List(mom))!);
        Assert.Equal((before.Title, before.DueAt), (after.Title, after.DueAt));
    }

    [Fact]
    public async Task A_due_reminder_is_sent_once_to_the_people_it_is_for()
    {
        var (mom, sam) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        (await Remind(mom, due, "Never", sam.Id)).EnsureSuccessStatusCode();

        await fixture.RunJob(due.AddMinutes(-1));
        Assert.Empty(fixture.Push.To(sam.Phone));

        await fixture.RunJob(due.AddSeconds(1));
        await fixture.RunJob(due.AddMinutes(1));

        Assert.Equal("Take bins out", Assert.Single(fixture.Push.To(sam.Phone)).Body);
        Assert.Empty(fixture.Push.To(mom.Phone));
    }

    [Fact]
    public async Task A_weekly_reminder_moves_to_the_next_week()
    {
        var (mom, sam) = await Family();
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due, "Weekly");

        await fixture.RunJob(due.AddSeconds(1));

        var reminder = Assert.Single((await List(mom))!);
        Assert.Equal(due.AddDays(7), reminder.DueAt, TimeSpan.FromSeconds(1));
        Assert.Single(fixture.Push.To(sam.Phone));
    }

    [Fact]
    public void A_monthly_reminder_on_the_31st_returns_to_the_31st()
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById("Africa/Johannesburg");
        var first = new DateTimeOffset(2027, 1, 31, 8, 0, 0, TimeSpan.FromHours(2));

        var february = NotificationJob.NextAfter(first, first, Repeat.Monthly, zone);
        var march = NotificationJob.NextAfter(february, first, Repeat.Monthly, zone);

        Assert.Equal(new DateTimeOffset(2027, 2, 28, 8, 0, 0, TimeSpan.FromHours(2)), february);
        Assert.Equal(new DateTimeOffset(2027, 3, 31, 8, 0, 0, TimeSpan.FromHours(2)), march);
    }

    [Fact]
    public async Task Shopping_additions_arrive_as_one_alert_after_a_quiet_spell()
    {
        var (mom, sam) = await Family();
        foreach (var name in new[] { "Milk", "Bread", "Eggs", "Rice" })
            await mom.Client.PostAsJsonAsync("/api/shopping", new { name });

        await fixture.RunJob(DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.Empty(fixture.Push.To(sam.Phone));

        await fixture.RunJob(DateTimeOffset.UtcNow.AddMinutes(6));
        await fixture.RunJob(DateTimeOffset.UtcNow.AddMinutes(7));

        var alert = Assert.Single(fixture.Push.To(sam.Phone));
        Assert.Equal("Mom added 4 items: Milk, Bread, Eggs and 1 more", alert.Body);
        Assert.Empty(fixture.Push.To(mom.Phone));
    }

    [Fact]
    public void The_database_is_only_checked_when_something_is_due()
    {
        var now = DateTimeOffset.UtcNow;
        var schedule = new NotificationSchedule();

        Assert.True(schedule.TakeIfDue(now));
        schedule.CheckBy(now.AddHours(2));
        schedule.CheckBy(now.AddHours(1));

        Assert.False(schedule.TakeIfDue(now.AddMinutes(59)));
        Assert.True(schedule.TakeIfDue(now.AddHours(1)));
        Assert.False(schedule.TakeIfDue(now.AddHours(3)));
    }

    [Fact]
    public async Task A_phone_that_no_longer_exists_is_forgotten()
    {
        var (mom, sam) = await Family();
        fixture.Push.Gone[sam.Phone] = true;
        var due = DateTimeOffset.UtcNow.AddHours(1);
        await Remind(mom, due, "Daily", sam.Id);

        await fixture.RunJob(due.AddSeconds(1));
        fixture.Push.Gone.TryRemove(sam.Phone, out _);
        await fixture.RunJob(due.AddDays(1).AddSeconds(1));

        Assert.Empty(fixture.Push.To(sam.Phone));
    }

    [Fact]
    public async Task One_household_cannot_change_or_assign_anothers_reminders()
    {
        var (mom, sam) = await Family();
        var (neighbour, _) = await Family();
        await Remind(mom, DateTimeOffset.UtcNow.AddHours(1));
        var reminder = Assert.Single((await List(mom))!);

        Assert.Empty((await List(neighbour))!);
        var delete = await neighbour.Client.DeleteAsync($"/api/reminders/{reminder.Id}");
        var assign = await Remind(neighbour, DateTimeOffset.UtcNow.AddHours(1), "Never", sam.Id);

        Assert.Equal(HttpStatusCode.NotFound, delete.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, assign.StatusCode);
    }

    [Theory]
    [InlineData("http://web.push.apple.com/x")]
    [InlineData("https://localhost/x")]
    [InlineData("https://web.push.apple.com.evil.test/x")]
    [InlineData("https://169.254.169.254/latest")]
    public async Task Only_real_push_services_are_accepted(string endpoint)
    {
        var client = await fixture.SignedIn("Mom");

        var response = await client.PostAsJsonAsync("/api/push/subscription", new { endpoint, p256dh = "key", auth = "secret" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
