using System.Net;

namespace HomeBase.Tests;

[Collection("app")]
public class HealthTests(AppFixture fixture)
{
    [Fact]
    public async Task Health_is_ok_when_the_database_is_reachable()
    {
        var response = await fixture.Client().GetAsync("/api/health/database");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Unknown_api_path_is_not_found()
    {
        var response = await fixture.Client().GetAsync("/api/nope");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
