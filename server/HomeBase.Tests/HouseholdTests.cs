using System.Net;
using System.Net.Http.Json;

namespace HomeBase.Tests;

public record MemberDto(string Name, bool IsOwner);
public record HouseholdDto(string Name, string InviteCode, bool IsOwner, List<MemberDto> Members);

[Collection("app")]
public class HouseholdTests(AppFixture fixture)
{
    [Fact]
    public async Task A_family_member_joins_with_the_code()
    {
        var mom = await fixture.SignedIn("Mom");
        var sam = await fixture.SignedIn("Sam");
        await mom.PostAsJsonAsync("/api/household", new { name = "Our home" });
        var household = await mom.GetFromJsonAsync<HouseholdDto>("/api/household");

        var join = await sam.PostAsJsonAsync("/api/household/join", new { code = household!.InviteCode.ToLowerInvariant() });

        Assert.Equal(HttpStatusCode.NoContent, join.StatusCode);
        var seenBySam = await sam.GetFromJsonAsync<HouseholdDto>("/api/household");
        Assert.False(seenBySam!.IsOwner);
        Assert.Equal(["Mom", "Sam"], seenBySam.Members.Select(m => m.Name));
    }

    [Fact]
    public async Task Only_the_owner_can_replace_the_code_and_the_old_one_stops_working()
    {
        var mom = await fixture.SignedIn("Mom");
        var sam = await fixture.SignedIn("Sam");
        var stranger = await fixture.SignedIn("Stranger");
        await mom.PostAsJsonAsync("/api/household", new { name = "Our home" });
        var oldCode = (await mom.GetFromJsonAsync<HouseholdDto>("/api/household"))!.InviteCode;
        await sam.PostAsJsonAsync("/api/household/join", new { code = oldCode });

        Assert.Equal(HttpStatusCode.Forbidden, (await sam.PostAsync("/api/household/code", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await mom.PostAsync("/api/household/code", null)).StatusCode);

        var join = await stranger.PostAsJsonAsync("/api/household/join", new { code = oldCode });
        Assert.Equal(HttpStatusCode.NotFound, join.StatusCode);
    }

    [Fact]
    public async Task A_person_belongs_to_one_household()
    {
        var mom = await fixture.SignedIn("Mom");
        await mom.PostAsJsonAsync("/api/household", new { name = "First" });

        var second = await mom.PostAsJsonAsync("/api/household", new { name = "Second" });

        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
    }
}
