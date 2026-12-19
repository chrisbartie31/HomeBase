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

    public record AddRequest(string? Name, string? Quantity);
    public record UpdateRequest(string? Name, string? Quantity, bool? Checked);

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
            if (Problem(request.Name, request.Quantity, nameRequired: true) is { } problem) return problem;

            var item = new ShoppingItem
            {
                HouseholdId = mine.HouseholdId,
                Name = request.Name!.Trim(),
                Quantity = Clean(request.Quantity),
                AddedById = user.Id(),
                CreatedAt = DateTimeOffset.UtcNow,
            };
            db.ShoppingItems.Add(item);
            await using (var transaction = await db.Database.BeginTransactionAsync())
            {
                await db.SaveChangesAsync();
                await Remember(db, item);
                await transaction.CommitAsync();
            }
            schedule.CheckBy(item.CreatedAt + NotificationJob.QuietTime);
            await hub.Changed(mine.HouseholdId, HouseholdHub.ShoppingChanged);
            return Results.Created($"/api/shopping/{item.Id}", new { item.Id });
        });

        group.MapPatch("/{id:guid}", async (Guid id, UpdateRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var item = await Find(db, user, id);
            if (item is null) return Common.NotFound("That item is no longer on the list.");
            if (Problem(request.Name, request.Quantity, nameRequired: false) is { } problem) return problem;

            if (request.Name is not null) item.Name = request.Name.Trim();
            if (request.Quantity is not null) item.Quantity = Clean(request.Quantity);
            if (request.Checked is { } isChecked)
            {
                item.CheckedAt = isChecked ? DateTimeOffset.UtcNow : null;
                item.CheckedById = isChecked ? user.Id() : null;
            }

            await db.SaveChangesAsync();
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
    private static Task Remember(AppDbContext db, ShoppingItem item) => db.Database.ExecuteSqlAsync($"""
        INSERT INTO "ShoppingNames" AS known ("HouseholdId", "NameKey", "Name", "Quantity", "TimesAdded", "LastAddedAt")
        VALUES ({item.HouseholdId}, lower({item.Name}), {item.Name}, {item.Quantity}, 1, {item.CreatedAt})
        ON CONFLICT ("HouseholdId", "NameKey") DO UPDATE SET
            "Name" = EXCLUDED."Name",
            "Quantity" = COALESCE(EXCLUDED."Quantity", known."Quantity"),
            "TimesAdded" = known."TimesAdded" + 1,
            "LastAddedAt" = EXCLUDED."LastAddedAt"
        """);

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
