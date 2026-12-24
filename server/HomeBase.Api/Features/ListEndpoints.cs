using System.Linq.Expressions;
using System.Security.Claims;
using System.Security.Cryptography;
using HomeBase.Api.Data;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

/// <summary>What sets one shared list apart. Each kind of item has a table of its own, so lists cannot mix.</summary>
public class SharedList<T> where T : ListItem
{
    public required string Path { get; init; }
    public required string ClearPath { get; init; }

    /// <summary>The live message that tells phones to reload this list.</summary>
    public required string ChangedMessage { get; init; }

    /// <summary>What a phone is sent for each item.</summary>
    public required Expression<Func<T, object>> View { get; init; }
    public required Func<string, T> Make { get; init; }

    /// <summary>Null for a list whose items have no note.</summary>
    public Action<T, string?>? SetNote { get; init; }

    /// <summary>Saved together with the new item.</summary>
    public Func<AppDbContext, T, Task> OnAdd { get; init; } = (_, _) => Task.CompletedTask;

    /// <summary>Saved together with the change. Given the name and quantity from before it.</summary>
    public Func<AppDbContext, T, string, string?, Task> OnEdit { get; init; } = (_, _, _, _) => Task.CompletedTask;
    public Action<T> AfterAdd { get; init; } = _ => { };
}

public static class ListEndpoints
{
    private const int MaxClear = 1000;

    /// <param name="ClientId">Made by the phone for each item, so sending it again adds nothing.</param>
    /// <param name="UserId">Who typed it, if it waited on the phone.</param>
    /// <param name="HouseholdId">The household it was typed for.</param>
    public record AddRequest(string? Name, string? Quantity, string? Note = null, Guid? ClientId = null, Guid? UserId = null, Guid? HouseholdId = null);

    /// <param name="UserId">Who made the change, if it waited on the phone.</param>
    /// <param name="HouseholdId">The household it was made in.</param>
    public record UpdateRequest(string? Name, string? Quantity, bool? Checked, string? Note = null, Guid? UserId = null, Guid? HouseholdId = null);
    public record ClearRequest(Guid[]? Ids);

    /// <summary>A list the whole household shares: add, edit, tick, remove, and clear what is ticked.</summary>
    public static RouteGroupBuilder MapList<T>(this IEndpointRouteBuilder app, SharedList<T> list) where T : ListItem
    {
        var group = app.MapGroup(list.Path).RequireAuthorization();

        group.MapGet("/", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");

            var items = await db.Set<T>()
                .Where(i => i.HouseholdId == mine.HouseholdId)
                .OrderBy(i => i.CreatedAt)
                .Select(list.View)
                .ToListAsync();

            return Results.Ok(items);
        });

        group.MapPost("/", async (AddRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (FromSomeoneElse(user, mine, request.UserId, request.HouseholdId) is { } refused) return refused;
            if (Problem(request.Name, request.Quantity, request.Note, nameRequired: true) is { } problem) return problem;

            var item = list.Make(request.Name!.Trim());
            if (request.ClientId is { } key) item.Id = IdFor(mine.HouseholdId, key);
            item.HouseholdId = mine.HouseholdId;
            item.Quantity = Clean(request.Quantity);
            item.AddedById = user.Id();
            item.CreatedAt = DateTimeOffset.UtcNow;
            list.SetNote?.Invoke(item, Clean(request.Note));

            await using (var transaction = await db.Database.BeginTransactionAsync())
            {
                // The reply to an earlier send may have been lost. A second copy of the same
                // send waits here for the first to finish, then finds it.
                if (request.ClientId is { } clientId && await db.Database.ExecuteSqlAsync($"""
                    INSERT INTO "ReceivedAdds" ("HouseholdId", "ClientId", "ReceivedAt")
                    VALUES ({mine.HouseholdId}, {clientId}, {item.CreatedAt})
                    ON CONFLICT DO NOTHING
                    """) == 0)
                    return Results.Ok(new { Received = true, item.Id });

                db.Add(item);
                await db.SaveChangesAsync();
                await list.OnAdd(db, item);
                await transaction.CommitAsync();
            }
            list.AfterAdd(item);
            await hub.Changed(mine.HouseholdId, list.ChangedMessage);
            return Results.Created($"{list.Path}/{item.Id}", new { item.Id });
        });

