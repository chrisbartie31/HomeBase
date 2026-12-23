using System.Security.Claims;
using HomeBase.Api.Data;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class HouseholdEndpoints
{
    public record CreateRequest(string? Name);
    public record JoinRequest(string? Code);
    public record BackupCodeRequest(string? Password);

    public static void MapHousehold(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/household").RequireAuthorization();

        group.MapPost("/", async (CreateRequest request, ClaimsPrincipal user, AppDbContext db) =>
        {
            var name = request.Name?.Trim() ?? "";
            if (name.Length is 0 or > 60) return Common.Invalid("Enter a household name (up to 60 characters).");
            if (await db.MembershipOf(user) is not null) return Common.Conflict("You are already in a household.");

            var household = new Household { Name = name, InviteCode = Common.NewCode() };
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

            // Only the owner can have one, and only they are told about it.
            var backupCode = mine.Role == HouseholdRole.Owner
                ? await db.BackupCodes.Where(b => b.UserId == mine.UserId)
                    .Select(b => new { b.CreatedAt, b.UsedAt }).SingleOrDefaultAsync()
                : null;

            return Results.Ok(new
            {
                household.Name,
                household.InviteCode,
                IsOwner = mine.Role == HouseholdRole.Owner,
                Members = members,
                BackupCode = backupCode,
            });
        });

        group.MapPost("/code", async (ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (mine.Role != HouseholdRole.Owner) return Results.StatusCode(StatusCodes.Status403Forbidden);

            var household = await db.Households.SingleAsync(h => h.Id == mine.HouseholdId);
            household.InviteCode = Common.NewCode();
            await db.SaveChangesAsync();
            await hub.Changed(household.Id, HouseholdHub.HouseholdChanged);
            return Results.NoContent();
        });

        // Not for the owner themselves: whoever picked up their unlocked phone could take over the account.
        group.MapPost("/members/{userId:guid}/reset-code", async (Guid userId, ClaimsPrincipal user, AppDbContext db, PasswordResets resets) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (mine.Role != HouseholdRole.Owner) return Results.StatusCode(StatusCodes.Status403Forbidden);
            if (!await db.Memberships.AnyAsync(m => m.UserId == userId && m.HouseholdId == mine.HouseholdId))
                return Common.NotFound("That person is not in your household.");
            if (userId == mine.UserId) return Common.Invalid("Use your backup code to reset your own password.");

            var (code, expiresAt) = await resets.Create(userId);
            return Results.Ok(new { code, expiresAt });
        }).RequireRateLimiting(Common.AuthRateLimit);

        group.MapPost("/backup-code", async (BackupCodeRequest request, ClaimsPrincipal user, AppDbContext db,
            SignInManager<AppUser> signIn, PasswordResets resets) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");
            if (mine.Role != HouseholdRole.Owner) return Results.StatusCode(StatusCodes.Status403Forbidden);

            // Being signed in is not enough. Wrong tries count towards the same lockout as signing in.
            var me = await db.Users.SingleAsync(u => u.Id == mine.UserId);
            var check = await signIn.CheckPasswordSignInAsync(me, request.Password ?? "", lockoutOnFailure: true);
            if (!check.Succeeded)
                return Common.Invalid(check.IsLockedOut ? "Too many tries. Wait a few minutes." : "That is not your current password.");

            return Results.Ok(new { code = await resets.CreateBackup(mine.UserId) });
        }).RequireRateLimiting(Common.AuthRateLimit);
    }
}
