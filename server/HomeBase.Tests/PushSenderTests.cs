using System.Buffers.Text;
using System.Net;
using System.Security.Cryptography;
using HomeBase.Api.Data;
using HomeBase.Api.Features.Notifications;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace HomeBase.Tests;

[Collection("app")]
public class PushSenderTests(AppFixture fixture)
{
    private class Recorder(HttpStatusCode reply) : HttpMessageHandler
    {
        public HttpRequestMessage? Request { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
        {
            Request = request;
            return Task.FromResult(new HttpResponseMessage(reply));
        }
    }

    // A real key pair, as a phone would make, so the message is really encrypted.
    private static PushDevice Phone()
    {
        using var ecdh = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var q = ecdh.ExportParameters(false).Q;
        return new PushDevice
        {
            Endpoint = "https://web.push.apple.com/test",
            P256dh = Base64Url.EncodeToString((byte[])[4, .. q.X!, .. q.Y!]),
            Auth = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(16)),
        };
    }

    [Theory]
    [InlineData(HttpStatusCode.Created, SendResult.Sent)]
    [InlineData(HttpStatusCode.Gone, SendResult.DeviceGone)]
    [InlineData(HttpStatusCode.Forbidden, SendResult.Failed)]
    public async Task Sends_a_signed_encrypted_message_and_reads_the_reply(HttpStatusCode reply, SendResult expected)
    {
        using var scope = fixture.App.Services.CreateScope();
        var recorder = new Recorder(reply);
        var sender = new WebPushSender(new HttpClient(recorder), scope.ServiceProvider.GetRequiredService<AppDbContext>(),
            scope.ServiceProvider.GetRequiredService<IConfiguration>(), NullLogger<WebPushSender>.Instance);

        var result = await sender.Send(Phone(), new Notice("Reminder", "Take bins out", "reminders"), default);

        Assert.Equal(expected, result);
        Assert.NotNull(recorder.Request!.Headers.Authorization);
        Assert.Contains("aes128gcm", recorder.Request.Content!.Headers.ContentEncoding);
    }
}
