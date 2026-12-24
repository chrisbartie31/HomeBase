using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options)
    : IdentityUserContext<AppUser, Guid>(options), IDataProtectionKeyContext
{
    public DbSet<Household> Households => Set<Household>();
    public DbSet<Membership> Memberships => Set<Membership>();
    public DbSet<PasswordResetCode> PasswordResetCodes => Set<PasswordResetCode>();
    public DbSet<BackupCode> BackupCodes => Set<BackupCode>();
    public DbSet<ShoppingItem> ShoppingItems => Set<ShoppingItem>();
    public DbSet<ThailandItem> ThailandItems => Set<ThailandItem>();
    public DbSet<ThailandPhoto> ThailandPhotos => Set<ThailandPhoto>();
    public DbSet<ShoppingName> ShoppingNames => Set<ShoppingName>();
    public DbSet<ReceivedAdd> ReceivedAdds => Set<ReceivedAdd>();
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

        builder.Entity<PasswordResetCode>(reset =>
        {
            reset.HasKey(r => r.UserId);
            reset.HasOne(r => r.User).WithOne().HasForeignKey<PasswordResetCode>(r => r.UserId);
        });

        builder.Entity<BackupCode>(backup =>
        {
            backup.HasKey(b => b.UserId);
            backup.HasOne(b => b.User).WithOne().HasForeignKey<BackupCode>(b => b.UserId);
        });

        builder.Entity<ShoppingItem>(item =>
        {
            item.Property(i => i.Name).HasMaxLength(100);
            item.Property(i => i.Quantity).HasMaxLength(50);
            item.HasIndex(i => i.HouseholdId);
            item.HasOne<Household>().WithMany().HasForeignKey(i => i.HouseholdId);
        });

        builder.Entity<ThailandItem>(item =>
        {
            item.Property(i => i.Name).HasMaxLength(100);
            item.Property(i => i.Quantity).HasMaxLength(50);
            item.Property(i => i.Note).HasMaxLength(200);
            item.HasIndex(i => i.HouseholdId);
            item.HasOne<Household>().WithMany().HasForeignKey(i => i.HouseholdId);
        });

        // Removing an item removes its photos.
        builder.Entity<ThailandPhoto>(photo =>
        {
            photo.Property(p => p.Id).ValueGeneratedNever();
            photo.HasOne(p => p.Item).WithMany(i => i.Photos).HasForeignKey(p => p.ItemId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ShoppingName>(name =>
        {
            name.HasKey(n => new { n.HouseholdId, n.NameKey });
            name.Property(n => n.NameKey).HasMaxLength(100);
            name.Property(n => n.Name).HasMaxLength(100);
            name.Property(n => n.Quantity).HasMaxLength(50);
            name.HasOne<Household>().WithMany().HasForeignKey(n => n.HouseholdId);
        });

        builder.Entity<ReceivedAdd>(received =>
        {
            received.HasKey(r => new { r.HouseholdId, r.ClientId });
            received.HasOne<Household>().WithMany().HasForeignKey(r => r.HouseholdId);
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
