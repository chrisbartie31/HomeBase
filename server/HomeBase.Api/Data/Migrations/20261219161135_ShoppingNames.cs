using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace HomeBase.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class ShoppingNames : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "ShoppingNames",
                columns: table => new
                {
                    HouseholdId = table.Column<Guid>(type: "uuid", nullable: false),
                    NameKey = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    Quantity = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    TimesAdded = table.Column<int>(type: "integer", nullable: false),
                    LastAddedAt = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ShoppingNames", x => new { x.HouseholdId, x.NameKey });
                    table.ForeignKey(
                        name: "FK_ShoppingNames_Households_HouseholdId",
                        column: x => x.HouseholdId,
                        principalTable: "Households",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            // Start each household off with what is on its list now.
            migrationBuilder.Sql("""
                INSERT INTO "ShoppingNames" ("HouseholdId", "NameKey", "Name", "Quantity", "TimesAdded", "LastAddedAt")
                SELECT "HouseholdId",
                       lower("Name"),
                       (array_agg("Name" ORDER BY "CreatedAt" DESC))[1],
                       (array_agg("Quantity" ORDER BY "CreatedAt" DESC) FILTER (WHERE "Quantity" IS NOT NULL))[1],
                       count(*),
                       max("CreatedAt")
                FROM "ShoppingItems"
                GROUP BY "HouseholdId", lower("Name")
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ShoppingNames");
        }
    }
}
