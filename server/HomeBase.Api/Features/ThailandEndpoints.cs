using HomeBase.Api.Data;
using HomeBase.Api.Hubs;

namespace HomeBase.Api.Features;

/// <summary>What the parents are asked to bring back from Thailand. No suggestions and no notifications.</summary>
public static class ThailandEndpoints
{
    public static void MapThailand(this IEndpointRouteBuilder app) => app.MapList(new SharedList<ThailandItem>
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
        },
        Make = name => new ThailandItem { Name = name },
        SetNote = (item, note) => item.Note = note,
    });
}
