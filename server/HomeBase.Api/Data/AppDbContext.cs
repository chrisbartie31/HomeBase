using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options)
    : IdentityUserContext<AppUser, Guid>(options), IDataProtectionKeyContext
{
    public DbSet<Household> Households => Set<Household>();
    public DbSet<Membership> Memberships => Set<Membership>();
    public DbSet<ShoppingItem> ShoppingItems => Set<ShoppingItem>();

    // Keys that protect the sign-in cookie. Stored here so a redeploy does not sign everyone out.
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<AppUser>().Property(u => u.DisplayName).HasMaxLength(40);

        builder.Entity<Household>(household =>
        {
            household.Property(h => h.Name).HasMaxLength(60);
            household.Property(h => h.InviteCode).HasMaxLength(8);
            household.HasIndex(h => h.InviteCode).IsUnique();
        });

        builder.Entity<Membership>(membership =>
        {
            membership.HasKey(m => m.UserId);
            membership.HasOne(m => m.User).WithOne().HasForeignKey<Membership>(m => m.UserId);
            membership.HasIndex(m => m.HouseholdId);
        });

        builder.Entity<ShoppingItem>(item =>
        {
            item.Property(i => i.Name).HasMaxLength(100);
            item.Property(i => i.Quantity).HasMaxLength(50);
            item.HasIndex(i => i.HouseholdId);
            item.HasOne<Household>().WithMany().HasForeignKey(i => i.HouseholdId);
        });
    }
}
