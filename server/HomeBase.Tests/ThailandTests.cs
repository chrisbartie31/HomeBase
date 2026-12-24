using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;

namespace HomeBase.Tests;

public record ThailandDto(Guid Id, string Name, string? Quantity, string? Note, string AddedBy, bool Checked);

[Collection("app")]
public class ThailandTests(AppFixture fixture)
{
    private const string Url = "/api/thailand";

    private async Task<HttpClient> Owner(string name)
    {
        var client = await fixture.SignedIn(name);
        (await client.PostAsJsonAsync("/api/household", new { name })).EnsureSuccessStatusCode();
        return client;
    }

    private static async Task<List<ThailandDto>> List(HttpClient client) =>
        (await client.GetFromJsonAsync<List<ThailandDto>>(Url))!;

    private static async Task<List<ItemDto>> Shopping(HttpClient client) =>
        (await client.GetFromJsonAsync<List<ItemDto>>("/api/shopping"))!;

    private static async Task<ThailandDto> Add(HttpClient client, string name, string? quantity = null, string? note = null)
    {
        (await client.PostAsJsonAsync(Url, new { name, quantity, note })).EnsureSuccessStatusCode();
        return (await List(client)).Last();
    }

    private static async Task Change(HttpClient client, Guid id, object change) =>
        (await client.PatchAsJsonAsync($"{Url}/{id}", change)).EnsureSuccessStatusCode();

    private static async Task<List<Guid>> Clear(HttpClient client, params Guid[] ids)
    {
        var response = await client.PostAsJsonAsync($"{Url}/clear-bought", new { ids });
        response.EnsureSuccessStatusCode();
        return (await response.Content.ReadFromJsonAsync<ClearedDto>())!.Kept;
    }

    [Fact]
    public async Task Items_can_be_added_edited_bought_and_removed()
    {
        var mom = await Owner("Mom");

        var item = await Add(mom, " Balm ", " 3 ", " Red tin, from the night market ");
        Assert.Equal(new ThailandDto(item.Id, "Balm", "3", "Red tin, from the night market", "Mom", false), item);

        // Changing one thing leaves the others alone.
        await Change(mom, item.Id, new { note = "Green tin" });
        await Change(mom, item.Id, new { @checked = true });
        Assert.Equal(item with { Note = "Green tin", Checked = true }, Assert.Single(await List(mom)));

        await Change(mom, item.Id, new { note = "", quantity = "" });
        Assert.Equal(item with { Note = null, Quantity = null, Checked = true }, Assert.Single(await List(mom)));

        await mom.DeleteAsync($"{Url}/{item.Id}");
        Assert.Empty(await List(mom));
    }

    [Fact]
    public async Task A_note_that_is_too_long_is_refused()
    {
        var mom = await Owner("Mom");
        var item = await Add(mom, "Balm");
        var note = new string('x', 201);

        Assert.Equal(HttpStatusCode.BadRequest, (await mom.PostAsJsonAsync(Url, new { name = "Tea", note })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await mom.PatchAsJsonAsync($"{Url}/{item.Id}", new { note })).StatusCode);
        Assert.Equal(item, Assert.Single(await List(mom)));
    }