        // The phone names the items it showed as ticked, so one ticked since is never lost.
        group.MapPost(list.ClearPath, async (ClearRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (request.Ids is not { Length: > 0 and <= MaxClear } ids)
                return Common.Invalid($"Choose between 1 and {MaxClear} items.");

            // One statement, so an item someone unticks at the same moment is either kept or gone, never half done.
            var named = db.Set<T>().Where(i => i.HouseholdId == mine.HouseholdId && ids.Contains(i.Id));
            var removed = await named.Where(i => i.CheckedAt != null).ExecuteDeleteAsync();
            if (removed > 0) await hub.Changed(mine.HouseholdId, list.ChangedMessage);

            // Whatever is left was unticked by someone. Items already gone are fine, so sending this again is safe.
            return Results.Ok(new { Kept = await named.Select(i => i.Id).ToListAsync() });
        });

        group.MapPatch("/{id:guid}", async (Guid id, UpdateRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            if (FromSomeoneElse(user, await db.MembershipOf(user), request.UserId, request.HouseholdId) is { } refused) return refused;
            var item = await Find<T>(db, user, id);
            if (item is null) return Common.NotFound("That item is no longer on the list.");
            if (Problem(request.Name, request.Quantity, request.Note, nameRequired: false) is { } problem) return problem;

            var (oldName, oldQuantity) = (item.Name, item.Quantity);
            if (request.Name is not null) item.Name = request.Name.Trim();
            if (request.Quantity is not null) item.Quantity = Clean(request.Quantity);
            if (request.Note is not null) list.SetNote?.Invoke(item, Clean(request.Note));
            if (request.Checked is { } isChecked)
            {
                item.CheckedAt = isChecked ? DateTimeOffset.UtcNow : null;
                item.CheckedById = isChecked ? user.Id() : null;
            }

            await using (var transaction = await db.Database.BeginTransactionAsync())
            {
                await db.SaveChangesAsync();
                await list.OnEdit(db, item, oldName, oldQuantity);
                await transaction.CommitAsync();
            }
            await hub.Changed(item.HouseholdId, list.ChangedMessage);
            return Results.NoContent();
        });

        group.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var item = await Find<T>(db, user, id);
            if (item is null) return Common.NotFound("That item is no longer on the list.");

            db.Remove(item);
            await db.SaveChangesAsync();
            await hub.Changed(item.HouseholdId, list.ChangedMessage);
            return Results.NoContent();
        });

        return group;
    }

    /// <summary>
    /// The same add always gets the same id, so a phone that never heard the first reply
    /// still learns which item to tick. Mixed with the household, so another one's items cannot clash.
    /// </summary>
    private static Guid IdFor(Guid householdId, Guid clientId) =>
        new(SHA256.HashData([.. householdId.ToByteArray(), .. clientId.ToByteArray()]).AsSpan(0, 16));

    // A phone can hold a change for days. It must not be made as someone else, or in someone else's list.
    private static IResult? FromSomeoneElse(ClaimsPrincipal user, Membership? mine, Guid? userId, Guid? householdId) =>
        (userId ?? user.Id()) != user.Id() || (householdId ?? mine?.HouseholdId) != mine?.HouseholdId
            ? Results.Problem("This was done from a different account.", statusCode: StatusCodes.Status403Forbidden)
            : null;

    // Another household's item looks exactly like one that does not exist.
    private static async Task<T?> Find<T>(AppDbContext db, ClaimsPrincipal user, Guid id) where T : ListItem
    {
        var mine = await db.MembershipOf(user);
        return mine is null
            ? null
            : await db.Set<T>().SingleOrDefaultAsync(i => i.Id == id && i.HouseholdId == mine.HouseholdId);
    }

    private static string? Clean(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static IResult? Problem(string? name, string? quantity, string? note, bool nameRequired)
    {
        if ((nameRequired || name is not null) && (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100))
            return Common.Invalid("Enter an item name (up to 100 characters).");
        if (quantity?.Trim().Length > 50)
            return Common.Invalid("Keep the quantity to 50 characters.");
        if (note?.Trim().Length > 200)
            return Common.Invalid("Keep the note to 200 characters.");
        return null;
    }
}
