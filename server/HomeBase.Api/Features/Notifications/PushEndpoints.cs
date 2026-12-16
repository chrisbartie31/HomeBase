using System.Security.Claims;
using HomeBase.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features.Notifications;

public static class PushEndpoints
{
    public record SubscribeRequest(string? Endpoint, string? P256dh, string? Auth);
    public record UnsubscribeRequest(string? Endpoint);

    // The server calls whatever address is saved, so only real push services are accepted.
    private static readonly string[] PushHosts =
        [".push.apple.com", "fcm.googleapis.com", ".push.services.mozilla.com", ".notify.windows.com"];

    public static bool IsPushService(string? endpoint) =>
        Uri.TryCreate(endpoint, UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps
        && uri.IsDefaultPort
        && PushHosts.Any(host => host.StartsWith('.') ? uri.Host.EndsWith(host) : uri.Host == host);

    public static void MapPush(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/push").RequireAuthorization();

        group.MapGet("/key", async (AppDbContext db) => Results.Ok(new { (await VapidKeys.Get(db)).PublicKey }));

        group.MapPost("/subscription", async (SubscribeRequest request, ClaimsPrincipal user, AppDbContext db) =>
        {
            if (!IsPushService(request.Endpoint) || request.Endpoint!.Length > 1000
                || request.P256dh is not { Length: > 0 and <= 200 } || request.Auth is not { Length: > 0 and <= 100 })
                return Common.Invalid("This phone sent a notification address that HomeBase cannot use.");

            // A phone belongs to whoever signed in on it last.
            var device = await db.PushDevices.SingleOrDefaultAsync(d => d.Endpoint == request.Endpoint);
            if (device is null)
            {
                db.PushDevices.Add(new PushDevice
                {
                    UserId = user.Id(), Endpoint = request.Endpoint, P256dh = request.P256dh, Auth = request.Auth,
                });
            }
            else
            {
                (device.UserId, device.P256dh, device.Auth) = (user.Id(), request.P256dh, request.Auth);
            }
            await db.SaveChangesAsync();
            return Results.NoContent();
        });

        group.MapDelete("/subscription", async ([Microsoft.AspNetCore.Mvc.FromBody] UnsubscribeRequest request, ClaimsPrincipal user, AppDbContext db) =>
        {
            var userId = user.Id();
            await db.PushDevices.Where(d => d.Endpoint == request.Endpoint && d.UserId == userId).ExecuteDeleteAsync();
            return Results.NoContent();
        });
    }
}
