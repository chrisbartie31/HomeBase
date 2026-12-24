using System.Security.Claims;
using HomeBase.Api.Data;
using HomeBase.Api.Features.Notifications;
using HomeBase.Api.Hubs;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class ShoppingEndpoints
{
    private const int MaxSuggestions = 500;

    public static void MapShopping(this IEndpointRouteBuilder app)
    {
        var schedule = app.ServiceProvider.GetRequiredService<NotificationSchedule>();

        var group = app.MapList(new SharedList<ShoppingItem>
        {
            Path = "/api/shopping",
            ClearPath = "/clear-trolley",
            ChangedMessage = HouseholdHub.ShoppingChanged,
            View = i => new
            {
                i.Id,
                i.Name,
                i.Quantity,
                AddedBy = i.AddedBy.DisplayName,
                Checked = i.CheckedAt != null,
            },
            Make = name => new ShoppingItem { Name = name },
            OnAdd = (db, item) => Remember(db, item, item.CreatedAt),
            OnEdit = Relearn,
            AfterAdd = item => schedule.CheckBy(item.CreatedAt + NotificationJob.QuietTime),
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
}
