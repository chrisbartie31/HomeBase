using System.Security.Claims;
using HomeBase.Api.Data;
using HomeBase.Api.Features.Notifications;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class ReminderEndpoints
{
    public record AddRequest(string? Title, DateTimeOffset? DueAt, Repeat Repeat, List<Guid>? AssigneeIds);
    public record UpdateRequest(bool Done);

    public static void MapReminders(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/reminders").RequireAuthorization();

        group.MapGet("/", async (ClaimsPrincipal user, AppDbContext db) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");

            var reminders = await db.Reminders
                .Where(r => r.HouseholdId == mine.HouseholdId && r.CompletedAt == null)
                .OrderBy(r => r.DueAt)
                .Select(r => new
                {
                    r.Id,
                    r.Title,
                    r.DueAt,
                    Repeat = r.Repeat.ToString(),
                    AssigneeIds = r.Assignees.Select(a => a.UserId).ToList(),
                })
                .ToListAsync();

            return Results.Ok(reminders);
        });

        group.MapPost("/", async (AddRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub, NotificationSchedule schedule) =>
        {
            var mine = await db.MembershipOf(user);
            if (mine is null) return Common.NotFound("You are not in a household.");

            if (Problem(request) is { } problem) return problem;
            var (title, dueAt) = (request.Title!.Trim(), request.DueAt!.Value);
            if (TimeProblem(dueAt) is { } timeProblem) return timeProblem;

            var assignees = (request.AssigneeIds ?? []).Distinct().ToList();
            if (!await AllBelong(db, mine.HouseholdId, assignees)) return Common.Invalid("Choose people from your household.");

            var reminder = new Reminder
            {
                HouseholdId = mine.HouseholdId,
                Title = title,
                DueAt = dueAt.ToUniversalTime(),
                FirstDueAt = dueAt.ToUniversalTime(),
                Repeat = request.Repeat,
                CreatedById = user.Id(),
                Assignees = assignees.Select(id => new ReminderAssignee { UserId = id }).ToList(),
            };
            db.Reminders.Add(reminder);
            await db.SaveChangesAsync();
            schedule.CheckBy(reminder.DueAt);
            await hub.Changed(mine.HouseholdId, HouseholdHub.RemindersChanged);
            return Results.Created($"/api/reminders/{reminder.Id}", new { reminder.Id });
        });

        group.MapPut("/{id:guid}", async (Guid id, AddRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub, NotificationSchedule schedule) =>
        {
            var reminder = await Find(db, user, id);
            if (reminder is null) return Common.NotFound("That reminder no longer exists.");
            if (reminder.CompletedAt is not null) return Common.Conflict("That reminder has already been ticked off.");
            if (Problem(request) is { } problem) return problem;

            // The form only holds whole minutes. An untouched time may have passed, and that is fine.
            var dueAt = request.DueAt!.Value.ToUniversalTime();
            var timeChanged = dueAt.Ticks / TimeSpan.TicksPerMinute != reminder.DueAt.Ticks / TimeSpan.TicksPerMinute;
            if (timeChanged && TimeProblem(dueAt) is { } timeProblem) return timeProblem;

            var assignees = (request.AssigneeIds ?? []).Distinct().ToList();
            if (!await AllBelong(db, reminder.HouseholdId, assignees)) return Common.Invalid("Choose people from your household.");

            reminder.Title = request.Title!.Trim();
            await db.Entry(reminder).Collection(r => r.Assignees).LoadAsync();
            reminder.Assignees.RemoveAll(a => !assignees.Contains(a.UserId));
            reminder.Assignees.AddRange(assignees
                .Except(reminder.Assignees.Select(a => a.UserId))
                .Select(userId => new ReminderAssignee { ReminderId = reminder.Id, UserId = userId })
                .ToList());

            var rescheduled = timeChanged || request.Repeat != reminder.Repeat;
            if (rescheduled)
            {
                var zoneId = await db.Households
                    .Where(h => h.Id == reminder.HouseholdId)
                    .Select(h => h.TimeZone)
                    .SingleAsync();
                Reschedule(reminder, timeChanged ? dueAt : reminder.DueAt, request.Repeat, TimeZoneInfo.FindSystemTimeZoneById(zoneId));
            }

            await db.SaveChangesAsync();
            if (rescheduled) schedule.CheckBy(reminder.DueAt);
            await hub.Changed(reminder.HouseholdId, HouseholdHub.RemindersChanged);
            return Results.NoContent();
        });

        group.MapPatch("/{id:guid}", async (Guid id, UpdateRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub, NotificationSchedule schedule) =>
        {
            var reminder = await Find(db, user, id);
            if (reminder is null) return Common.NotFound("That reminder no longer exists.");
            if (reminder.Repeat != Repeat.Never) return Common.Invalid("A repeating reminder cannot be ticked off. Remove it to stop it.");

            reminder.CompletedAt = request.Done ? DateTimeOffset.UtcNow : null;
            await db.SaveChangesAsync();
            if (!request.Done && reminder.NotifiedAt is null) schedule.CheckBy(reminder.DueAt);
            await hub.Changed(reminder.HouseholdId, HouseholdHub.RemindersChanged);
            return Results.NoContent();
        });

        group.MapDelete("/{id:guid}", async (Guid id, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var reminder = await Find(db, user, id);
            if (reminder is null) return Common.NotFound("That reminder no longer exists.");

            db.Reminders.Remove(reminder);
            await db.SaveChangesAsync();
            await hub.Changed(reminder.HouseholdId, HouseholdHub.RemindersChanged);
            return Results.NoContent();
        });
    }

    /// <summary>Sets a new time or repeat, so the alert goes out again when it is next due.</summary>
    private static void Reschedule(Reminder reminder, DateTimeOffset dueAt, Repeat repeat, TimeZoneInfo zone)
    {
        var now = DateTimeOffset.UtcNow;
        var first = dueAt;

        // Only the time of day moved: keep counting from the first date, so "monthly on the 31st"
        // changed during February does not become the 28th for good.
        var local = TimeZoneInfo.ConvertTime(dueAt, zone).DateTime;
        if (repeat == reminder.Repeat && local.Date == TimeZoneInfo.ConvertTime(reminder.DueAt, zone).DateTime.Date)
        {
            var start = TimeZoneInfo.ConvertTime(reminder.FirstDueAt, zone).DateTime.Date + local.TimeOfDay;
            first = new DateTimeOffset(start, zone.GetUtcOffset(start)).ToUniversalTime();
        }

        // Making an overdue reminder repeat starts it from its next turn, not straight away.
        if (dueAt == reminder.DueAt && dueAt <= now && repeat != Repeat.Never)
            dueAt = NotificationJob.NextAfter(now, first, repeat, zone);

        reminder.DueAt = dueAt;
        reminder.FirstDueAt = first;
        reminder.Repeat = repeat;
        reminder.NotifiedAt = null;
    }

    private static IResult? Problem(AddRequest request)
    {
        if ((request.Title?.Trim().Length ?? 0) is 0 or > 120) return Common.Invalid("Say what to remember (up to 120 characters).");
        if (request.DueAt is null) return Common.Invalid("Choose a date and time.");
        if (!Enum.IsDefined(request.Repeat)) return Common.Invalid("Choose how often it repeats.");
        return null;
    }

    private static IResult? TimeProblem(DateTimeOffset dueAt)
    {
        if (dueAt < DateTimeOffset.UtcNow.AddMinutes(-1)) return Common.Invalid("Choose a time that has not passed.");
        if (dueAt > DateTimeOffset.UtcNow.AddYears(10)) return Common.Invalid("Choose a date within ten years.");
        return null;
    }

    private static async Task<bool> AllBelong(AppDbContext db, Guid householdId, List<Guid> userIds) =>
        await db.Memberships.CountAsync(m => m.HouseholdId == householdId && userIds.Contains(m.UserId)) == userIds.Count;

    private static async Task<Reminder?> Find(AppDbContext db, ClaimsPrincipal user, Guid id)
    {
        var mine = await db.MembershipOf(user);
        return mine is null
            ? null
            : await db.Reminders.SingleOrDefaultAsync(r => r.Id == id && r.HouseholdId == mine.HouseholdId);
    }
}
