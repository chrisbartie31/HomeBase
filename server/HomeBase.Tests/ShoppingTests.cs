using System.Net;
using System.Net.Http.Json;
using HomeBase.Api.Data;
using HomeBase.Api.Features;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HomeBase.Tests;

public record ItemDto(Guid Id, string Name, string? Quantity, string AddedBy, bool Checked);
public record SuggestionDto(string Name, string? Quantity);
public record ProfileDto(Guid Id, HomeDto Household);
public record HomeDto(Guid Id);
public record ClearedDto(List<Guid> Kept);

[Collection("app")]
public class ShoppingTests(AppFixture fixture)
{
    private async Task<HttpClient> Owner(string name)
    {
        var client = await fixture.SignedIn(name);
        (await client.PostAsJsonAsync("/api/household", new { name })).EnsureSuccessStatusCode();
        return client;
    }

    private static Task<List<SuggestionDto>?> Suggestions(HttpClient client) =>
        client.GetFromJsonAsync<List<SuggestionDto>>("/api/shopping/suggestions");

    private static Task<List<ItemDto>?> List(HttpClient client) =>
        client.GetFromJsonAsync<List<ItemDto>>("/api/shopping");

    [Fact]
    public async Task An_add_sent_again_after_a_lost_reply_changes_nothing()
    {
        var mom = await Owner("Mom");
        var add = new { name = "Milk", clientId = Guid.NewGuid() };

        // Two at once, as when a slow first try is still running.
        var replies = await Task.WhenAll(mom.PostAsJsonAsync("/api/shopping", add), mom.PostAsJsonAsync("/api/shopping", add));

        Assert.All(replies, r => Assert.True(r.IsSuccessStatusCode));
        var item = Assert.Single((await List(mom))!);
        Assert.Single((await Suggestions(mom))!);

        // Someone removes it before the phone hears it was added.
        await mom.DeleteAsync($"/api/shopping/{item.Id}");
        Assert.True((await mom.PostAsJsonAsync("/api/shopping", add)).IsSuccessStatusCode);
        Assert.Empty((await List(mom))!);

        // Another household's key is its own.
        var neighbour = await Owner("Neighbour");
        await neighbour.PostAsJsonAsync("/api/shopping", add);
        Assert.Single((await List(neighbour))!);
    }

    [Fact]
    public async Task A_waiting_item_cannot_land_in_another_account_or_household()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var theirs = await neighbour.GetFromJsonAsync<ProfileDto>("/api/me");
        var mine = await mom.GetFromJsonAsync<ProfileDto>("/api/me");

        var otherUser = await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk", userId = theirs!.Id });
        var otherHome = await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk", householdId = theirs.Household.Id });

        Assert.Equal(HttpStatusCode.Forbidden, otherUser.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, otherHome.StatusCode);
        Assert.Empty((await List(mom))!);
        Assert.Empty((await List(neighbour))!);

