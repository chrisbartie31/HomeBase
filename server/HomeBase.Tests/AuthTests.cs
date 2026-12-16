using System.Net;
using System.Net.Http.Json;
using HomeBase.Api.Data;

namespace HomeBase.Tests;

[Collection("app")]
public class AuthTests(AppFixture fixture)
{
    [Fact]
    public async Task A_person_can_register_sign_out_and_sign_in_again()
    {
        var client = fixture.Client();
        var email = $"sam-{Guid.NewGuid():N}@example.test";

        var register = await client.PostAsJsonAsync("/api/auth/register",
            new { displayName = "Sam", email, password = "test-password" });
        Assert.Equal(HttpStatusCode.NoContent, register.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/me")).StatusCode);

        await client.PostAsync("/api/auth/logout", null);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/me")).StatusCode);

        var wrong = await client.PostAsJsonAsync("/api/auth/login", new { email, password = "not-the-password" });
        Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);

        var right = await client.PostAsJsonAsync("/api/auth/login", new { email, password = "test-password" });
        Assert.Equal(HttpStatusCode.NoContent, right.StatusCode);
    }

    [Fact]
    public async Task A_change_without_the_app_header_is_refused()
    {
        var client = fixture.Client();
        client.DefaultRequestHeaders.Remove("X-HomeBase");

        var response = await client.PostAsJsonAsync("/api/auth/login", new { email = "a@example.test", password = "x" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Repeated_sign_in_attempts_are_limited()
    {
        await using var app = fixture.CreateApp(requestsPerMinute: 2);
        var client = app.CreateClient();
        client.DefaultRequestHeaders.Add("X-HomeBase", "1");
        var body = new { email = "nobody@example.test", password = "wrong-password" };

        await client.PostAsJsonAsync("/api/auth/login", body);
        await client.PostAsJsonAsync("/api/auth/login", body);
        var third = await client.PostAsJsonAsync("/api/auth/login", body);

        Assert.Equal(HttpStatusCode.TooManyRequests, third.StatusCode);
    }

    [Fact]
    public void A_neon_url_becomes_a_connection_string_the_driver_reads()
    {
        var result = ConnectionString.Normalise("postgresql://user:p%40ss@host.example.test/db?sslmode=require");

        Assert.Contains("Host=host.example.test", result);
        Assert.Contains("Database=db", result);
        Assert.Contains("Password=p@ss", result);
        Assert.Contains("SSL Mode=Require", result);
    }
}
