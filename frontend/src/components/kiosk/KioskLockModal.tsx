import React, { useState } from "react";

interface KioskLockModalProps {
  onUnlock: (code: string) => Promise<boolean | string>;
}

export const KioskLockModal: React.FC<KioskLockModalProps> = ({ onUnlock }) => {
  const [lockCode, setLockCode] = useState("stk_live_2b1");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lockCode.trim()) return;
    setIsLoading(true);
    setErrorMessage(null);
    const result = await onUnlock(lockCode.trim());
    setIsLoading(false);
    if (result !== true) {
      setErrorMessage(
        typeof result === "string" && result.trim()
          ? result
          : "Mã bảo mật không chính xác hoặc trạm chưa được cấp phép trong cơ sở dữ liệu!"
      );
      setTimeout(() => setErrorMessage(null), 4000);
    }
  };

  return (
    <div className="kiosk-lock-screen">
      <div className="auth-card-simple">
        <div className="auth-icon-badge">
          <svg className="icon" style={{ width: "24px", height: "24px" }} viewBox="0 0 24 24">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>
        <h2 className="auth-title">Khởi Động Làn Soát Vé Kiosk</h2>
        <p className="auth-desc">
          Nhập mã khóa bảo mật <strong>X-Kiosk-Secret-Key</strong> (BR-005) do Ban Tổ Chức cấp để kích hoạt trạm.
        </p>

        <form onSubmit={handleSubmit} className="auth-form-wrap">
          <input
            type="password"
            value={lockCode}
            onChange={(e) => setLockCode(e.target.value)}
            placeholder="Nhập X-Kiosk-Secret-Key..."
            autoFocus
            className={`auth-input-field ${errorMessage ? "error" : ""}`}
          />
          {errorMessage && (
            <p style={{ color: "#EF4444", fontSize: "12px", marginTop: "4px", marginBottom: "4px" }}>
              {errorMessage}
            </p>
          )}
          <button type="submit" disabled={isLoading} className="btn-auth-action">
            <span>{isLoading ? "Đang Xác Thực Khóa..." : "Kích Hoạt Làn Kiểm Soát"}</span>
            <svg className="icon" viewBox="0 0 24 24">
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </form>

        <div style={{ fontSize: "11.5px", color: "var(--text-muted)", marginTop: "14px", lineHeight: "1.6" }}>
          <div>Khóa bảo mật Kiosk thực tế trong CSDL:</div>
          <div style={{ marginTop: "6px", display: "flex", flexWrap: "wrap", gap: "6px", justifyContent: "center" }}>
            <span
              style={{ cursor: "pointer", background: "#011522", padding: "3px 8px", borderRadius: "4px", color: "var(--color-mint)", border: "1px solid var(--border-color)" }}
              onClick={() => setLockCode("SGU-KIOSK-LOCAL-2026")}
              title="Bấm để điền mã Kiosk sự kiện 1"
            >
              SGU-KIOSK-LOCAL-2026 (Sự kiện 1)
            </span>
            <span
              style={{ cursor: "pointer", background: "#011522", padding: "3px 8px", borderRadius: "4px", color: "var(--color-mint)", border: "1px solid var(--border-color)" }}
              onClick={() => setLockCode("stk_live_716")}
              title="Bấm để điền mã Kiosk sự kiện 2"
            >
              stk_live_716 (Sự kiện 2 - TechDay)
            </span>
            <span
              style={{ cursor: "pointer", background: "#011522", padding: "3px 8px", borderRadius: "4px", color: "var(--color-mint)", border: "1px solid var(--border-color)" }}
              onClick={() => setLockCode("stk_live_2b1")}
              title="Bấm để điền mã Kiosk sự kiện 7"
            >
              stk_live_2b1 (Sự kiện 7 - E-Sports)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
