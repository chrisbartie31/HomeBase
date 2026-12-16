using System.Security.Claims;
using System.Security.Cryptography;
using HomeBase.Api.Data;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class HouseholdEndpoints
{
    // No 0/O, 1/I or L, so a code is easy to read out and type.
    private const string CodeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

    public record CreateRequest(string? Name);
    public record JoinRequest(string? Code);

    private static string NewCode() => RandomNumberGenerator.GetString(CodeAlphabet, 8);

    public static void MapHousehold(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/household").RequireAuthorization();

        group.MapPost("/", async (CreateRequest request, ClaimsPrincipal user, AppDbContext db) =>
        {
            var name = request.Name?.Trim() ?? "";
            if (name.Length is 0 or > 60) return Common.Invalid("Enter a household name (up to 60 characters).");
            if (await db.MembershipOf(user) is not null) return Common.Conflict("You are already in a household.");

            var household = new Household { Name = name, InviteCode = NewCode() };
            db.Memberships.Add(new Membership { UserId = user.Id(), Household = household, Role = HouseholdRole.Owner });
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        group.MapPost("/join", async (JoinRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            if (await db.MembershipOf(user) is not null) return Common.Conflict("You are already in a household.");

            var code = request.Code?.Trim().ToUpperInvariant() ?? "";
            var household = await db.Households.SingleOrDefaultAsync(h => h.InviteCode == code);
            if (household is null) return Common.NotFound("No household uses that code.");

            db.Memberships.Add(new Membership { UserId = user.Id(), HouseholdId = household.Id, Role = HouseholdRole.Member });
            await db.SaveChangesAsync();
            await hub.Changed(household.Id, HouseholdHub.HouseholdChanged);
            return Results.NoContent();
        }).RequireRateLimiting(Common.AuthRateLimit);

        group.MapGet("/", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");

            var household = await db.Households.SingleAsync(h => h.Id == mine.HouseholdId);
            var members = await db.Memberships
                .Where(m => m.HouseholdId == mine.HouseholdId)
                .OrderBy(m => m.Role).ThenBy(m => m.User.DisplayName)
                .Select(m => new { m.UserId, Name = m.User.DisplayName, IsOwner = m.Role == HouseholdRole.Owner })
                .ToListAsync();

            return Results.Ok(new
            {
                household.Name,
                household.InviteCode,
                IsOwner = mine.Role == HouseholdRole.Owner,
                Members = members,
            });
        });

        group.MapPost("/code", async (ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (mine.Role != HouseholdRole.Owner) return Results.StatusCode(StatusCodes.Status403Forbidden);

            var household = await db.Households.SingleAsync(h => h.Id == mine.HouseholdId);
            household.InviteCode = NewCode();
            await db.SaveChangesAsync();
            await hub.Changed(household.Id, HouseholdHub.HouseholdChanged);
            return Results.NoContent();
        });
    }
}
