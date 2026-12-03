using System.Net;
using System.Net.Mail;
using System.Text;
using EventPass.Application.DTOs.Bookings;
using EventPass.Application.Interfaces;
using EventPass.Application.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace EventPass.Infrastructure.ExternalServices;

public class BookingEmailSender(IConfiguration configuration, ILogger<BookingEmailSender> logger) : IBookingEmailSender
{
    // Lỗi gửi thư không làm mất hiệu lực của vé đã phát hành.
    public async Task<bool> SendAsync(BookingEmail message, CancellationToken ct)
    {
        var hasBrevo = !string.IsNullOrWhiteSpace(BrevoEmailClient.GetApiKey(configuration));
        var hasSmtp = !string.IsNullOrWhiteSpace(configuration["BookingMail:Host"])
            && !string.IsNullOrWhiteSpace(configuration["BookingMail:From"]);

        if (!hasBrevo && !hasSmtp)
        {
            logger.LogInformation("Chưa cấu hình gửi email cho đơn {OrderCode}.", message.OrderCode);
            return false;
        }

        try
        {
            var frontendBase = (configuration["Frontend:BaseUrl"] ?? "https://ticket-facescan.vercel.app").TrimEnd('/');
            var myTicketsUrl = $"{frontendBase}/my-tickets";
            var localStart = message.StartTime.ToLocalTime().ToString("HH:mm dd/MM/yyyy");

            var ticketsHtml = new StringBuilder();
            foreach (var t in message.Tickets)
            {
                ticketsHtml.Append($"""
                    <div style="border:1px solid #cbd5e1;border-radius:12px;padding:14px 16px;margin-bottom:12px;background:#f8fafc;">
                      <div style="font-size:12px;font-weight:700;color:#0f766e;text-transform:uppercase;margin-bottom:4px;">{WebUtility.HtmlEncode(t.TicketTypeName)}</div>
                      <div style="font-size:16px;font-weight:700;color:#0f172a;margin-bottom:6px;">{WebUtility.HtmlEncode(t.AttendeeName)}</div>
                      <div style="font-size:13px;color:#475569;">
                        <strong>Mã định danh vé (đã che bảo mật):</strong>
                        <code style="background:#e2e8f0;padding:2px 6px;border-radius:4px;color:#0f172a;">{WebUtility.HtmlEncode(MaskTicketCode(t.TicketCode))}</code>
                      </div>
                    </div>
                """);
            }

            var htmlBody = $"""
                <!DOCTYPE html>
                <html lang="vi">
                <body style="margin:0;padding:20px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
                  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
                    <div style="background:linear-gradient(135deg,#0f294a,#0f766e);padding:20px 24px;color:#ffffff;">
                      <div style="font-size:12px;letter-spacing:1px;text-transform:uppercase;opacity:0.85;">EventPass Digital Ticket</div>
                      <h2 style="margin:6px 0 0 0;font-size:20px;">{WebUtility.HtmlEncode(message.EventTitle)}</h2>
                    </div>
                    <div style="padding:20px 24px;">
                      <p style="margin:0 0 14px 0;font-size:14px;color:#334155;line-height:1.6;">
                        <strong>Thời gian:</strong> {localStart}<br/>
                        <strong>Địa điểm:</strong> {WebUtility.HtmlEncode(message.Location)}<br/>
                        <strong>Mã đơn hàng:</strong> {WebUtility.HtmlEncode(message.OrderCode)}
                      </p>
                      {ticketsHtml}
                      <div style="text-align:center;margin:22px 0 14px 0;">
                        <a href="{myTicketsUrl}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 24px;border-radius:8px;font-size:14px;">
                          Mở Thẻ Vé Điện Tử &amp; QR Động (tự đổi mỗi 30s)
                        </a>
                      </div>
                      <p style="margin:12px 0 0 0;font-size:12.5px;color:#64748b;line-height:1.5;">
                        • Vui lòng hoàn tất Face ID để đi qua làn Kiosk nhận diện khuôn mặt siêu tốc (&lt; 1s).<br/>
                        • Hệ thống chỉ chấp nhận <strong>mã QR động 30s</strong> hiển thị trực tiếp trên Thẻ Vé Điện Tử (chống chụp màn hình).<br/>
                        • Để bảo mật, mã vé trong email được che một phần; vui lòng đăng nhập để xem mã đầy đủ hoặc xuất trình tại quầy hỗ trợ Admin kèm đối chiếu ảnh gốc.
                      </p>
                    </div>
                  </div>
                </body>
                </html>
            """;

            var subject = $"[EventPass] Vé điện tử: {message.EventTitle} ({message.OrderCode})";

            if (hasBrevo)
            {
                var (ok, error) = await BrevoEmailClient.SendAsync(configuration, message.Recipient, subject, htmlBody, ct);
                if (!ok)
                    logger.LogWarning("Gửi email qua Brevo thất bại cho đơn {OrderCode}: {Error}", message.OrderCode, error);
                return ok;
            }

            using var client = new SmtpClient(configuration["BookingMail:Host"], configuration.GetValue("BookingMail:Port", 587))
            {
                EnableSsl = configuration.GetValue("BookingMail:EnableSsl", true),
                Credentials = new NetworkCredential(configuration["BookingMail:Username"], configuration["BookingMail:Password"])
            };

            using var mail = new MailMessage(configuration["BookingMail:From"]!, message.Recipient)
            {
                Subject = subject,
                Body = htmlBody,
                IsBodyHtml = true,
                BodyEncoding = Encoding.UTF8,
                SubjectEncoding = Encoding.UTF8
            };
            // Giới hạn thời gian chờ SMTP (mặc định 5s, cấu hình qua BookingMail:TimeoutSeconds) tránh treo đơn khi bị chặn cổng mail
            var timeoutSeconds = Math.Max(1, configuration.GetValue("BookingMail:TimeoutSeconds", 5));
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
            await client.SendMailAsync(mail, timeoutCts.Token);
            return true;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning("Gửi email đơn {OrderCode} quá thời gian chờ SMTP.", message.OrderCode);
            return false;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "Không gửi được email đơn {OrderCode}.", message.OrderCode);
            return false;
        }
    }

    private static string MaskTicketCode(string? ticketCode)
    {
        if (string.IsNullOrWhiteSpace(ticketCode)) return string.Empty;
        var code = ticketCode.Trim();
        if (code.Length <= 9) return code;
        var prefix = code.StartsWith("PASS", StringComparison.OrdinalIgnoreCase) ? code[..4] : code[..2];
        return $"{prefix}****{code[^5..]}";
    }
}
