using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;

namespace HomeBase.Tests;

public record ThailandDto(Guid Id, string Name, string? Quantity, string? Note, string AddedBy, bool Checked);
public record AddedDto(Guid Id);
public record PhotosDto(Guid Id, List<Guid> Photos);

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
    public async Task An_item_added_without_signal_can_be_ticked_even_if_the_first_reply_was_lost()
    {
        var mom = await Owner("Mom");
        var add = new { name = "Balm", clientId = Guid.NewGuid() };

        var first = await (await mom.PostAsJsonAsync(Url, add)).Content.ReadFromJsonAsync<AddedDto>();
        var again = await (await mom.PostAsJsonAsync(Url, add)).Content.ReadFromJsonAsync<AddedDto>();

        Assert.Equal(first!.Id, again!.Id);
        await Change(mom, again.Id, new { @checked = true });
        Assert.True(Assert.Single(await List(mom)).Checked);
    }

    [Fact]
    public async Task A_tick_sent_twice_keeps_what_others_changed()
    {
        var mom = await Owner("Mom");
        var balm = await Add(mom, "Balm", "3", "Red tin");
        await Change(mom, balm.Id, new { name = "Tiger balm", quantity = "5", note = "Green tin" });

        await Change(mom, balm.Id, new { @checked = true });
        await Change(mom, balm.Id, new { @checked = true });

        Assert.Equal(new ThailandDto(balm.Id, "Tiger balm", "5", "Green tin", "Mom", true), Assert.Single(await List(mom)));
    }

    [Fact]
    public async Task A_tick_that_waited_is_only_taken_from_the_person_and_household_it_was_made_in()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var theirs = await neighbour.GetFromJsonAsync<ProfileDto>("/api/me");
        var mine = await mom.GetFromJsonAsync<ProfileDto>("/api/me");
        var balm = await Add(mom, "Balm");
        Task<HttpResponseMessage> Tick(Guid userId, Guid householdId) =>
            mom.PatchAsJsonAsync($"{Url}/{balm.Id}", new { @checked = true, userId, householdId });

        Assert.Equal(HttpStatusCode.Forbidden, (await Tick(theirs!.Id, mine!.Household.Id)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await Tick(mine.Id, theirs.Household.Id)).StatusCode);
        Assert.False(Assert.Single(await List(mom)).Checked);

        Assert.Equal(HttpStatusCode.NoContent, (await Tick(mine.Id, mine.Household.Id)).StatusCode);
        Assert.True(Assert.Single(await List(mom)).Checked);
    }

    private static readonly byte[] Jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];

    private static Task<HttpResponseMessage> AddPhoto(HttpClient client, Guid itemId, Guid photoId, byte[]? bytes = null) =>
        client.PutAsync($"{Url}/{itemId}/photos/{photoId}", new ByteArrayContent(bytes ?? Jpeg));

    private static async Task<List<Guid>> Photos(HttpClient client) =>
        (await client.GetFromJsonAsync<List<PhotosDto>>(Url))!.SelectMany(i => i.Photos).ToList();

    private static async Task<HttpStatusCode> PhotoStatus(HttpClient client, Guid photoId) =>
        (await client.GetAsync($"{Url}/photos/{photoId}")).StatusCode;

    [Fact]
    public async Task Photos_can_be_added_seen_by_the_family_and_removed()
    {
        var mom = await Owner("Mom");
        var sam = await fixture.SignedIn("Sam");
        var household = await mom.GetFromJsonAsync<HouseholdDto>("/api/household");
        (await sam.PostAsJsonAsync("/api/household/join", new { code = household!.InviteCode })).EnsureSuccessStatusCode();
        var balm = await Add(mom, "Balm");
        var (front, back) = (Guid.NewGuid(), Guid.NewGuid());

        Assert.Equal(HttpStatusCode.NoContent, (await AddPhoto(sam, balm.Id, front)).StatusCode);
        // The first reply was lost, so the phone sends it again.
        Assert.Equal(HttpStatusCode.NoContent, (await AddPhoto(sam, balm.Id, front)).StatusCode);
        await AddPhoto(sam, balm.Id, back);

        Assert.Equal([front, back], await Photos(mom));
        var reply = await mom.GetAsync($"{Url}/photos/{front}");
        Assert.Equal("image/jpeg", reply.Content.Headers.ContentType!.MediaType);
        Assert.Equal(Jpeg, await reply.Content.ReadAsByteArrayAsync());

        Assert.Equal(HttpStatusCode.NoContent, (await mom.DeleteAsync($"{Url}/photos/{front}")).StatusCode);
        Assert.Equal([back], await Photos(sam));
        Assert.Equal(HttpStatusCode.NotFound, await PhotoStatus(sam, front));
    }

    [Fact]
    public async Task Photos_go_with_their_item_when_it_is_removed_or_cleared()
    {
        var mom = await Owner("Mom");
        var (balm, tea) = (await Add(mom, "Balm"), await Add(mom, "Tea"));
        var (first, second) = (Guid.NewGuid(), Guid.NewGuid());
        await AddPhoto(mom, balm.Id, first);
        await AddPhoto(mom, tea.Id, second);

        await mom.DeleteAsync($"{Url}/{balm.Id}");
        await Change(mom, tea.Id, new { @checked = true });
        Assert.Empty(await Clear(mom, tea.Id));

        Assert.Empty(await List(mom));
        Assert.Equal(HttpStatusCode.NotFound, await PhotoStatus(mom, first));
        Assert.Equal(HttpStatusCode.NotFound, await PhotoStatus(mom, second));
    }

    [Fact]
    public async Task Another_household_or_a_visitor_cannot_reach_a_photo()
    {
        var mom = await Owner("Mom");
        var neighbour = await Owner("Neighbour");
        var visitor = fixture.Client();
        var balm = await Add(mom, "Balm");
        var photo = Guid.NewGuid();
        await AddPhoto(mom, balm.Id, photo);

        Assert.Equal(HttpStatusCode.NotFound, await PhotoStatus(neighbour, photo));
        Assert.Equal(HttpStatusCode.NotFound, (await neighbour.DeleteAsync($"{Url}/photos/{photo}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await AddPhoto(neighbour, balm.Id, Guid.NewGuid())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await PhotoStatus(visitor, photo));
        Assert.Equal(HttpStatusCode.NotFound, await PhotoStatus(await fixture.SignedIn("Nobody"), photo));
        Assert.Equal([photo], await Photos(mom));
    }

    [Fact]
    public async Task Only_a_few_small_photos_are_taken()
    {
        var mom = await Owner("Mom");
        var balm = await Add(mom, "Balm");
        var tooBig = new byte[1024 * 1024 + 1];
        Jpeg.CopyTo(tooBig, 0);

        Assert.Equal(HttpStatusCode.BadRequest, (await AddPhoto(mom, balm.Id, Guid.NewGuid(), tooBig)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await AddPhoto(mom, balm.Id, Guid.NewGuid(), "<html></html>"u8.ToArray())).StatusCode);
        Assert.Empty(await Photos(mom));

        for (var i = 0; i < 4; i++) (await AddPhoto(mom, balm.Id, Guid.NewGuid())).EnsureSuccessStatusCode();
        Assert.Equal(HttpStatusCode.BadRequest, (await AddPhoto(mom, balm.Id, Guid.NewGuid())).StatusCode);
        Assert.Equal(4, (await Photos(mom)).Count);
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
