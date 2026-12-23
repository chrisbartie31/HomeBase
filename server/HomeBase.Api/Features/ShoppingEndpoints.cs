using System.Security.Claims;
using HomeBase.Api.Data;
using HomeBase.Api.Features.Notifications;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class ShoppingEndpoints
{
    private const int MaxSuggestions = 500;
    private const int MaxClear = 1000;

    /// <param name="ClientId">Made by the phone for each item, so sending it again adds nothing.</param>
    /// <param name="UserId">Who typed it, if it waited on the phone.</param>
    /// <param name="HouseholdId">The household it was typed for.</param>
    public record AddRequest(string? Name, string? Quantity, Guid? ClientId = null, Guid? UserId = null, Guid? HouseholdId = null);
    public record UpdateRequest(string? Name, string? Quantity, bool? Checked);
    public record ClearRequest(Guid[]? Ids);

    public static void MapShopping(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/shopping").RequireAuthorization();

        group.MapGet("/", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");

            var items = await db.ShoppingItems
                .Where(i => i.HouseholdId == mine.HouseholdId)
                .OrderBy(i => i.CreatedAt)
                .Select(i => new
                {
                    i.Id,
                    i.Name,
                    i.Quantity,
                    AddedBy = i.AddedBy.DisplayName,
                    Checked = i.CheckedAt != null,
                })
                .ToListAsync();

            return Results.Ok(items);
        });

        group.MapGet("/suggestions", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");

            // The phone keeps these and searches them itself, so typing never waits for the server.
            var names = await db.ShoppingNames
                .Where(n => n.HouseholdId == mine.HouseholdId)
                .OrderByDescending(n => n.TimesAdded).ThenByDescending(n => n.LastAddedAt)
                .Take(MaxSuggestions)
                .Select(n => new { n.Name, n.Quantity })
                .ToListAsync();

            return Results.Ok(names);
        });

        group.MapPost("/", async (AddRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub, NotificationSchedule schedule) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            // A phone can hold an item for days. It must not land in someone else's list.
            if ((request.UserId ?? user.Id()) != user.Id() || (request.HouseholdId ?? mine.HouseholdId) != mine.HouseholdId)
                return Results.Problem("This item was added from a different account.", statusCode: StatusCodes.Status403Forbidden);
            if (Problem(request.Name, request.Quantity, nameRequired: true) is { } problem) return problem;

            var item = new ShoppingItem
            {
                HouseholdId = mine.HouseholdId,
                Name = request.Name!.Trim(),
                Quantity = Clean(request.Quantity),
                AddedById = user.Id(),
                CreatedAt = DateTimeOffset.UtcNow,
            };
            await using (var transaction = await db.Database.BeginTransactionAsync())
            {
                // The reply to an earlier send may have been lost. A second copy of the same
                // send waits here for the first to finish, then finds it.
                if (request.ClientId is { } clientId && await db.Database.ExecuteSqlAsync($"""
                    INSERT INTO "ReceivedAdds" ("HouseholdId", "ClientId", "ReceivedAt")
                    VALUES ({mine.HouseholdId}, {clientId}, {item.CreatedAt})
                    ON CONFLICT DO NOTHING
                    """) == 0)
                    return Results.Ok(new { Received = true });

                db.ShoppingItems.Add(item);
                await db.SaveChangesAsync();
                await Remember(db, item, item.CreatedAt);
                await transaction.CommitAsync();
            }
            schedule.CheckBy(item.CreatedAt + NotificationJob.QuietTime);
            await hub.Changed(mine.HouseholdId, HouseholdHub.ShoppingChanged);
            return Results.Created($"/api/shopping/{item.Id}", new { item.Id });
        });

        // The phone names the items it showed as ticked, so one ticked since is never lost.
        group.MapPost("/clear-trolley", async (ClearRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (request.Ids is not { Length: > 0 and <= MaxClear } ids)
                return Common.Invalid($"Choose between 1 and {MaxClear} items.");

            // One statement, so an item someone unticks at the same moment is either kept or gone, never half done.
            var named = db.ShoppingItems.Where(i => i.HouseholdId == mine.HouseholdId && ids.Contains(i.Id));
            var removed = await named.Where(i => i.CheckedAt != null).ExecuteDeleteAsync();
            if (removed > 0) await hub.Changed(mine.HouseholdId, HouseholdHub.ShoppingChanged);

            // Whatever is left was unticked by someone. Items already gone are fine, so sending this again is safe.
            return Results.Ok(new { Kept = await named.Select(i => i.Id).ToListAsync() });
        });

        group.MapPatch("/{id:guid}", async (Guid id, UpdateRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var item = await Find(db, user, id);
            if (item is null) return Common.NotFound("That item is no longer on the list.");
            if (Problem(request.Name, request.Quantity, nameRequired: false) is { } problem) return problem;

            var (oldName, oldQuantity) = (item.Name, item.Quantity);
            if (request.Name is not null) item.Name = request.Name.Trim();
            if (request.Quantity is not null) item.Quantity = Clean(request.Quantity);
            if (request.Checked is { } isChecked)
            {
                item.CheckedAt = isChecked ? DateTimeOffset.UtcNow : null;
                item.CheckedById = isChecked ? user.Id() : null;
            }

            await using (var transaction = await db.Database.BeginTransactionAsync())
            {
                await db.SaveChangesAsync();
                await Relearn(db, item, oldName, oldQuantity);
                await transaction.CommitAsync();
            }
            await hub.Changed(item.HouseholdId, HouseholdHub.ShoppingChanged);
            return Results.NoContent();
        });

        group.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var item = await Find(db, user, id);
            if (item is null) return Common.NotFound("That item is no longer on the list.");

            db.ShoppingItems.Remove(item);
            await db.SaveChangesAsync();
            await hub.Changed(item.HouseholdId, HouseholdHub.ShoppingChanged);
            return Results.NoContent();
        });
    }

    // One statement, so two phones adding the same name at once cannot clash.
    private static Task Remember(AppDbContext db, ShoppingItem item, DateTimeOffset when) => db.Database.ExecuteSqlAsync($"""
        INSERT INTO "ShoppingNames" AS known ("HouseholdId", "NameKey", "Name", "Quantity", "TimesAdded", "LastAddedAt")
        VALUES ({item.HouseholdId}, lower({item.Name}), {item.Name}, {item.Quantity}, 1, {when})
        ON CONFLICT ("HouseholdId", "NameKey") DO UPDATE SET
            "Name" = EXCLUDED."Name",
            "Quantity" = COALESCE(EXCLUDED."Quantity", known."Quantity"),
            "TimesAdded" = known."TimesAdded" + 1,
            "LastAddedAt" = EXCLUDED."LastAddedAt"
        """);

    /// <summary>Keeps the suggestions in step with an edit, so a corrected mistake is not offered again.</summary>
    private static async Task Relearn(AppDbContext db, ShoppingItem item, string oldName, string? oldQuantity)
    {
        if (item.Name == oldName && item.Quantity == oldQuantity) return;

        if (string.Equals(item.Name, oldName, StringComparison.OrdinalIgnoreCase))
        {
            var quantityChanged = item.Quantity != oldQuantity;
            await db.Database.ExecuteSqlAsync($"""
                UPDATE "ShoppingNames" SET
                    "Name" = {item.Name},
                    "Quantity" = CASE WHEN {quantityChanged} THEN {item.Quantity} ELSE "Quantity" END
                WHERE "HouseholdId" = {item.HouseholdId} AND "NameKey" = lower({item.Name})
                """);
            return;
        }

        // A respelling forgets the old name completely. A different thing ("Milk" to "Oat milk")
        // only takes back this one time, so a much used name stays.
        var respelled = IsRespelling(oldName, item.Name);
        await db.Database.ExecuteSqlAsync($"""
            DELETE FROM "ShoppingNames"
            WHERE "HouseholdId" = {item.HouseholdId} AND "NameKey" = lower({oldName}) AND ({respelled} OR "TimesAdded" <= 1)
            """);
        await db.Database.ExecuteSqlAsync($"""
            UPDATE "ShoppingNames" SET "TimesAdded" = "TimesAdded" - 1
            WHERE "HouseholdId" = {item.HouseholdId} AND "NameKey" = lower({oldName})
            """);
        await Remember(db, item, DateTimeOffset.UtcNow);
    }

    /// <summary>True when the two differ by a slip of the finger: a letter or two wrong, missing, extra or swapped.</summary>
    public static bool IsRespelling(string before, string after)
    {
        var (a, b) = (before.ToLowerInvariant(), after.ToLowerInvariant());
        var allowed = Math.Max(a.Length, b.Length) <= 4 ? 1 : 2;
        if (Math.Abs(a.Length - b.Length) > allowed) return false;

        // Edit distance, counting two swapped neighbours as one slip.
        var distance = new int[a.Length + 1, b.Length + 1];
        for (var i = 0; i <= a.Length; i++) distance[i, 0] = i;
        for (var j = 0; j <= b.Length; j++) distance[0, j] = j;
        for (var i = 1; i <= a.Length; i++)
        {
            for (var j = 1; j <= b.Length; j++)
            {
                var best = Math.Min(distance[i - 1, j], distance[i, j - 1]) + 1;
                best = Math.Min(best, distance[i - 1, j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1));
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1])
                    best = Math.Min(best, distance[i - 2, j - 2] + 1);
                distance[i, j] = best;
            }
        }
        return distance[a.Length, b.Length] <= allowed;
    }

    // Another household's item looks exactly like one that does not exist.
    private static async Task<ShoppingItem?> Find(AppDbContext db, ClaimsPrincipal user, Guid id)
    {
        var mine = await db.MembershipOf(user);
        return mine is null
            ? null
            : await db.ShoppingItems.SingleOrDefaultAsync(i => i.Id == id && i.HouseholdId == mine.HouseholdId);
    }

    private static string? Clean(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static IResult? Problem(string? name, string? quantity, bool nameRequired)
    {
        if ((nameRequired || name is not null) && (string.IsNullOrWhiteSpace(name) || name.Trim().Length > 100))
            return Common.Invalid("Enter an item name (up to 100 characters).");
        if (quantity?.Trim().Length > 50)
            return Common.Invalid("Keep the quantity to 50 characters.");
        return null;
    }
}
