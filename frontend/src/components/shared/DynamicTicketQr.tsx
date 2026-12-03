"use client";

import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { customerApi } from "../../services/customerApi";

export default function DynamicTicketQr({
  orderCode,
  itemId,
  ticketCode,
  initialPayload,
  initialSecondsLeft = 30,
  size = 150,
  className = "",
  showCode = false,
}: {
  orderCode?: string;
  itemId?: number;
  ticketCode: string;
  initialPayload?: string;
  initialSecondsLeft?: number;
  size?: number;
  className?: string;
  showCode?: boolean;
}) {
  const [payload, setPayload] = useState<string>(initialPayload || "");
  const [secondsLeft, setSecondsLeft] = useState<number>(initialSecondsLeft);
  const [error, setError] = useState<string>("");

  const canRefreshFromServer = Boolean(orderCode && itemId);

  const fetchQr = useCallback(async () => {
    if (!orderCode || !itemId) return;
    try {
      const res = await customerApi.dynamicQr(orderCode, itemId);
      setPayload(res.payload);
      setSecondsLeft(res.secondsLeft > 0 ? res.secondsLeft : 30);
      setError("");
    } catch {
      setError("Không thể tải mã QR động.");
    }
  }, [orderCode, itemId]);

  useEffect(() => {
    if (canRefreshFromServer) {
      void fetchQr();
    } else if (initialPayload) {
      setPayload(initialPayload);
      setSecondsLeft(initialSecondsLeft > 0 ? initialSecondsLeft : 30);
    }
  }, [canRefreshFromServer, fetchQr, initialPayload, initialSecondsLeft]);

  useEffect(() => {
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          if (canRefreshFromServer) {
            void fetchQr();
            return 30;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [canRefreshFromServer, fetchQr]);

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
      {payload ? (
        <div
          className={className}
          style={{
            background: "#ffffff",
            padding: "8px",
            borderRadius: "8px",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <QRCodeSVG value={payload} size={size} level="M" />
        </div>
      ) : (
        <div
          style={{
            width: `${size}px`,
            height: `${size}px`,
            display: "grid",
            placeItems: "center",
            background: "#f1f5f9",
            borderRadius: "8px",
            fontSize: "12px",
            color: "#64748b",
            textAlign: "center",
            padding: "8px",
          }}
        >
          {error || "Đang tạo QR bảo mật…"}
        </div>
      )}
      {showCode && <code style={{ marginTop: "6px" }}>{ticketCode}</code>}
      <div style={{ marginTop: "6px", fontSize: "12px", fontWeight: 600, color: "#0f766e" }}>
        {secondsLeft > 0
          ? `🔄 QR động tự đổi sau ${secondsLeft}s`
          : "Mã QR đã hết hiệu lực 30s — vui lòng đăng nhập để làm mới"}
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
            width: `${(Math.max(0, secondsLeft) / 30) * 100}%`,
            height: "100%",
            background: "#0f766e",
            transition: "width 0.9s linear",
          }}
        />
      </div>
    </div>
  );
}
