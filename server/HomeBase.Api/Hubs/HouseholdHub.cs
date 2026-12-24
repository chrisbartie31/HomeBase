using HomeBase.Api.Data;
using HomeBase.Api.Features;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace HomeBase.Api.Hubs;

/// <summary>
/// Only the server sends. Messages carry no data: they tell a phone to reload through the API.
/// </summary>
[Authorize]
public class HouseholdHub(AppDbContext db) : Hub
{
    public const string ShoppingChanged = "shoppingChanged";
    public const string ThailandChanged = "thailandChanged";
    public const string HouseholdChanged = "householdChanged";
    public const string RemindersChanged = "remindersChanged";

    public override async Task OnConnectedAsync()
    {
        var mine = await db.MembershipOf(Context.User!);
        if (mine is null)
        {
            Context.Abort();
            return;
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, mine.HouseholdId.ToString());
        await base.OnConnectedAsync();
    }
}

public static class HouseholdHubExtensions
{
    public static Task Changed(this IHubContext<HouseholdHub> hub, Guid householdId, string message) =>
        hub.Clients.Group(householdId.ToString()).SendAsync(message);
}
