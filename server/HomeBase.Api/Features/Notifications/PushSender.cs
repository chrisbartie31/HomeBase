using System.Buffers.Text;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using HomeBase.Api.Data;
using Lib.Net.Http.WebPush;
using Lib.Net.Http.WebPush.Authentication;
using Microsoft.EntityFrameworkCore;

namespace HomeBase.Api.Features.Notifications;

/// <param name="Tab">The screen the notification opens.</param>
public record Notice(string Title, string Body, string Tab);

public enum SendResult { Sent, DeviceGone, Failed }

public interface IPushSender
{
    Task<SendResult> Send(PushDevice device, Notice notice, CancellationToken cancel);
}

public static class VapidKeys
{
    /// <summary>Made on first use and kept in the database, so there is nothing to set up by hand.</summary>
    public static async Task<VapidKey> Get(AppDbContext db, CancellationToken cancel = default)
    {
        var existing = await db.VapidKeys.SingleOrDefaultAsync(k => k.Id == 1, cancel);
        if (existing is not null) return existing;

        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var parameters = ecdsa.ExportParameters(includePrivateParameters: true);
        var key = new VapidKey
        {
            Id = 1,
            PublicKey = Base64Url.EncodeToString((byte[])[4, .. parameters.Q.X!, .. parameters.Q.Y!]),
            PrivateKey = Base64Url.EncodeToString(parameters.D!),
        };
        db.VapidKeys.Add(key);
        await db.SaveChangesAsync(cancel);
        return key;
    }
}

public class WebPushSender(HttpClient http, AppDbContext db, IConfiguration config, ILogger<WebPushSender> log)
    : IPushSender
{
    public async Task<SendResult> Send(PushDevice device, Notice notice, CancellationToken cancel)
    {
        var key = await VapidKeys.Get(db, cancel);
        var client = new PushServiceClient(http)
        {
            DefaultAuthentication = new VapidAuthentication(key.PublicKey, key.PrivateKey)
            {
                // Apple refuses the request without a real https: or mailto: address here.
                Subject = config["Push:Subject"] ?? "https://github.com/chrisbartie31/HomeBase",
            },
        };

        var subscription = new PushSubscription { Endpoint = device.Endpoint };
        subscription.SetKey(PushEncryptionKeyName.P256DH, device.P256dh);
        subscription.SetKey(PushEncryptionKeyName.Auth, device.Auth);

        var message = new PushMessage(JsonSerializer.Serialize(notice, JsonSerializerOptions.Web))
        {
            TimeToLive = 24 * 60 * 60,
            Urgency = PushMessageUrgency.High,
        };

        try
        {
            await client.RequestPushMessageDeliveryAsync(subscription, message, cancel);
            return SendResult.Sent;
        }
        catch (PushServiceClientException e) when (e.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Gone)
        {
            return SendResult.DeviceGone;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogWarning(e, "A notification could not be sent.");
            return SendResult.Failed;
        }
    }
}