        var own = await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk", userId = mine!.Id, householdId = mine.Household.Id });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
    }

    [Fact]
    public async Task Items_can_be_added_ticked_and_removed()
    {
        var mom = await Owner("Mom");

        await mom.PostAsJsonAsync("/api/shopping", new { name = " Milk ", quantity = "2 L" });
        var item = Assert.Single((await List(mom))!);
        Assert.Equal(("Milk", "2 L", "Mom", false), (item.Name, item.Quantity, item.AddedBy, item.Checked));

        await mom.PatchAsJsonAsync($"/api/shopping/{item.Id}", new { @checked = true });
        Assert.True(Assert.Single((await List(mom))!).Checked);

        await mom.DeleteAsync($"/api/shopping/{item.Id}");
        Assert.Empty((await List(mom))!);
    }

    [Fact]
    public async Task One_household_cannot_see_or_change_anothers_items()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk" });
        var item = Assert.Single((await List(mom))!);

        Assert.Empty((await List(neighbour))!);
        var patch = await neighbour.PatchAsJsonAsync($"/api/shopping/{item.Id}", new { name = "Changed" });
        var delete = await neighbour.DeleteAsync($"/api/shopping/{item.Id}");

        Assert.Equal(HttpStatusCode.NotFound, patch.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, delete.StatusCode);
        Assert.Equal("Milk", Assert.Single((await List(mom))!).Name);
    }

    [Fact]
    public async Task Names_are_suggested_after_removal_with_the_most_added_first()
    {
        var mom = await Owner("Mom");
        await mom.PostAsJsonAsync("/api/shopping", new { name = "Bread" });
        await mom.PostAsJsonAsync("/api/shopping", new { name = "milk", quantity = "2 L" });
        await mom.PostAsJsonAsync("/api/shopping", new { name = " Milk " });
        await mom.PostAsJsonAsync("/api/shopping", new { name = "Eggs" });
        foreach (var item in (await List(mom))!)
            (await mom.DeleteAsync($"/api/shopping/{item.Id}")).EnsureSuccessStatusCode();

        // One entry for both spellings, keeping the latest one and the last quantity given.
        // Names added equally often come newest first.
        Assert.Equal(
            [new SuggestionDto("Milk", "2 L"), new SuggestionDto("Eggs", null), new SuggestionDto("Bread", null)],
            await Suggestions(mom));
    }

    [Fact]
    public async Task One_household_is_never_offered_anothers_names()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk", quantity = "2 L" });
        await neighbour.PostAsJsonAsync("/api/shopping", new { name = "milk", quantity = "6" });
        await neighbour.PostAsJsonAsync("/api/shopping", new { name = "Candles" });

        Assert.Equal([new SuggestionDto("Milk", "2 L")], await Suggestions(mom));
    }

    private static async Task<ItemDto> Add(HttpClient client, string name, string? quantity = null)
    {
        (await client.PostAsJsonAsync("/api/shopping", new { name, quantity })).EnsureSuccessStatusCode();
        return (await List(client))!.Last();
    }

    private static async Task Edit(HttpClient client, ItemDto item, object change) =>
        (await client.PatchAsJsonAsync($"/api/shopping/{item.Id}", change)).EnsureSuccessStatusCode();

    [Fact]
    public async Task A_name_and_quantity_can_be_corrected()
    {
        var mom = await Owner("Mom");
        var item = await Add(mom, "Mlik", "2 L");

        await Edit(mom, item, new { name = " Milk ", quantity = "3 L" });

        var edited = Assert.Single((await List(mom))!);
        Assert.Equal((item.Id, "Milk", "3 L", false), (edited.Id, edited.Name, edited.Quantity, edited.Checked));
        Assert.Equal([new SuggestionDto("Milk", "3 L")], await Suggestions(mom));

        await Edit(mom, item, new { quantity = "" });

        Assert.Null(Assert.Single((await List(mom))!).Quantity);
        Assert.Equal([new SuggestionDto("Milk", null)], await Suggestions(mom));
    }

    [Fact]
    public async Task A_misspelling_is_forgotten_even_if_it_was_added_more_than_once()
    {
        var mom = await Owner("Mom");
        await Add(mom, "Tomatos");
        var item = await Add(mom, "Tomatos");

        await Edit(mom, item, new { name = "Tomatoes" });

        Assert.Equal("Tomatoes", Assert.Single((await Suggestions(mom))!).Name);
    }

    [Fact]
    public async Task Changing_an_item_to_something_else_keeps_a_much_used_name()
    {
        var mom = await Owner("Mom");
        await Add(mom, "Milk", "2 L");
        var item = await Add(mom, "Milk");

        await Edit(mom, item, new { name = "Oat milk" });

        Assert.Equal(["Oat milk", "Milk"], (await Suggestions(mom))!.Select(s => s.Name));
    }

    [Fact]
    public async Task A_change_of_capitals_updates_the_suggestion()
    {
        var mom = await Owner("Mom");
        var item = await Add(mom, "milk", "2 L");

        await Edit(mom, item, new { name = "Milk" });

        Assert.Equal([new SuggestionDto("Milk", "2 L")], await Suggestions(mom));
    }

    [Fact]
    public async Task An_edit_cannot_blank_a_name_or_reach_another_households_suggestions()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var ours = await Add(mom, "Mlik");
        var theirs = await Add(neighbour, "Mlik");

        var blank = await mom.PatchAsJsonAsync($"/api/shopping/{ours.Id}", new { name = "  " });
        await Edit(neighbour, theirs, new { name = "Milk" });

        Assert.Equal(HttpStatusCode.BadRequest, blank.StatusCode);
        Assert.Equal("Mlik", Assert.Single((await Suggestions(mom))!).Name);
    }

    [Theory]
    [InlineData("Mlik", "Milk", true)]
    [InlineData("Brad", "Bread", true)]
    [InlineData("Yohgurt", "Yoghurt", true)]
    [InlineData("Milk", "Oat milk", false)]
    [InlineData("Milk", "Eggs", false)]
    [InlineData("Rice", "Ricotta", false)]
    public void Only_close_spellings_count_as_corrections(string before, string after, bool expected) =>
        Assert.Equal(expected, ShoppingEndpoints.IsRespelling(before, after));

    private static Task Tick(HttpClient client, ItemDto item, bool ticked = true) =>
        Edit(client, item, new { @checked = ticked });

    private static async Task<List<Guid>> Clear(HttpClient client, params ItemDto[] items)
    {
        var response = await client.PostAsJsonAsync("/api/shopping/clear-trolley", new { ids = items.Select(i => i.Id) });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<ClearedDto>())!.Kept;
    }

    [Fact]
    public async Task Clearing_the_trolley_removes_only_the_named_items_that_are_still_ticked()
    {
        var mom = await Owner("Mom");
        var milk = await Add(mom, "Milk", "2 L");
        var eggs = await Add(mom, "Eggs");
        var unticked = await Add(mom, "Bread");
        var tickedLater = await Add(mom, "Rice");
        foreach (var item in new[] { milk, eggs, unticked, tickedLater }) await Tick(mom, item);
        await Tick(mom, unticked, false);

        // Rice was ticked after the button was tapped, so the phone does not name it.
        Assert.Equal([unticked.Id], await Clear(mom, milk, eggs, unticked));

        Assert.Equal([("Bread", false), ("Rice", true)], (await List(mom))!.Select(i => (i.Name, i.Checked)));
        Assert.Contains(new SuggestionDto("Milk", "2 L"), (await Suggestions(mom))!);
        Assert.Equal(4, (await Suggestions(mom))!.Count);

        // Sent again after a lost reply.
        Assert.Equal([unticked.Id], await Clear(mom, milk, eggs, unticked));
        Assert.Equal(2, (await List(mom))!.Count);
    }

    [Fact]
    public async Task Clearing_cannot_reach_another_households_trolley()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var ours = await Add(mom, "Milk");
        var theirs = await Add(neighbour, "Milk");
        await Tick(mom, ours);
        await Tick(neighbour, theirs);

        // Nothing in the reply hints that the other item exists.
        Assert.Empty(await Clear(neighbour, ours, theirs));

        Assert.Equal(ours.Id, Assert.Single((await List(mom))!).Id);
        Assert.Empty((await List(neighbour))!);
    }

    [Fact]
    public async Task Clearing_needs_items_and_a_signed_in_user()
    {
        var mom = await Owner("Mom");
        var url = "/api/shopping/clear-trolley";

        var missing = await mom.PostAsJsonAsync(url, new { });
        var none = await mom.PostAsJsonAsync(url, new { ids = Array.Empty<Guid>() });
        var tooMany = await mom.PostAsJsonAsync(url, new { ids = Enumerable.Range(0, 1001).Select(_ => Guid.NewGuid()) });
        var visitor = await fixture.Client().PostAsJsonAsync(url, new { ids = new[] { Guid.NewGuid() } });

        Assert.All([missing, none, tooMany], r => Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode));
        Assert.Equal(HttpStatusCode.Unauthorized, visitor.StatusCode);
    }

    [Fact]
    public async Task Clearing_several_items_is_announced_once()
    {
        var (mom, cookie) = await OwnerWithCookie("Mom");
        var milk = await Add(mom, "Milk");
        var eggs = await Add(mom, "Eggs");
        await Tick(mom, milk);
        await Tick(mom, eggs);
        var heard = 0;
        await using var phone = Connect(cookie);
        phone.On("shoppingChanged", () => { Interlocked.Increment(ref heard); });
        await phone.StartAsync();
        await Task.Delay(500);

        await Clear(mom, milk, eggs);
        await Task.Delay(1000);

        Assert.Equal(1, heard);
    }

    [Fact]
    public async Task Suggestions_need_a_signed_in_user()
    {
        var response = await fixture.Client().GetAsync("/api/shopping/suggestions");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Items_already_on_the_list_become_suggestions_when_the_database_is_updated()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseNpgsql(fixture.EmptyDatabase("backfill"))
            .Options;
        await using var db = new AppDbContext(options);
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync("RemindersAndNotifications");

        var mom = new AppUser { Id = Guid.NewGuid(), DisplayName = "Mom" };
        var home = new Household { Id = Guid.NewGuid(), Name = "Home", InviteCode = "HOME" };
        var next = new Household { Id = Guid.NewGuid(), Name = "Next door", InviteCode = "NEXT" };
        var start = new DateTimeOffset(2026, 12, 1, 8, 0, 0, TimeSpan.Zero);
        ShoppingItem Item(Household household, string name, string? quantity, int day) =>
            new() { HouseholdId = household.Id, Name = name, Quantity = quantity, AddedById = mom.Id, CreatedAt = start.AddDays(day) };
        db.AddRange(mom, home, next, Item(home, "milk", "2 L", 0), Item(home, "Milk", null, 1), Item(next, "Milk", "6", 2));
        await db.SaveChangesAsync();

        await migrator.MigrateAsync();

        var names = await db.ShoppingNames.AsNoTracking().ToListAsync();
        Assert.Equal(2, names.Count);
        var ours = names.Single(n => n.HouseholdId == home.Id);
        Assert.Equal(("milk", "Milk", "2 L", 2, start.AddDays(1)),
            (ours.NameKey, ours.Name, ours.Quantity, ours.TimesAdded, ours.LastAddedAt));
        Assert.Equal("6", names.Single(n => n.HouseholdId == next.Id).Quantity);
    }

    [Fact]
    public async Task The_list_needs_a_signed_in_user()
    {
        var response = await fixture.Client().GetAsync("/api/shopping");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task A_change_is_announced_to_that_household_only()
    {
        var (mom, momCookie) = await OwnerWithCookie("Mom");
        var (_, neighbourCookie) = await OwnerWithCookie("Neighbour");
        var heard = new TaskCompletionSource();
        var overheard = false;

        await using var ours = Connect(momCookie);
        await using var theirs = Connect(neighbourCookie);
        ours.On("shoppingChanged", () => heard.TrySetResult());
        theirs.On("shoppingChanged", () => { overheard = true; });
        await ours.StartAsync();
        await theirs.StartAsync();
        // The server adds a connection to its group just after the handshake.
        await Task.Delay(500);

        await mom.PostAsJsonAsync("/api/shopping", new { name = "Bread" });

        await heard.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await Task.Delay(500);
        Assert.False(overheard);
    }

    private async Task<(HttpClient, string)> OwnerWithCookie(string name)
    {
        var client = fixture.Client();
        var register = await client.PostAsJsonAsync("/api/auth/register",
            new { displayName = name, email = $"{name}-{Guid.NewGuid():N}@example.test", password = "test-password" });
        var cookie = register.Headers.GetValues("Set-Cookie").First().Split(';')[0];
        (await client.PostAsJsonAsync("/api/household", new { name })).EnsureSuccessStatusCode();
        return (client, cookie);
    }

    private HubConnection Connect(string cookie) =>
        new HubConnectionBuilder()
            .WithUrl("https://localhost/hubs/household", options =>
            {
                options.Transports = HttpTransportType.LongPolling;
                options.HttpMessageHandlerFactory = _ => fixture.App.Server.CreateHandler();
                options.Headers.Add("Cookie", cookie);
            })
            .Build();
}