    [Fact]
    public async Task The_two_lists_never_mix()
    {
        var mom = await Owner("Mom");
        (await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk" })).EnsureSuccessStatusCode();
        var milk = Assert.Single(await Shopping(mom));
        var balm = await Add(mom, "Balm", "3");
        await Change(mom, balm.Id, new { name = "Tiger balm", @checked = true });
        await mom.PatchAsJsonAsync($"/api/shopping/{milk.Id}", new { @checked = true });

        Assert.Equal("Milk", Assert.Single(await Shopping(mom)).Name);
        Assert.Equal("Tiger balm", Assert.Single(await List(mom)).Name);
        var suggestions = await mom.GetFromJsonAsync<List<SuggestionDto>>("/api/shopping/suggestions");
        Assert.Equal("Milk", Assert.Single(suggestions!).Name);

        // Neither list's requests can reach the other's items, even by id.
        await mom.PostAsJsonAsync("/api/shopping/clear-trolley", new { ids = new[] { balm.Id } });
        await Clear(mom, milk.Id);
        var viaShopping = await mom.DeleteAsync($"/api/shopping/{balm.Id}");
        var viaThailand = await mom.DeleteAsync($"{Url}/{milk.Id}");
        Assert.Equal(HttpStatusCode.NotFound, viaShopping.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, viaThailand.StatusCode);
        Assert.Single(await Shopping(mom));
        Assert.Single(await List(mom));

        await mom.PostAsJsonAsync("/api/shopping/clear-trolley", new { ids = new[] { milk.Id } });
        Assert.Empty(await Shopping(mom));
        Assert.Single(await List(mom));
    }

    [Fact]
    public async Task Nobody_is_notified()
    {
        var mom = await Owner("Mom");
        var sam = await fixture.SignedIn("Sam");
        var household = await mom.GetFromJsonAsync<HouseholdDto>("/api/household");
        (await sam.PostAsJsonAsync("/api/household/join", new { code = household!.InviteCode })).EnsureSuccessStatusCode();
        var phone = $"https://web.push.apple.com/{Guid.NewGuid():N}";
        (await sam.PostAsJsonAsync("/api/push/subscription", new { endpoint = phone, p256dh = "key", auth = "secret" })).EnsureSuccessStatusCode();
        await mom.PostAsJsonAsync("/api/shopping", new { name = "Milk" });
        await Add(mom, "Balm");

        await fixture.RunJob(DateTimeOffset.UtcNow.AddMinutes(6));

        Assert.Equal("Mom added Milk", Assert.Single(fixture.Push.To(phone)).Body);
    }

    [Fact]
    public async Task One_household_cannot_see_or_change_anothers_items()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var item = await Add(mom, "Balm");
        await Change(mom, item.Id, new { @checked = true });

        Assert.Empty(await List(neighbour));
        Assert.Equal(HttpStatusCode.NotFound, (await neighbour.PatchAsJsonAsync($"{Url}/{item.Id}", new { name = "Changed" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await neighbour.DeleteAsync($"{Url}/{item.Id}")).StatusCode);
        Assert.Empty(await Clear(neighbour, item.Id));

        Assert.Equal(item with { Checked = true }, Assert.Single(await List(mom)));
    }

    [Fact]
    public async Task The_list_needs_a_signed_in_user()
    {
        var visitor = fixture.Client();

        Assert.Equal(HttpStatusCode.Unauthorized, (await visitor.GetAsync(Url)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await visitor.PostAsJsonAsync(Url, new { name = "Balm" })).StatusCode);
    }

    [Fact]
    public async Task Clearing_removes_only_the_named_items_that_are_still_bought()
    {
        var mom = await Owner("Mom");
        var balm = await Add(mom, "Balm");
        var tea = await Add(mom, "Tea");
        await Change(mom, balm.Id, new { @checked = true });

        Assert.Equal([tea.Id], await Clear(mom, balm.Id, tea.Id));

        Assert.Equal("Tea", Assert.Single(await List(mom)).Name);
    }

    [Fact]
    public async Task An_item_that_waited_for_signal_is_added_once_and_only_to_its_own_household()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var theirs = await neighbour.GetFromJsonAsync<ProfileDto>("/api/me");
        var add = new { name = "Balm", note = "Red tin", clientId = Guid.NewGuid() };

        await mom.PostAsJsonAsync(Url, add);
        Assert.True((await mom.PostAsJsonAsync(Url, add)).IsSuccessStatusCode);
        var elsewhere = await mom.PostAsJsonAsync(Url, new { name = "Tea", householdId = theirs!.Household.Id });

        Assert.Equal(HttpStatusCode.Forbidden, elsewhere.StatusCode);
        Assert.Equal("Red tin", Assert.Single(await List(mom)).Note);
        Assert.Empty(await List(neighbour));
    }

    [Fact]
    public async Task A_change_is_announced_as_a_Thailand_change_only()
    {
        var client = fixture.Client();
        var register = await client.PostAsJsonAsync("/api/auth/register",
            new { displayName = "Mom", email = $"mom-{Guid.NewGuid():N}@example.test", password = "test-password" });
        var cookie = register.Headers.GetValues("Set-Cookie").First().Split(';')[0];
        (await client.PostAsJsonAsync("/api/household", new { name = "Home" })).EnsureSuccessStatusCode();
        await using var phone = new HubConnectionBuilder()
            .WithUrl("https://localhost/hubs/household", options =>
            {
                options.Transports = HttpTransportType.LongPolling;
                options.HttpMessageHandlerFactory = _ => fixture.App.Server.CreateHandler();
                options.Headers.Add("Cookie", cookie);
            })
            .Build();
        var heard = new TaskCompletionSource();
        var shopping = false;
        phone.On("thailandChanged", () => heard.TrySetResult());
        phone.On("shoppingChanged", () => { shopping = true; });
        await phone.StartAsync();
        // The server adds a connection to its group just after the handshake.
        await Task.Delay(500);

        await Add(client, "Balm");

        await heard.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await Task.Delay(500);
        Assert.False(shopping);
    }
}
