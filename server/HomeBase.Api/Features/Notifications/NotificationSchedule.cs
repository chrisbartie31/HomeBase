namespace HomeBase.Api.Features.Notifications;

/// <summary>
/// Remembers when something is next due, so the database is only asked then.
/// Neon's free plan counts the hours the database is awake, and it sleeps after 5 idle minutes.
/// </summary>
public class NotificationSchedule
{
    private readonly Lock _lock = new();

    // The first check is straight away: anything may be waiting after a restart.
    private DateTimeOffset _next = DateTimeOffset.MinValue;

    public void CheckBy(DateTimeOffset time)
    {
        lock (_lock)
        {
            if (time < _next) _next = time;
        }
    }

    /// <summary>True when a check is due. The check then says when the next one is, with CheckBy.</summary>
    public bool TakeIfDue(DateTimeOffset now)
    {
        lock (_lock)
        {
            if (now < _next) return false;
            _next = DateTimeOffset.MaxValue;
            return true;
        }
    }
}
