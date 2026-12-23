using System.Security.Cryptography;
using System.Text;
using HomeBase.Api.Data;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

/// <summary>
/// Codes that let someone choose a new password without email. There are two kinds:
/// a short one the household's owner makes for a member and passes on in person, and a long
/// backup code the owner saves in advance for themselves.
/// </summary>
public class PasswordResets(AppDbContext db, UserManager<AppUser> users)
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(30);
    public const int MaxAttempts = 5;
    public const int BackupCodeLength = 24;

    public record Redeemed(AppUser User, bool UsedBackupCode);

    // A member's code is short, so it gets the same slow hash as a password.
    private static readonly PasswordHasher<AppUser> Hasher = new();
    private static readonly AppUser Nobody = new();
    private static readonly string NoCodeHash = Hasher.HashPassword(Nobody, RandomNumberGenerator.GetHexString(32));

    // A backup code is random and far too long to guess, so a fast hash is enough.
    private static string BackupHash(string code) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(code)));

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

    /// <summary>Makes a backup code, replacing any earlier one. The code itself is not kept.</summary>
    public async Task<string> CreateBackup(Guid userId)
    {
        var code = Common.NewCode(BackupCodeLength);
        var backup = await db.BackupCodes.FindAsync(userId);
        if (backup is null)
        {
            backup = new BackupCode { UserId = userId, CodeHash = "" };
            db.BackupCodes.Add(backup);
        }

        backup.CodeHash = BackupHash(code);
        backup.CreatedAt = DateTimeOffset.UtcNow;
        backup.UsedAt = null;
        await db.SaveChangesAsync();
        return string.Join('-', code.Chunk(4).Select(part => new string(part)));
    }

    /// <summary>
    /// Uses up a code and sets the password. Returns null if the code did not work, whatever the reason,
    /// and does the same work each time so the reply does not show whether the account exists.
    /// </summary>
    public async Task<Redeemed?> Redeem(string email, string code, string newPassword)
    {
        var normalisedEmail = users.NormalizeEmail(email);
        var typed = code.Replace(" ", "").Replace("-", "").ToUpperInvariant();

        // Only the length of what was typed decides which kind it is, so a guess at one never touches the other.
        return typed.Length == BackupCodeLength
            ? await RedeemBackup(normalisedEmail, typed, newPassword)
            : await RedeemShort(normalisedEmail, typed, newPassword);
    }

    private async Task<Redeemed?> RedeemShort(string? normalisedEmail, string typed, string newPassword)
    {
        var now = DateTimeOffset.UtcNow;
        // Owners use a backup code instead, so a code made for one before that rule does not work either.
        var live = db.PasswordResetCodes.Where(r =>
            r.User.NormalizedEmail == normalisedEmail && r.ExpiresAt > now
            && !db.Memberships.Any(m => m.UserId == r.UserId && m.Role == HouseholdRole.Owner));

        // Counted before the code is looked at, so guesses sent at the same moment all count.
        var counted = await live.Where(r => r.Attempts < MaxAttempts)
            .ExecuteUpdateAsync(set => set.SetProperty(r => r.Attempts, r => r.Attempts + 1));
        var reset = await live.AsNoTracking().SingleOrDefaultAsync();
        if (counted == 0) reset = null;

        var matches = Hasher.VerifyHashedPassword(Nobody, reset?.CodeHash ?? NoCodeHash, typed);
        if (reset is null || matches == PasswordVerificationResult.Failed) return null;

        await using var transaction = await db.Database.BeginTransactionAsync();

        // Only one request can delete the code, so it cannot be used twice.
        var used = await db.PasswordResetCodes
            .Where(r => r.UserId == reset.UserId && r.CodeHash == reset.CodeHash)
            .ExecuteDeleteAsync();
        if (used == 0) return null;

        var user = await SetPassword(reset.UserId, newPassword);
        if (user is null) return null;

        await transaction.CommitAsync();
        return new Redeemed(user, UsedBackupCode: false);
    }

    // Wrong guesses are not counted: that would let a stranger destroy the owner's only way back in.
    private async Task<Redeemed?> RedeemBackup(string? normalisedEmail, string typed, string newPassword)
    {
        var hash = BackupHash(typed);
        var backup = await db.BackupCodes.AsNoTracking().SingleOrDefaultAsync(b =>
            b.User.NormalizedEmail == normalisedEmail && b.CodeHash == hash && b.UsedAt == null);
        if (backup is null) return null;

        await using var transaction = await db.Database.BeginTransactionAsync();

        // Only one request can mark the code, so it cannot be used twice.
        var used = await db.BackupCodes
            .Where(b => b.UserId == backup.UserId && b.CodeHash == hash && b.UsedAt == null)
            .ExecuteUpdateAsync(set => set.SetProperty(b => b.UsedAt, DateTimeOffset.UtcNow));
        if (used == 0) return null;

        var user = await SetPassword(backup.UserId, newPassword);
        if (user is null) return null;

        await transaction.CommitAsync();
        return new Redeemed(user, UsedBackupCode: true);
    }

    private async Task<AppUser?> SetPassword(Guid userId, string newPassword)
    {
        // Phones that are now signed out must not keep getting this person's alerts.
        // Their own phone registers again when they open the app.
        await db.PushDevices.Where(d => d.UserId == userId).ExecuteDeleteAsync();

        var user = await db.Users.SingleAsync(u => u.Id == userId);
        user.PasswordHash = users.PasswordHasher.HashPassword(user, newPassword);
        user.LockoutEnd = null;
        user.AccessFailedCount = 0;
        // Saves the changes above too. Every cookie carrying the old stamp stops working.
        var saved = await users.UpdateSecurityStampAsync(user);
        return saved.Succeeded ? user : null;
    }
}
