using System.Security.Claims;
using HomeBase.Api.Data;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

/// <summary>What the parents are asked to bring back from Thailand. No suggestions and no notifications.</summary>
public static class ThailandEndpoints
{
    private const int MaxPhotos = 4;

    // The app sends about a quarter of this. The database is small, so nothing much bigger gets in.
    private const int MaxPhotoBytes = 1024 * 1024;

    public static void MapThailand(this IEndpointRouteBuilder app)
    {
        var group = app.MapList(new SharedList<ThailandItem>
        {
            Path = "/api/thailand",
            ClearPath = "/clear-bought",
            ChangedMessage = HouseholdHub.ThailandChanged,
            View = i => new
            {
                i.Id,
                i.Name,
                i.Quantity,
                i.Note,
                AddedBy = i.AddedBy.DisplayName,
                Checked = i.CheckedAt != null,
                // Only which ones. Each phone then fetches those it does not have yet.
                Photos = i.Photos.OrderBy(p => p.AddedAt).Select(p => p.Id).ToList(),
            },
            Make = name => new ThailandItem { Name = name },
            SetNote = (item, note) => item.Note = note,
        });

        group.MapPut("/{itemId:guid}/photos/{photoId:guid}", async (
            Guid itemId, Guid photoId, HttpRequest request, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub, CancellationToken cancel) =>
        {
            var mine = await db.MembershipOf(user);
            var onList = mine is not null
                && await db.ThailandItems.AnyAsync(i => i.Id == itemId && i.HouseholdId == mine.HouseholdId, cancel);
            if (!onList) return Common.NotFound("That item is no longer on the list.");

            // The reply to an earlier send may have been lost.
            if (await db.ThailandPhotos.AnyAsync(p => p.Id == photoId && p.ItemId == itemId, cancel)) return Results.NoContent();
            if (await db.ThailandPhotos.CountAsync(p => p.ItemId == itemId, cancel) >= MaxPhotos)
                return Common.Invalid($"An item can have up to {MaxPhotos} photos.");

            if (await ReadPhoto(request.Body, cancel) is not { } jpeg) return Common.Invalid("That photo cannot be used.");

            db.Add(new ThailandPhoto { Id = photoId, ItemId = itemId, Jpeg = jpeg, AddedAt = DateTimeOffset.UtcNow });
            await db.SaveChangesAsync(cancel);
            await hub.Changed(mine!.HouseholdId, HouseholdHub.ThailandChanged);
            return Results.NoContent();
        });

        group.MapGet("/photos/{photoId:guid}", async (Guid photoId, HttpResponse response, ClaimsPrincipal user, AppDbContext db) =>
        {
            var jpeg = await Find(db, await db.MembershipOf(user), photoId).Select(p => p.Jpeg).SingleOrDefaultAsync();
            if (jpeg is null) return Common.NotFound("That photo has been removed.");

            // The app keeps its own copy, which it deletes on sign out. The browser must not keep another.
            response.Headers.CacheControl = "no-store";
            response.Headers.XContentTypeOptions = "nosniff";
            return Results.Bytes(jpeg, "image/jpeg");
        });

        group.MapDelete("/photos/{photoId:guid}", async (Guid photoId, ClaimsPrincipal user, AppDbContext db, IHubContext<HouseholdHub> hub) =>
        {
            var mine = await db.MembershipOf(user);
            if (await Find(db, mine, photoId).ExecuteDeleteAsync() == 0) return Common.NotFound("That photo has been removed.");

            await hub.Changed(mine!.HouseholdId, HouseholdHub.ThailandChanged);
            return Results.NoContent();
        });
    }

    // Another household's photo looks exactly like one that does not exist.
    private static IQueryable<ThailandPhoto> Find(AppDbContext db, Membership? mine, Guid photoId)
    {
        var householdId = mine?.HouseholdId;
        return db.ThailandPhotos.Where(p => p.Id == photoId && p.Item.HouseholdId == householdId);
    }

    /// <summary>Null if it is too big or not a JPEG.</summary>
    private static async Task<byte[]?> ReadPhoto(Stream body, CancellationToken cancel)
    {
        var bytes = new byte[MaxPhotoBytes + 1];
        var length = await body.ReadAtLeastAsync(bytes, bytes.Length, throwOnEndOfStream: false, cancel);
        return length <= MaxPhotoBytes && bytes.AsSpan(0, length).StartsWith((ReadOnlySpan<byte>)[0xFF, 0xD8, 0xFF])
            ? bytes[..length]
            : null;
    }
}
