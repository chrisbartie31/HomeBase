using System.Text.Json.Serialization;
using System.Threading.RateLimiting;
using HomeBase.Api.Data;
using HomeBase.Api.Features;
using HomeBase.Api.Features.Notifications;
using HomeBase.Api.Hubs;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<AppDbContext>((services, options) =>
{
    var value = services.GetRequiredService<IConfiguration>().GetConnectionString("Default")
        ?? throw new InvalidOperationException("Set ConnectionStrings__Default to the database.");
    options.UseNpgsql(ConnectionString.Normalise(value));
});

builder.Services.AddDataProtection()
    .SetApplicationName("HomeBase")
    .PersistKeysToDbContext<AppDbContext>();

builder.Services
    .AddIdentityCore<AppUser>(options =>
    {
        options.User.RequireUniqueEmail = true;
        options.Password.RequiredLength = 8;
        options.Password.RequireDigit = false;
        options.Password.RequireLowercase = false;
        options.Password.RequireUppercase = false;
        options.Password.RequireNonAlphanumeric = false;
    })
    .AddEntityFrameworkStores<AppDbContext>()
    .AddSignInManager();

builder.Services.AddAuthentication(IdentityConstants.ApplicationScheme).AddIdentityCookies();
builder.Services.AddAuthorization();
builder.Services.AddScoped<PasswordResets>();

builder.Services.ConfigureApplicationCookie(options =>
{
    options.Cookie.Name = "homebase";
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Lax;
    // Plain http is only used on a developer's own machine.
    options.Cookie.SecurePolicy = builder.Environment.IsDevelopment()
        ? CookieSecurePolicy.SameAsRequest
        : CookieSecurePolicy.Always;
    options.ExpireTimeSpan = TimeSpan.FromDays(90);
    options.SlidingExpiration = true;
    // Checked on every request rather than every 30 minutes, so a password reset signs other phones out at once.
    options.Events.OnValidatePrincipal = async context =>
    {
        var signIn = context.HttpContext.RequestServices.GetRequiredService<SignInManager<AppUser>>();
        if (await signIn.ValidateSecurityStampAsync(context.Principal) is null) context.RejectPrincipal();
    };
    options.Events.OnRedirectToLogin = context =>
    {
        context.Response.StatusCode = StatusCodes.Status401Unauthorized;
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToAccessDenied = context =>
    {
        context.Response.StatusCode = StatusCodes.Status403Forbidden;
        return Task.CompletedTask;
    };
});

// Render sits in front of the app, so the caller's address arrives in a header.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy(Common.AuthRateLimit, context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = context.RequestServices.GetRequiredService<IConfiguration>()
                .GetValue("RateLimit:PerMinute", 20),
            Window = TimeSpan.FromMinutes(1),
        }));
});

builder.Services.AddSignalR();
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));

builder.Services.AddHttpClient<IPushSender, WebPushSender>();
builder.Services.AddScoped<NotificationJob>();
builder.Services.AddSingleton<NotificationSchedule>();
if (builder.Configuration.GetValue("Notifications:Enabled", true))
    builder.Services.AddHostedService<NotificationLoop>();
builder.Services.AddHealthChecks().AddDbContextCheck<AppDbContext>();

var app = builder.Build();

// One server runs the app, so it can safely bring the database up to date as it starts.
using (var scope = app.Services.CreateScope())
{
    await scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.MigrateAsync();
}

app.UseForwardedHeaders();

// The built React app is copied into wwwroot, so one service serves both.
app.UseDefaultFiles();
app.UseStaticFiles();

app.UseRouting();
app.UseRateLimiter();

// Another website cannot add a custom header to a request without permission,
// so requiring one stops it from acting as a signed-in family member.
app.Use(async (context, next) =>
{
    var changesData = !HttpMethods.IsGet(context.Request.Method) && !HttpMethods.IsHead(context.Request.Method);
    if (changesData && context.Request.Path.StartsWithSegments("/api") && !context.Request.Headers.ContainsKey("X-HomeBase"))
    {
        context.Response.StatusCode = StatusCodes.Status400BadRequest;
        return;
    }
    await next();
});

app.UseAuthentication();
app.UseAuthorization();

// Render and the keep-awake job call this often, so it must not wake the database.
app.MapHealthChecks("/api/health", new HealthCheckOptions { Predicate = _ => false });
app.MapHealthChecks("/api/health/database");
app.MapAuth();
app.MapHousehold();
app.MapShopping();
app.MapThailand();
app.MapReminders();
app.MapPush();
app.MapHub<HouseholdHub>("/hubs/household");

// Unknown API paths must be a 404, not the React page.
app.Map("/api/{**path}", () => Results.NotFound());
app.MapFallbackToFile("index.html");

app.Run();

public partial class Program;
