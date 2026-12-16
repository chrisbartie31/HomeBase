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

            var title = request.Title?.Trim() ?? "";
            if (title.Length is 0 or > 120) return Common.Invalid("Say what to remember (up to 120 characters).");
            if (request.DueAt is not { } dueAt) return Common.Invalid("Choose a date and time.");
            if (dueAt < DateTimeOffset.UtcNow.AddMinutes(-1)) return Common.Invalid("Choose a time that has not passed.");
            if (dueAt > DateTimeOffset.UtcNow.AddYears(10)) return Common.Invalid("Choose a date within ten years.");
            if (!Enum.IsDefined(request.Repeat)) return Common.Invalid("Choose how often it repeats.");

            var assignees = (request.AssigneeIds ?? []).Distinct().ToList();
            var known = await db.Memberships.CountAsync(m => m.HouseholdId == mine.HouseholdId && assignees.Contains(m.UserId));
            if (known != assignees.Count) return Common.Invalid("Choose people from your household.");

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

    private static async Task<Reminder?> Find(AppDbContext db, ClaimsPrincipal user, Guid id)
    {
        var mine = await db.MembershipOf(user);
        return mine is null
            ? null
            : await db.Reminders.SingleOrDefaultAsync(r => r.Id == id && r.HouseholdId == mine.HouseholdId);
    }
}
