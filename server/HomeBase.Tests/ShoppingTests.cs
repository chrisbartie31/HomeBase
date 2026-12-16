using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;

namespace HomeBase.Tests;

public record ItemDto(Guid Id, string Name, string? Quantity, string AddedBy, bool Checked);

[Collection("app")]
public class ShoppingTests(AppFixture fixture)
{
    private async Task<HttpClient> Owner(string name)
    {
        var client = await fixture.SignedIn(name);
        (await client.PostAsJsonAsync("/api/household", new { name })).EnsureSuccessStatusCode();
        return client;
    }

    private static Task<List<ItemDto>?> List(HttpClient client) =>
        client.GetFromJsonAsync<List<ItemDto>>("/api/shopping");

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
