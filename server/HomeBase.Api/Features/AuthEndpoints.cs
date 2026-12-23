using System.Security.Claims;
using HomeBase.Api.Data;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class AuthEndpoints
{
    public record RegisterRequest(string? DisplayName, string? Email, string? Password);
    public record LoginRequest(string? Email, string? Password);
    public record ResetRequest(string? Email, string? Code, string? Password);

    public static void MapAuth(this IEndpointRouteBuilder app)
    {
        var auth = app.MapGroup("/api/auth");

        auth.MapPost("/register", async (RegisterRequest request, UserManager<AppUser> users, SignInManager<AppUser> signIn) =>
        {
            var name = request.DisplayName?.Trim() ?? "";
            var email = request.Email?.Trim() ?? "";
            if (name.Length is 0 or > 40) return Common.Invalid("Enter your name (up to 40 characters).");
            if (!email.Contains('@') || email.Length > 254) return Common.Invalid("Enter a valid email address.");

            var user = new AppUser { UserName = email, Email = email, DisplayName = name };
            var result = await users.CreateAsync(user, request.Password ?? "");
            if (!result.Succeeded)
            {
                var error = result.Errors.First();
                return Common.Invalid(error.Code is "DuplicateUserName" or "DuplicateEmail"
                    ? "That email already has an account. Sign in instead."
                    : error.Description);
            }

            await signIn.SignInAsync(user, isPersistent: true);
            return Results.NoContent();
        }).RequireRateLimiting(Common.AuthRateLimit);

        auth.MapPost("/login", async (LoginRequest request, SignInManager<AppUser> signIn) =>
        {
            var result = await signIn.PasswordSignInAsync(
                request.Email?.Trim() ?? "", request.Password ?? "", isPersistent: true, lockoutOnFailure: true);

            if (result.Succeeded) return Results.NoContent();

            return Results.Problem(
                result.IsLockedOut ? "Too many tries. Wait a few minutes." : "Wrong email or password.",
                statusCode: StatusCodes.Status401Unauthorized);
        }).RequireRateLimiting(Common.AuthRateLimit);

        auth.MapPost("/reset", async (ResetRequest request, UserManager<AppUser> users, SignInManager<AppUser> signIn, PasswordResets resets) =>
        {
            // Checked first and without looking anyone up, so a password that is too short does not cost a try.
            var password = request.Password ?? "";
            foreach (var validator in users.PasswordValidators)
            {
                var valid = await validator.ValidateAsync(users, new AppUser(), password);
                if (!valid.Succeeded) return Common.Invalid(valid.Errors.First().Description);
            }

            var redeemed = await resets.Redeem(request.Email?.Trim() ?? "", request.Code ?? "", password);
            if (redeemed is null)
                return Common.Invalid("That did not work. Check the email and code, or ask for a new code.");

            await signIn.SignInAsync(redeemed.User, isPersistent: true);
            // Tells the app to ask for a new backup code.
            return redeemed.UsedBackupCode ? Results.Ok(new { usedBackupCode = true }) : Results.NoContent();
        }).RequireRateLimiting(Common.AuthRateLimit);

        auth.MapPost("/logout", async (SignInManager<AppUser> signIn) =>
        {
            await signIn.SignOutAsync();
            return Results.NoContent();
        });

        app.MapGet("/api/me", async (ClaimsPrincipal principal, AppDbContext db) =>
        {
            var userId = principal.Id();
            var user = await db.Users.FindAsync(userId);
            if (user is null) return Results.Unauthorized();

            var household = await db.Memberships
                .Where(m => m.UserId == userId)
                .Select(m => new { m.Household.Id, m.Household.Name })
                .SingleOrDefaultAsync();

            return Results.Ok(new { user.Id, user.DisplayName, user.Email, household });
        }).RequireAuthorization();
    }
}
