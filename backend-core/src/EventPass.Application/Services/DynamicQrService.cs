using System.Security.Cryptography;
using System.Text;
using EventPass.Application.Interfaces;
using Microsoft.Extensions.Configuration;

namespace EventPass.Application.Services;

public class DynamicQrService(IConfiguration configuration) : IDynamicQrService
{
    private const int WindowSeconds = 30;

    private byte[] SecretBytes => Encoding.UTF8.GetBytes(
        configuration["DynamicQr:Secret"]
        ?? configuration["Jwt:Key"]
        ?? configuration["JWT_SECRET"]
        ?? "EventPassDefaultSecureDynamicQrSecretKey2026!");

    public DynamicQrPayload Generate(string ticketCode)
    {
        var now = DateTimeOffset.UtcNow;
        var nowSec = now.ToUnixTimeSeconds();
        var windowIdx = nowSec / WindowSeconds;
        var secondsLeft = WindowSeconds - (int)(nowSec % WindowSeconds);
        var signature = ComputeSignature(ticketCode.Trim(), windowIdx);
        return new DynamicQrPayload($"EP2|{ticketCode.Trim()}|{windowIdx}|{signature}", secondsLeft, windowIdx, now.UtcDateTime);
    }

    public bool TryVerify(string rawCode, out string ticketCode, out string errorCode, out string errorMessage)
    {
        var trimmed = (rawCode ?? string.Empty).Trim();
        if (!trimmed.StartsWith("EP2|", StringComparison.Ordinal))
        {
            ticketCode = trimmed;
            errorCode = string.Empty;
            errorMessage = string.Empty;
            return true;
        }

        var parts = trimmed.Split('|');
        if (parts.Length != 4 || string.IsNullOrWhiteSpace(parts[1]) || !long.TryParse(parts[2], out var qrWindow) || string.IsNullOrWhiteSpace(parts[3]))
        {
            ticketCode = parts.Length > 1 ? parts[1] : trimmed;
            errorCode = "QR_INVALID";
            errorMessage = "Mã QR không đúng định dạng hoặc chữ ký không hợp lệ!";
            return false;
        }

        ticketCode = parts[1].Trim();
        var expected = Encoding.ASCII.GetBytes(ComputeSignature(ticketCode, qrWindow));
        var actual = Encoding.ASCII.GetBytes(parts[3].Trim().ToLowerInvariant());
        if (expected.Length != actual.Length || !CryptographicOperations.FixedTimeEquals(expected, actual))
        {
            errorCode = "QR_INVALID";
            errorMessage = "Mã QR không đúng định dạng hoặc chữ ký không hợp lệ!";
            return false;
        }

        var nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        var qrStartSec = qrWindow * WindowSeconds;
        var qrEndSec = (qrWindow + 1) * WindowSeconds;
        // Chỉ châm chước 3 giây trễ mạng quanh mốc đổi mã 30s; quá hạn sẽ báo QR_EXPIRED ngay
        if (nowSec < qrStartSec - 3 || nowSec > qrEndSec + 3)
        {
            errorCode = "QR_EXPIRED";
            errorMessage = "Mã QR động đã hết hạn (quá 30 giây). Vui lòng dùng mã QR mới nhất trên ứng dụng!";
            return false;
        }

        errorCode = string.Empty;
        errorMessage = string.Empty;
        return true;
    }

    private string ComputeSignature(string ticketCode, long windowIdx)
    {
        var payload = Encoding.UTF8.GetBytes($"{ticketCode}|{windowIdx}");
        var hash = HMACSHA256.HashData(SecretBytes, payload);
        return Convert.ToHexString(hash[..16]).ToLowerInvariant();
    }
}
