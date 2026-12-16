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

public class ShoppingItem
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
