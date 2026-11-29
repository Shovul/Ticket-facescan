"use client";

import { useEffect, useState } from "react";

// Sinh chữ ký động theo chu kỳ 30 giây cho mã QR Thẻ Vé Điện Tử (EP2)
export function computeQrToken(ticketCode: string, windowIdx: number): string {
  const input = `${ticketCode}|${windowIdx}|EventPassDynamicQR`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

export function getDynamicPassQr(ticketCode: string, size = 160) {
  const nowSec = Math.floor(Date.now() / 1000);
  const windowIdx = Math.floor(nowSec / 30);
  const secondsLeft = 30 - (nowSec % 30);
  const token = computeQrToken(ticketCode, windowIdx);
  const payload = `EP2|${ticketCode}|${windowIdx}|${token}`;
  return {
    qrUrl: `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encodeURIComponent(payload)}`,
    secondsLeft,
    token,
    windowIdx,
  };
}

export function verifyDynamicQrToken(ticketCode: string, windowIdx: number, token: string): boolean {
  return computeQrToken(ticketCode, windowIdx) === token;
}

export default function DynamicTicketQr({
  ticketCode,
  size = 150,
  className = "",
  showCode = false,
}: {
  ticketCode: string;
  size?: number;
  className?: string;
  showCode?: boolean;
}) {
  const [, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);

  const dynQr = getDynamicPassQr(ticketCode, size);

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
      <img
        className={className}
        src={dynQr.qrUrl}
        width={size}
        height={size}
        alt={`QR động vé ${ticketCode}`}
      />
      {showCode && <code style={{ marginTop: "6px" }}>{ticketCode}</code>}
      <div style={{ marginTop: "6px", fontSize: "12px", fontWeight: 600, color: "#0f766e" }}>
        🔄 QR động tự đổi sau {dynQr.secondsLeft}s
      </div>
      <div
        style={{
          width: `${size}px`,
          height: "4px",
          background: "#e2e8f0",
          borderRadius: "4px",
          marginTop: "5px",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${(dynQr.secondsLeft / 30) * 100}%`,
            height: "100%",
            background: "#0f766e",
            transition: "width 0.9s linear",
          }}
        />
      </div>
    </div>
  );
}
