using Npgsql;

namespace HomeBase.Api.Data;

public static class ConnectionString
{
    /// <summary>
    /// Neon shows its connection string as a postgresql:// URL, which Npgsql cannot read.
    /// This accepts either that form or the usual Host=...;Database=... form.
    /// </summary>
    public static string Normalise(string value)
    {
        if (!value.StartsWith("postgres://") && !value.StartsWith("postgresql://"))
            return value;

        var uri = new Uri(value);
        var login = uri.UserInfo.Split(':', 2);
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = uri.Port > 0 ? uri.Port : 5432,
            Database = uri.AbsolutePath.TrimStart('/'),
            Username = Uri.UnescapeDataString(login[0]),
            Password = login.Length > 1 ? Uri.UnescapeDataString(login[1]) : null,
        };
        if (uri.Query.Contains("sslmode=require"))
            builder.SslMode = SslMode.Require;
        return builder.ConnectionString;
    }
}
