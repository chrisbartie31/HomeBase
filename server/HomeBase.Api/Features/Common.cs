using System.Security.Claims;
using HomeBase.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features;

public static class Common
{
    public const string AuthRateLimit = "auth";

    public static Guid Id(this ClaimsPrincipal user) =>
        Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);

    /// <summary>The household always comes from the signed-in user, never from the request.</summary>
    public static Task<Membership?> MembershipOf(this AppDbContext db, ClaimsPrincipal user)
    {
        var userId = user.Id();
        return db.Memberships.SingleOrDefaultAsync(m => m.UserId == userId);
    }

    public static IResult Invalid(string message) =>
        Results.Problem(message, statusCode: StatusCodes.Status400BadRequest);

    public static IResult Conflict(string message) =>
        Results.Problem(message, statusCode: StatusCodes.Status409Conflict);

    public static IResult NotFound(string message) =>
        Results.Problem(message, statusCode: StatusCodes.Status404NotFound);
}
