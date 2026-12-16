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
    public DbSet<PushDevice> PushDevices => Set<PushDevice>();
    public DbSet<Reminder> Reminders => Set<Reminder>();
    public DbSet<VapidKey> VapidKeys => Set<VapidKey>();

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

        builder.Entity<PushDevice>(device =>
        {
            device.HasIndex(d => d.Endpoint).IsUnique();
            device.HasOne<AppUser>().WithMany().HasForeignKey(d => d.UserId);
        });

        builder.Entity<Reminder>(reminder =>
        {
            reminder.Property(r => r.Title).HasMaxLength(120);
            reminder.HasIndex(r => r.HouseholdId);
            reminder.HasIndex(r => r.DueAt);
            reminder.HasOne<Household>().WithMany().HasForeignKey(r => r.HouseholdId);
            reminder.HasMany(r => r.Assignees).WithOne().HasForeignKey(a => a.ReminderId);
        });

        builder.Entity<ReminderAssignee>().HasKey(a => new { a.ReminderId, a.UserId });
    }
}
