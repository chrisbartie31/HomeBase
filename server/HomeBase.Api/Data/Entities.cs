using Microsoft.AspNetCore.Identity;

namespace HomeBase.Api.Data;

public class AppUser : IdentityUser<Guid>
{
    public string DisplayName { get; set; } = "";
}

public class Household
{
    public Guid Id { get; set; }
    public required string Name { get; set; }
    public required string InviteCode { get; set; }
    public string TimeZone { get; set; } = "Africa/Johannesburg";
}

public enum HouseholdRole { Owner, Member }

/// <summary>Keyed by user, so a person belongs to at most one household.</summary>
public class Membership
{
    public Guid UserId { get; set; }
    public Guid HouseholdId { get; set; }
    public HouseholdRole Role { get; set; }
    public AppUser User { get; set; } = null!;
    public Household Household { get; set; } = null!;
}

/// <summary>Lets one person choose a new password. Keyed by user, so a new code replaces the old one.</summary>
public class PasswordResetCode
{
    public Guid UserId { get; set; }
    public AppUser User { get; set; } = null!;
    public required string CodeHash { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }

    /// <summary>How many times someone has tried to use it.</summary>
    public int Attempts { get; set; }
}

/// <summary>
/// Saved in advance by a household's owner, to get back in when signed out everywhere.
/// Kept after use, so the app can ask for a new one.
/// </summary>
public class BackupCode
{
    public Guid UserId { get; set; }
    public AppUser User { get; set; } = null!;
    public required string CodeHash { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? UsedAt { get; set; }
}

/// <summary>What every shared list's items have. Each list has its own class and table.</summary>
public abstract class ListItem
{
    public Guid Id { get; set; }
    public Guid HouseholdId { get; set; }
    public required string Name { get; set; }
    public string? Quantity { get; set; }
    public Guid AddedById { get; set; }
    public AppUser AddedBy { get; set; } = null!;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? CheckedAt { get; set; }
    public Guid? CheckedById { get; set; }
}

public class ShoppingItem : ListItem
{
    /// <summary>When the family was told about it. Null until then.</summary>
    public DateTimeOffset? AnnouncedAt { get; set; }
}

/// <summary>Something for the parents to get when they go to Thailand.</summary>
public class ThailandItem : ListItem
{
    /// <summary>Size, colour, brand or shop.</summary>
    public string? Note { get; set; }
    public List<ThailandPhoto> Photos { get; set; } = [];
}

/// <summary>A picture of what is wanted. Its own table, so loading the list never loads the pictures.</summary>
public class ThailandPhoto
{
    /// <summary>Made by the phone, so sending it again adds nothing.</summary>
    public Guid Id { get; set; }
    public Guid ItemId { get; set; }
    public ThailandItem Item { get; set; } = null!;

    /// <summary>A JPEG the phone has already made small.</summary>
    public required byte[] Jpeg { get; set; }
    public DateTimeOffset AddedAt { get; set; }
}

/// <summary>
/// A name the household has put on the list before, kept after the item is removed
/// so it can be suggested again.
/// </summary>
public class ShoppingName
{
    public Guid HouseholdId { get; set; }

    /// <summary>The name in lower case, so "Milk" and "milk" are one entry.</summary>
    public required string NameKey { get; set; }

    /// <summary>As it was last typed.</summary>
    public required string Name { get; set; }

    /// <summary>The last quantity given for it, if any.</summary>
    public string? Quantity { get; set; }

    public int TimesAdded { get; set; }
    public DateTimeOffset LastAddedAt { get; set; }
}

/// <summary>
/// An add the server has already taken. Kept after the item is removed, so a phone
/// that never heard the reply cannot bring it back.
/// </summary>
public class ReceivedAdd
{
    public Guid HouseholdId { get; set; }
    public Guid ClientId { get; set; }
    public DateTimeOffset ReceivedAt { get; set; }
}

/// <summary>One phone that has turned notifications on.</summary>
public class PushDevice
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public required string Endpoint { get; set; }
    public required string P256dh { get; set; }
    public required string Auth { get; set; }
}

public enum Repeat { Never, Daily, Weekly, Monthly }

public class Reminder
{
    public Guid Id { get; set; }
    public Guid HouseholdId { get; set; }
    public required string Title { get; set; }

    /// <summary>The next time it is due.</summary>
    public DateTimeOffset DueAt { get; set; }

    /// <summary>The first due time. Repeats are counted from it, so the 31st does not drift to the 28th.</summary>
    public DateTimeOffset FirstDueAt { get; set; }

    public Repeat Repeat { get; set; }
    public Guid CreatedById { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public DateTimeOffset? NotifiedAt { get; set; }

    /// <summary>No rows means everyone in the household.</summary>
    public List<ReminderAssignee> Assignees { get; set; } = [];
}

public class ReminderAssignee
{
    public Guid ReminderId { get; set; }
    public Guid UserId { get; set; }
}

/// <summary>The key pair that identifies this server to Apple and other push services.</summary>
public class VapidKey
{
    public int Id { get; set; }
    public required string PublicKey { get; set; }
    public required string PrivateKey { get; set; }
}
