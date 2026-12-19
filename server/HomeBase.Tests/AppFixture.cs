using System.Collections.Concurrent;
using System.Net.Http.Json;
using HomeBase.Api.Data;
using HomeBase.Api.Features.Notifications;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Testcontainers.PostgreSql;

namespace HomeBase.Tests;

/// <summary>One real Postgres and one app, shared by the tests. Each test makes its own users.</summary>
public class AppFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer _database = new PostgreSqlBuilder("postgres:17-alpine").Build();

    public WebApplicationFactory<Program> App { get; private set; } = null!;
    public FakePush Push { get; } = new();

    /// <summary>Runs the notification job as if it were the given time.</summary>
    public async Task RunJob(DateTimeOffset now)
    {
        using var scope = App.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<NotificationJob>().Run(now);
    }

    public async Task InitializeAsync()
    {
        await _database.StartAsync();
        App = CreateApp(requestsPerMinute: 10_000);
    }

    public WebApplicationFactory<Program> CreateApp(int requestsPerMinute) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseSetting("ConnectionStrings:Default", _database.GetConnectionString());
            builder.UseSetting("RateLimit:PerMinute", requestsPerMinute.ToString());
            // Tests run the job themselves, and no test may call a real push service.
            builder.UseSetting("Notifications:Enabled", "false");
            builder.ConfigureTestServices(services => services.AddSingleton<IPushSender>(Push));
        });

    /// <summary>A second, empty database on the same Postgres, for trying out a migration.</summary>
    public string EmptyDatabase(string name) =>
        new NpgsqlConnectionStringBuilder(_database.GetConnectionString()) { Database = name }.ConnectionString;

    public async Task DisposeAsync()
    {
        await App.DisposeAsync();
        await _database.DisposeAsync();
    }

    /// <summary>A browser-like client: keeps cookies and sends the header the app sends.</summary>
    public HttpClient Client()
    {
        var client = App.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        client.DefaultRequestHeaders.Add("X-HomeBase", "1");
        return client;
    }

    public async Task<HttpClient> SignedIn(string name)
    {
        var client = Client();
        var response = await client.PostAsJsonAsync("/api/auth/register",
            new { displayName = name, email = $"{name}-{Guid.NewGuid():N}@example.test", password = "test-password" });
        response.EnsureSuccessStatusCode();
        return client;
    }
}

public class FakePush : IPushSender
{
    public ConcurrentQueue<(string Endpoint, Notice Notice)> Sent { get; } = new();
    public ConcurrentDictionary<string, bool> Gone { get; } = new();

    public Task<SendResult> Send(PushDevice device, Notice notice, CancellationToken cancel)
    {
        if (Gone.ContainsKey(device.Endpoint)) return Task.FromResult(SendResult.DeviceGone);
        Sent.Enqueue((device.Endpoint, notice));
        return Task.FromResult(SendResult.Sent);
    }

    public List<Notice> To(string endpoint) => Sent.Where(s => s.Endpoint == endpoint).Select(s => s.Notice).ToList();
}

[CollectionDefinition("app")]
public class AppCollection : ICollectionFixture<AppFixture>;
