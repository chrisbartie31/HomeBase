using HomeBase.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features.Notifications;

/// <summary>Finds what is due and tells the right phones.</summary>
public class NotificationJob(AppDbContext db, IPushSender sender)
{
    /// <summary>Wait until nobody has added an item for this long, so one alert covers them all.</summary>
    public static readonly TimeSpan QuietTime = TimeSpan.FromMinutes(5);

    /// <summary>Sends what is due and returns when to look again.</summary>
    public async Task<DateTimeOffset> Run(DateTimeOffset now, CancellationToken cancel = default)
    {
        await SendReminders(now, cancel);
        await SendShopping(now, cancel);
        return await NextDue(now, cancel);
    }

    private async Task<DateTimeOffset> NextDue(DateTimeOffset now, CancellationToken cancel)
    {
        // A safety net in case something was missed.
        var next = now.AddHours(6);

        var reminder = await db.Reminders
            .Where(r => r.CompletedAt == null && r.NotifiedAt == null)
            .MinAsync(r => (DateTimeOffset?)r.DueAt, cancel);
        if (reminder < next) next = reminder.Value;

        var shopping = await db.ShoppingItems
            .Where(i => i.AnnouncedAt == null)
            .GroupBy(i => i.HouseholdId)
            .Select(g => g.Max(i => i.CreatedAt))
            .ToListAsync(cancel);
        foreach (var lastAdded in shopping)
            if (lastAdded + QuietTime < next) next = lastAdded + QuietTime;

        return next;
    }

    private async Task SendReminders(DateTimeOffset now, CancellationToken cancel)
    {
        var due = await db.Reminders
            .Include(r => r.Assignees)
            .Where(r => r.DueAt <= now && r.CompletedAt == null && r.NotifiedAt == null)
            .ToListAsync(cancel);

        foreach (var reminder in due)
        {
            var assigned = reminder.Assignees.Select(a => a.UserId).ToList();
            var recipients = await db.Memberships
                .Where(m => m.HouseholdId == reminder.HouseholdId && (assigned.Count == 0 || assigned.Contains(m.UserId)))
                .Select(m => m.UserId)
                .ToListAsync(cancel);

            // Saved before sending: if the server stops halfway, a missed alert is better than a repeating one.
            if (reminder.Repeat == Repeat.Never)
            {
                reminder.NotifiedAt = now;
            }
            else
            {
                var zone = await db.Households
                    .Where(h => h.Id == reminder.HouseholdId)
                    .Select(h => h.TimeZone)
                    .SingleAsync(cancel);
                reminder.DueAt = NextAfter(now, reminder.FirstDueAt, reminder.Repeat, TimeZoneInfo.FindSystemTimeZoneById(zone));
            }
            await db.SaveChangesAsync(cancel);

            foreach (var userId in recipients)
                await Tell(userId, new Notice("Reminder", reminder.Title, "reminders"), cancel);
        }
    }

    private async Task SendShopping(DateTimeOffset now, CancellationToken cancel)
    {
        var waiting = await db.ShoppingItems
            .Include(i => i.AddedBy)
            .Where(i => i.AnnouncedAt == null)
            .OrderBy(i => i.CreatedAt)
            .ToListAsync(cancel);

        foreach (var household in waiting.GroupBy(i => i.HouseholdId))
        {
            if (household.Max(i => i.CreatedAt) > now - QuietTime) continue;

            foreach (var item in household) item.AnnouncedAt = now;
            await db.SaveChangesAsync(cancel);

            var members = await db.Memberships
                .Where(m => m.HouseholdId == household.Key)
                .Select(m => m.UserId)
                .ToListAsync(cancel);

            foreach (var userId in members)
            {
                // Nobody is told about their own items, or ones already ticked off.
                var news = household.Where(i => i.AddedById != userId && i.CheckedAt == null).ToList();
                if (news.Count > 0)
                    await Tell(userId, new Notice("Shopping list", Summary(news), "shopping"), cancel);
            }
        }
    }

    public static string Summary(IReadOnlyList<ShoppingItem> items)
    {
        var people = items.Select(i => i.AddedBy.DisplayName).Distinct().ToList();
        var who = people.Count == 1 ? people[0] : "Your family";
        var names = string.Join(", ", items.Take(3).Select(i => i.Name));

        if (items.Count == 1) return $"{who} added {names}";
        var more = items.Count > 3 ? $" and {items.Count - 3} more" : "";
        return $"{who} added {items.Count} items: {names}{more}";
    }

    /// <summary>The first repeat after now, keeping the same time of day on the household's clock.</summary>
    public static DateTimeOffset NextAfter(DateTimeOffset now, DateTimeOffset first, Repeat repeat, TimeZoneInfo zone)
    {
        var start = TimeZoneInfo.ConvertTime(first, zone).DateTime;

        for (var step = 1; ; step++)
        {
            var local = repeat switch
            {
                Repeat.Daily => start.AddDays(step),
                Repeat.Weekly => start.AddDays(7 * step),
                Repeat.Monthly => start.AddMonths(step),
                _ => throw new ArgumentOutOfRangeException(nameof(repeat)),
            };
            var next = new DateTimeOffset(local, zone.GetUtcOffset(local)).ToUniversalTime();
            if (next > now) return next;
        }
    }

    private async Task Tell(Guid userId, Notice notice, CancellationToken cancel)
    {
        var devices = await db.PushDevices.Where(d => d.UserId == userId).ToListAsync(cancel);
        foreach (var device in devices)
        {
            if (await sender.Send(device, notice, cancel) == SendResult.DeviceGone)
                db.PushDevices.Remove(device);
        }
        await db.SaveChangesAsync(cancel);
    }
}

/// <summary>Runs the job while the app is awake. See .github/workflows/keep-awake.yml.</summary>
public class NotificationLoop(IServiceScopeFactory scopes, NotificationSchedule schedule, ILogger<NotificationLoop> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(15));
        do
        {
            var now = DateTimeOffset.UtcNow;
            if (!schedule.TakeIfDue(now)) continue;
            try
            {
                using var scope = scopes.CreateScope();
                schedule.CheckBy(await scope.ServiceProvider.GetRequiredService<NotificationJob>()
                    .Run(now, stoppingToken));
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "Checking for due notifications failed.");
                schedule.CheckBy(now.AddMinutes(1));
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
