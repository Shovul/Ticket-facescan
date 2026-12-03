using System.Net.Http.Headers;
using System.Text.Json;
using EventPass.Application.DTOs.Ai;
using EventPass.Application.Interfaces;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;

namespace EventPass.Infrastructure.ExternalServices;

public class AiServiceClient : IAiServiceClient
{
    private readonly HttpClient _httpClient;
    private readonly ILogger<AiServiceClient> _logger;
    private readonly string _apiKey;

    public AiServiceClient(HttpClient httpClient, IConfiguration configuration, ILogger<AiServiceClient> logger)
    {
        _httpClient = httpClient;
        _logger = logger;

        // Dùng 127.0.0.1 để tránh lỗi timeout 2s khi Windows resolve IPv6 [::1]
        var baseUrl = configuration["AiService:BaseUrl"] ?? "http://127.0.0.1:8000";
        _httpClient.BaseAddress = new Uri(baseUrl);
        _apiKey = configuration["AiService:ApiKey"] ?? "eventpass_internal_ai_token_2026";
    }

    public async Task<AiFaceExtractionResult> ExtractFaceEmbeddingAsync(
        Stream imageStream, 
        string fileName, 
        bool enforceDetection = true, 
        bool antiSpoofing = true, 
        bool isEnrollment = false,
        CancellationToken cancellationToken = default)
    {
        try
        {
            using var formData = new MultipartFormDataContent();
            
            // Đọc toàn bộ stream vào mảng byte để HttpClient biết trước chính xác Content-Length, loại bỏ độ trễ chunked transfer
            using var ms = new MemoryStream();
            await imageStream.CopyToAsync(ms, cancellationToken);
            var imageBytes = ms.ToArray();

            var byteContent = new ByteArrayContent(imageBytes);
            byteContent.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
            formData.Add(byteContent, "file", fileName);

            formData.Add(new StringContent(enforceDetection ? "true" : "false"), "enforce_detection");
            formData.Add(new StringContent(antiSpoofing ? "true" : "false"), "anti_spoofing");
            formData.Add(new StringContent(isEnrollment ? "true" : "false"), "is_enrollment");
            formData.Add(new StringContent(isEnrollment ? "enrollment" : "kiosk"), "mode");

            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/face/extract");
            request.Headers.Add("X-API-Key", _apiKey);
            request.Content = formData;

            var response = await _httpClient.SendAsync(request, cancellationToken);
            var json = await response.Content.ReadAsStringAsync(cancellationToken);

            var trimmed = json.TrimStart();
            if (string.IsNullOrWhiteSpace(trimmed) || trimmed.StartsWith('<'))
            {
                _logger.LogWarning("AI Service trả về phản hồi không phải JSON (HTTP {StatusCode}). Có thể đang cold-start hoặc lỗi gateway.", (int)response.StatusCode);
                return new AiFaceExtractionResult
                {
                    Success = false,
                    ErrorCode = "AI_SERVICE_UNAVAILABLE",
                    ErrorMessage = $"Dịch vụ AI nhận diện khuôn mặt đang khởi động hoặc tạm gián đoạn (HTTP {(int)response.StatusCode}). Vui lòng thử lại sau 15–30 giây."
                };
            }

            var options = new JsonSerializerOptions
            {
                PropertyNameCaseInsensitive = true
            };

            AiFaceExtractionResult? result = null;
            try
            {
                using var doc = JsonDocument.Parse(trimmed);
                var root = doc.RootElement;
                if (root.TryGetProperty("detail", out var detailElem) && detailElem.ValueKind == JsonValueKind.Object)
                {
                    root = detailElem;
                }
                result = JsonSerializer.Deserialize<AiFaceExtractionResult>(root.GetRawText(), options);
            }
            catch (JsonException ex)
            {
                _logger.LogWarning(ex, "AI Service trả về JSON không hợp lệ (HTTP {StatusCode}).", (int)response.StatusCode);
                return new AiFaceExtractionResult
                {
                    Success = false,
                    ErrorCode = response.IsSuccessStatusCode ? "AI_DESERIALIZATION_FAILED" : "AI_SERVICE_UNAVAILABLE",
                    ErrorMessage = response.IsSuccessStatusCode
                        ? "Không thể đọc dữ liệu phản hồi từ AI Service."
                        : $"Dịch vụ AI đang tạm gián đoạn (HTTP {(int)response.StatusCode}). Vui lòng thử lại sau giây lát."
                };
            }

            if (result == null)
            {
                return new AiFaceExtractionResult
                {
                    Success = false,
                    ErrorCode = "AI_DESERIALIZATION_FAILED",
                    ErrorMessage = "Không thể đọc dữ liệu phản hồi từ AI Service."
                };
            }

            // Đồng bộ fallback cho các thuộc tính
            if (string.IsNullOrEmpty(result.ErrorMessage) && !string.IsNullOrEmpty(result.Message))
            {
                result.ErrorMessage = result.Message;
            }

            if (result.Liveness == null && result.IsReal.HasValue)
            {
                result.Liveness = new LivenessInfo
                {
                    IsReal = result.IsReal.Value,
                    Score = result.FaceConfidence,
                    Status = result.IsReal.Value ? "REAL" : "SPOOF"
                };
            }

            if (result.Fiqa == null)
            {
                result.Fiqa = new FiqaInfo
                {
                    IsBlurry = result.IsBlurry,
                    BlurScore = result.BlurScore,
                    IsTooDark = result.IsTooDark,
                    IsTooBright = result.IsTooBright,
                    BrightnessScore = result.BrightnessScore,
                    IsTooSmall = result.IsTooSmall
                };
            }

            return result;
        }
        catch (HttpRequestException ex)
        {
            _logger.LogError(ex, "Lỗi kết nối tới AI Service (FastAPI): {Message}", ex.Message);
            return new AiFaceExtractionResult
            {
                Success = false,
                ErrorCode = "AI_SERVICE_UNAVAILABLE",
                ErrorMessage = $"Không thể kết nối đến AI Service tại {_httpClient.BaseAddress}."
            };
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Lỗi bất thường khi gọi AI Service: {Message}", ex.Message);
            return new AiFaceExtractionResult
            {
                Success = false,
                ErrorCode = "INTERNAL_ERROR",
                ErrorMessage = ex.Message
            };
        }
    }
}
