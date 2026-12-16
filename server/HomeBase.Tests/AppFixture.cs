using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Testcontainers.PostgreSql;

namespace HomeBase.Tests;

/// <summary>One real Postgres and one app, shared by the tests. Each test makes its own users.</summary>
public class AppFixture : IAsyncLifetime
{
    private readonly PostgreSqlContainer _database = new PostgreSqlBuilder("postgres:17-alpine").Build();

    public WebApplicationFactory<Program> App { get; private set; } = null!;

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
        });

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

[CollectionDefinition("app")]
public class AppCollection : ICollectionFixture<AppFixture>;
