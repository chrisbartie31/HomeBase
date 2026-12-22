using System.Security.Cryptography;
using HomeBase.Api.Data;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

/// <summary>
/// One-time codes that let a member of a household choose a new password without email.
/// The household's owner makes one and passes it on in person.
/// </summary>
public class PasswordResets(AppDbContext db, UserManager<AppUser> users)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);
    public const int MaxAttempts = 5;

    // A code is short, so it gets the same slow hash as a password.
    private static readonly PasswordHasher<AppUser> Hasher = new();
    private static readonly AppUser Nobody = new();
    private static readonly string NoCodeHash = Hasher.HashPassword(Nobody, RandomNumberGenerator.GetHexString(32));

    /// <summary>Makes a code for someone, replacing any earlier one. The code itself is not kept.</summary>
    public async Task<(string Code, DateTimeOffset ExpiresAt)> Create(Guid userId)
    {
        var code = Common.NewCode();
        var reset = await db.PasswordResetCodes.FindAsync(userId);
        if (reset is null)
        {
            reset = new PasswordResetCode { UserId = userId, CodeHash = "" };
            db.PasswordResetCodes.Add(reset);
        }

        reset.CodeHash = Hasher.HashPassword(Nobody, code);
        reset.ExpiresAt = DateTimeOffset.UtcNow + Lifetime;
        reset.Attempts = 0;
        await db.SaveChangesAsync();
        return (code, reset.ExpiresAt);
    }

    /// <summary>
    /// Uses up a code and sets the password. Returns null if the code did not work, whatever the reason,
    /// and does the same work each time so the reply does not show whether the account exists.
    /// </summary>
    public async Task<AppUser?> Redeem(string email, string code, string newPassword)
    {
        var now = DateTimeOffset.UtcNow;
        var normalisedEmail = users.NormalizeEmail(email);
        var live = db.PasswordResetCodes.Where(r =>
            r.User.NormalizedEmail == normalisedEmail && r.ExpiresAt > now);

        // Counted before the code is looked at, so guesses sent at the same moment all count.
        var counted = await live.Where(r => r.Attempts < MaxAttempts)
            .ExecuteUpdateAsync(set => set.SetProperty(r => r.Attempts, r => r.Attempts + 1));
        var reset = await live.AsNoTracking().SingleOrDefaultAsync();
        if (counted == 0) reset = null;

        var typed = code.Replace(" ", "").Replace("-", "").ToUpperInvariant();
        var matches = Hasher.VerifyHashedPassword(Nobody, reset?.CodeHash ?? NoCodeHash, typed);
        if (reset is null || matches == PasswordVerificationResult.Failed) return null;

        await using var transaction = await db.Database.BeginTransactionAsync();

        // Only one request can delete the code, so it cannot be used twice.
        var used = await db.PasswordResetCodes
            .Where(r => r.UserId == reset.UserId && r.CodeHash == reset.CodeHash)
            .ExecuteDeleteAsync();
        if (used == 0) return null;

        // Phones that are now signed out must not keep getting this person's alerts.
        // Their own phone registers again when they open the app.
        await db.PushDevices.Where(d => d.UserId == reset.UserId).ExecuteDeleteAsync();

        var user = await db.Users.SingleAsync(u => u.Id == reset.UserId);
        user.PasswordHash = users.PasswordHasher.HashPassword(user, newPassword);
        user.LockoutEnd = null;
        user.AccessFailedCount = 0;
        // Saves the changes above too. Every cookie carrying the old stamp stops working.
        var saved = await users.UpdateSecurityStampAsync(user);
        if (!saved.Succeeded) return null;

        await transaction.CommitAsync();
        return user;
    }
}
