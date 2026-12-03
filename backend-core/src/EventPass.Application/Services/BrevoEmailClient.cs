using System.Net.Http.Json;
using Microsoft.Extensions.Configuration;

namespace EventPass.Application.Services;

/// <summary>
/// Gửi email qua Brevo HTTP API (cổng HTTPS 443) để hoạt động trên các nền tảng chặn SMTP như Render Free.
/// </summary>
public static class BrevoEmailClient
{
    private static readonly HttpClient SharedHttpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(15)
    };

    public static string? GetApiKey(IConfiguration configuration) =>
        FirstNonEmpty(configuration["Brevo:ApiKey"], configuration["BREVO_API_KEY"]);

    public static string? GetSenderEmail(IConfiguration configuration) =>
        FirstNonEmpty(
            configuration["Brevo:SenderEmail"],
            configuration["BREVO_SENDER_EMAIL"],
            configuration["BookingMail:From"],
            configuration["BOOKING_MAIL_FROM"],
            configuration["EmailSettings:SenderEmail"],
            configuration["EMAIL_SENDER"]);

    public static string GetSenderName(IConfiguration configuration) =>
        FirstNonEmpty(configuration["Brevo:SenderName"], configuration["BREVO_SENDER_NAME"]) ?? "EventPass";

    public static async Task<(bool Success, string? ErrorDetail)> SendAsync(
        IConfiguration configuration,
        string toEmail,
        string subject,
        string htmlBody,
        CancellationToken ct = default)
    {
        var apiKey = GetApiKey(configuration);
        var senderEmail = GetSenderEmail(configuration);
        if (string.IsNullOrWhiteSpace(apiKey) || string.IsNullOrWhiteSpace(senderEmail))
            return (false, "Thiếu Brevo:ApiKey (BREVO_API_KEY) hoặc địa chỉ email người gửi.");

        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.brevo.com/v3/smtp/email");
        request.Headers.TryAddWithoutValidation("api-key", apiKey);
        request.Headers.TryAddWithoutValidation("Accept", "application/json");
        request.Content = JsonContent.Create(new
        {
            sender = new { name = GetSenderName(configuration), email = senderEmail },
            to = new[] { new { email = toEmail.Trim() } },
            subject,
            htmlContent = htmlBody
        });

        using var response = await SharedHttpClient.SendAsync(request, ct);
        if (response.IsSuccessStatusCode)
            return (true, null);

        var detail = await response.Content.ReadAsStringAsync(ct);
        return (false, $"Brevo HTTP {(int)response.StatusCode}: {detail}");
    }

    private static string? FirstNonEmpty(params string?[] values)
    {
        foreach (var v in values)
        {
            if (!string.IsNullOrWhiteSpace(v))
                return v.Trim();
        }
        return null;
    }
}
