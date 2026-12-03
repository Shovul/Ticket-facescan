namespace EventPass.Application.Interfaces;

public record DynamicQrPayload(string Payload, int SecondsLeft, long WindowIndex, DateTime ServerTime);

public interface IDynamicQrService
{
    DynamicQrPayload Generate(string ticketCode);
    bool TryVerify(string rawCode, out string ticketCode, out string errorCode, out string errorMessage);
}
