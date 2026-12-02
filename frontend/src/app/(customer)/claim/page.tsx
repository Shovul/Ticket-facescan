"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Clock3, RefreshCw, ShieldCheck, Ticket, Upload, UserRound, MapPin, Calendar, Check, AlertCircle } from "lucide-react";
import { customerApi, eventSchedule, eventTime } from "../../../services/customerApi";
import { ClaimTicket } from "../../../types/customer";
import { useNotification } from "../../../components/shared/NotificationProvider";
import DynamicTicketQr from "../../../components/shared/DynamicTicketQr";

export default function ClaimPage() {
  const [claim, setClaim] = useState<ClaimTicket | null>(null);
  const [issuedTicket, setIssuedTicket] = useState<ClaimTicket | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(false);

  // Chế độ chụp ảnh / nạp Face ID
  const [activeTab, setActiveTab] = useState<"camera" | "upload">("camera");
  const [isCameraLoading, setIsCameraLoading] = useState(false);
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [consent, setConsent] = useState(true);
  const token = useRef("");
  const busy = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const notify = useNotification();

  useEffect(() => {
    // Đọc token từ URL hash (#) hoặc query parameter (?token=) phòng trường hợp ứng dụng chat làm mất hash
    const hash = window.location.hash.slice(1);
    const query = new URLSearchParams(window.location.search).get("token");
    token.current = hash || query || "";
    if (!token.current) { setError("Liên kết nhận vé không hợp lệ."); return; }
    const controller = new AbortController(); let timer: ReturnType<typeof setInterval> | undefined;
    customerApi.claim(token.current, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setClaim(result);
      const received = performance.now(); const server = Date.parse(result.serverTime);
      const check = () => setExpired(server + performance.now() - received >= Date.parse(result.expiresAt));
      check(); timer = setInterval(check, 1000);
    }).catch(issue => { if (!controller.signal.aborted) setError(issue.message); });
    return () => { controller.abort(); if (timer) clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (claim && !done && activeTab === "camera" && !capturedBlob && !selectedFile) {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [claim, done, activeTab, capturedBlob, selectedFile]);

  async function startCamera() {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Trình duyệt không hỗ trợ mở camera. Vui lòng chuyển sang tab 'Tải ảnh từ thiết bị'.");
      setIsCameraLoading(false);
      setIsCameraReady(false);
      return;
    }

    stopCamera();
    setCameraError(null);
    setIsCameraLoading(true);
    setIsCameraReady(false);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setIsCameraReady(true);
      }
    } catch (err: any) {
      console.error("Camera error:", err);
      setIsCameraReady(false);
      setCameraError("Không thể mở camera. Vui lòng cấp quyền truy cập camera hoặc chuyển sang tab 'Tải ảnh từ thiết bị'.");
    } finally {
      setIsCameraLoading(false);
    }
  }

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraLoading(false);
    setIsCameraReady(false);
  }

  function capturePhoto() {
    if (!videoRef.current || !isCameraReady) return;
    const video = videoRef.current;
    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const cw = video.clientWidth || vw;
    const ch = video.clientHeight || vh;

    // Tính đúng vùng hiển thị thực tế của video (object-fit: cover) để ảnh chụp không bị lệch zoom so với khung ngắm
    const videoAspect = vw / vh;
    const boxAspect = cw / ch;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    if (videoAspect > boxAspect) {
      sw = vh * boxAspect;
      sx = (vw - sw) / 2;
    } else if (videoAspect < boxAspect) {
      sh = vw / boxAspect;
      sy = (vh - sh) / 2;
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(sw);
    canvas.height = Math.round(sh);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Lật ngang video để chụp tự nhiên như soi gương
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    canvas.toBlob(
      (blob) => {
        if (!blob || blob.size < 5 * 1024) {
          notify("Ảnh chụp không đạt chất lượng tối thiểu. Vui lòng chụp lại.", "error");
          return;
        }
        stopCamera();
        setCapturedBlob(blob);
        setSelectedFile(null);
        if (previewUrl && previewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(previewUrl);
        }
        const url = URL.createObjectURL(blob);
        setPreviewUrl(url);
      },
      "image/jpeg",
      0.95
    );
  }

  function validateAndSelectFile(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      notify("Vui lòng chọn ảnh định dạng JPG, PNG hoặc WEBP.", "error");
      return;
    }

    if (file.size < 5 * 1024 || file.size > 6 * 1024 * 1024) {
      notify("Dung lượng ảnh phải từ 5 KB đến 6 MB.", "error");
      return;
    }

    stopCamera();
    setSelectedFile(file);
    setCapturedBlob(null);
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    validateAndSelectFile(file);
  }

  function handleDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    validateAndSelectFile(file);
  }

  function resetCapture() {
    setCapturedBlob(null);
    setSelectedFile(null);
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (activeTab === "camera") {
      void startCamera();
    }
  }

  async function complete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const photo = capturedBlob || selectedFile;
    if (!photo || !consent || busy.current || expired) {
      if (!photo) notify("Vui lòng chụp ảnh chân dung hoặc tải ảnh từ máy tính.", "error");
      return;
    }

    const values = new FormData(event.currentTarget);
    busy.current = true;
    setPending(true);
    setError("");

    try {
      const res = await customerApi.completeClaim(
        token.current,
        {
          name: String(values.get("name")).trim(),
          email: String(values.get("email")).trim(),
          phone: String(values.get("phone")).trim(),
        },
        photo
      );

      setIssuedTicket({
        ...res,
        faceImage: res.faceImage || previewUrl || undefined,
        location: res.location || claim?.location,
        startTime: res.startTime || claim?.startTime,
        endTime: res.endTime || claim?.endTime,
      });
      setDone(true);
      notify("Nhận vé và kích hoạt Face ID thành công! Thẻ vé điện tử đã được khởi tạo.");
      window.history.replaceState(null, "", window.location.pathname);
    } catch (issue) {
      // Xử lý thông báo thân thiện khi dịch vụ AI nhận diện khuôn mặt gián đoạn hoặc bận
      const msg = (issue as Error).message || "";
      const friendlyMsg = msg.includes("AI_SERVICE_UNAVAILABLE") || msg.includes("503")
        ? "Dịch vụ AI nhận diện khuôn mặt đang bận hoặc đang khởi động. Vui lòng thử lại sau giây lát."
        : msg;
      setError(friendlyMsg);
      notify(friendlyMsg, "error");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <main className="storefront-main claim-page">
      <section className="claim-card">
        <div className="claim-card-heading">
          <span className="claim-heading-icon"><Ticket size={23} /></span>
          <div>
            <h1>Nhận vé tham dự sự kiện</h1>
            <p>Hoàn tất thông tin cá nhân và chụp Face ID chính diện để kích hoạt thẻ vé.</p>
          </div>
        </div>

        {done && issuedTicket ? (
          <div>
            <div className="claim-success">
              <CheckCircle2 size={32} />
              <div>
                <h2>NHẬN VÉ & KÍCH HOẠT FACE ID THÀNH CÔNG!</h2>
                <p>Thẻ vé điện tử chính thức đã được cấp. Bạn có thể sử dụng làn nhận diện khuôn mặt Face ID khi đến sự kiện.</p>
              </div>
            </div>

            {/* Thẻ vé điện tử hoàn chỉnh (Digital Pass) */}
            <div className="claim-digital-pass-card">
              <div className="claim-pass-top">
                <strong>EventPass Official Digital Pass</strong>
                <span style={{ background: "#fef3c7", color: "#92400e", padding: "2px 8px", borderRadius: "4px", fontSize: "11px", fontWeight: "800" }}>
                  {issuedTicket.ticketTypeName}
                </span>
              </div>
              <div className="claim-pass-body">
                <h3>{issuedTicket.eventTitle}</h3>
                <div className="claim-pass-meta-row">
                  {issuedTicket.startTime && (
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <Calendar size={14} color="#9fd8c5" />
                      <span>{eventSchedule(issuedTicket.startTime, issuedTicket.endTime)}</span>
                    </div>
                  )}
                  {issuedTicket.location && (
                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <MapPin size={14} color="#9fd8c5" />
                      <span>{issuedTicket.location}</span>
                    </div>
                  )}
                </div>

                <div className="claim-pass-attendee-strip">
                  {issuedTicket.faceImage ? (
                    <img
                      src={issuedTicket.faceImage}
                      alt={issuedTicket.attendeeName || "Face ID"}
                      className="claim-pass-face-avatar"
                    />
                  ) : (
                    <div className="claim-pass-face-avatar" style={{ display: "grid", placeItems: "center" }}>
                      <UserRound size={32} color="#4ade80" />
                    </div>
                  )}
                  <div className="claim-pass-attendee-info">
                    <strong>{issuedTicket.attendeeName || "Người tham dự"}</strong>
                    <span>✓ Đã đăng ký Face ID • Làn Kiosk sẵn sàng</span>
                  </div>
                </div>

                {issuedTicket.ticketCode && (
                  <div className="claim-pass-qr-wrap">
                    <DynamicTicketQr ticketCode={issuedTicket.ticketCode} size={140} showCode />
                  </div>
                )}

                <p className="claim-pass-footer-tip">
                  Bước vào làn Kiosk nhận diện khuôn mặt khi đến sự kiện. Mã QR dùng để đối soát dự phòng tại quầy hỗ trợ.
                </p>
              </div>
            </div>

            <div style={{ marginTop: "20px", display: "flex", justifyContent: "center" }}>
              <Link href="/events" className="btn-proceed-pay">
                Khám phá thêm sự kiện
              </Link>
            </div>
          </div>
        ) : (
          <>
            {error && <div role="alert" className="claim-message error">{error}</div>}
            {!claim && !error && <div role="status" className="claim-message loading">Đang kiểm tra liên kết…</div>}

            {claim && (
              <>
                <section className="claim-event-summary">
                  <span className="claim-ticket-icon"><Ticket size={22} /></span>
                  <div>
                    <span className="claim-event-label">VÉ ĐƯỢC CHUYỂN CHO BẠN</span>
                    <h2>{claim.eventTitle}</h2>
                    <p>{claim.ticketTypeName}</p>
                  </div>
                  <span className="claim-deadline"><Clock3 size={15} />Hạn nhận vé: {eventTime(claim.expiresAt)}</span>
                </section>

                {expired ? (
                  <div role="alert" className="claim-message expired">
                    <Clock3 size={20} />
                    <div>
                      <strong>Liên kết đã hết hạn</strong>
                      <span>Vui lòng liên hệ người đặt vé để nhận liên kết mới.</span>
                    </div>
                  </div>
                ) : (
                  <form className="claim-form" onSubmit={complete}>
                    <fieldset disabled={pending}>
                      <div className="claim-form-title">
                        <UserRound size={19} />
                        <div>
                          <h2>Thông tin người tham dự</h2>
                          <p>Thông tin này sẽ hiển thị trên vé điện tử chính thức của bạn.</p>
                        </div>
                      </div>

                      <div className="attendee-input-grid">
                        <label className="field-label">
                          Họ và tên
                          <input className="att-control" name="name" required minLength={2} maxLength={100} autoComplete="name" placeholder="Nhập họ và tên đầy đủ" />
                        </label>
                        <label className="field-label">
                          Số điện thoại
                          <input className="att-control" name="phone" type="tel" required pattern="[0-9]{10}" maxLength={10} autoComplete="tel" placeholder="10 chữ số (VD: 0912345678)" />
                        </label>
                        <label className="field-label full-width">
                          Email nhận vé
                          <input className="att-control" name="email" type="email" required maxLength={255} autoComplete="email" placeholder="email@example.com" />
                        </label>
                      </div>

                      {/* Khung chụp ảnh & Trích xuất Face ID người nhận */}
                      <div className="claim-face-section">
                        <div className="claim-form-title">
                          <Camera size={19} />
                          <div>
                            <h2>Chụp ảnh chân dung Face ID</h2>
                            <p>Căn chỉnh khuôn mặt vào khung tròn để nhận diện nhanh qua làn Kiosk sự kiện.</p>
                          </div>
                        </div>

                        {/* Chuyển tab Camera / Upload file */}
                        <div className="claim-tab-controls">
                          <button
                            type="button"
                            className={`claim-tab-btn ${activeTab === "camera" ? "active" : ""}`}
                            onClick={() => {
                              setActiveTab("camera");
                              resetCapture();
                            }}
                            disabled={pending}
                          >
                            <Camera size={15} /> Chụp trực tiếp bằng camera
                          </button>
                          <button
                            type="button"
                            className={`claim-tab-btn ${activeTab === "upload" ? "active" : ""}`}
                            onClick={() => {
                              setActiveTab("upload");
                              stopCamera();
                            }}
                            disabled={pending}
                          >
                            <Upload size={15} /> Tải ảnh từ thiết bị
                          </button>
                        </div>

                        {/* Vùng camera / xem trước */}
                        {!capturedBlob && !selectedFile ? (
                          activeTab === "camera" ? (
                            <div className="claim-camera-card">
                              <div className="claim-camera-topbar">
                                <span className="claim-camera-status">
                                  <span
                                    className="claim-camera-dot"
                                    style={{ background: isCameraReady ? "#22c55e" : cameraError ? "#ef4444" : "#38bdf8" }}
                                  />
                                  {isCameraReady
                                    ? "Webcam đang hoạt động"
                                    : cameraError
                                    ? "Không thể kết nối webcam"
                                    : "Đang kết nối webcam..."}
                                </span>
                              </div>

                              <div className="claim-camera-viewport">
                                <video
                                  ref={videoRef}
                                  playsInline
                                  muted
                                  autoPlay
                                  className="claim-camera-video"
                                  style={{ opacity: isCameraReady ? 1 : 0 }}
                                />

                                {isCameraReady && (
                                  <>
                                    {/* Khung định vị khuôn mặt oval giống trang Profile */}
                                    <div className="claim-oval-guide" />
                                    <span className="claim-camera-tip">
                                      Căn chỉnh khuôn mặt vào giữa khung
                                    </span>
                                  </>
                                )}

                                {!isCameraReady && (
                                  <div className="claim-camera-overlay">
                                    {cameraError ? (
                                      <>
                                        <AlertCircle size={32} color="#fb923c" />
                                        <p>{cameraError}</p>
                                        <div className="claim-camera-error-actions">
                                          <button
                                            type="button"
                                            className="btn-claim-retry"
                                            onClick={() => void startCamera()}
                                          >
                                            <RefreshCw size={14} /> Thử lại camera
                                          </button>
                                          <button
                                            type="button"
                                            className="btn-claim-switch-upload"
                                            onClick={() => {
                                              stopCamera();
                                              setActiveTab("upload");
                                            }}
                                          >
                                            <Upload size={14} /> Tải ảnh lên
                                          </button>
                                        </div>
                                      </>
                                    ) : (
                                      <>
                                        <Camera size={30} color="#38bdf8" />
                                        <p>{isCameraLoading ? "Đang kết nối camera..." : "Đang chuẩn bị luồng video..."}</p>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>

                              {isCameraReady && (
                                <div className="claim-camera-actions">
                                  <button
                                    type="button"
                                    className="btn-claim-capture"
                                    onClick={capturePhoto}
                                  >
                                    <Camera size={17} /> Chụp ảnh ngay
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div
                              className={`claim-upload-dropzone ${isDragging ? "dragging" : ""}`}
                              onClick={() => fileInputRef.current?.click()}
                              onDragOver={(e) => {
                                e.preventDefault();
                                setIsDragging(true);
                              }}
                              onDragLeave={() => setIsDragging(false)}
                              onDrop={handleDrop}
                            >
                              <span className="claim-upload-badge">
                                <Upload size={26} />
                              </span>
                              <p><strong>Kéo thả ảnh chân dung vào đây</strong> hoặc bấm để chọn tệp</p>
                              <span>Ảnh chụp chính diện, rõ mặt, không đeo kính râm • JPG, PNG, WEBP (tối đa 6 MB)</span>
                              <button
                                type="button"
                                className="btn-claim-select-file"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  fileInputRef.current?.click();
                                }}
                              >
                                <Upload size={14} /> Chọn ảnh từ thiết bị
                              </button>
                              <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                style={{ display: "none" }}
                                onChange={handleFileChange}
                              />
                            </div>
                          )
                        ) : (
                          <div className="claim-preview-container">
                            <div className="claim-preview-viewport">
                              <img
                                src={previewUrl || ""}
                                alt="Ảnh chân dung đã chụp"
                                className="claim-preview-img"
                                style={{ objectFit: capturedBlob ? "cover" : "contain" }}
                              />
                              {capturedBlob && <div className="claim-oval-guide captured" />}
                            </div>
                            <div className="claim-preview-status">
                              <CheckCircle2 size={16} />
                              {selectedFile ? `Đã chọn: ${selectedFile.name}` : "Ảnh chân dung hợp lệ • Đã căn chỉnh"}
                            </div>
                            <button
                              type="button"
                              className="btn-claim-retake"
                              onClick={resetCapture}
                              disabled={pending}
                            >
                              <RefreshCw size={14} /> Chụp / Chọn ảnh khác
                            </button>
                          </div>
                        )}
                      </div>

                      <label className="face-consent" style={{ marginTop: "4px" }}>
                        <input
                          type="checkbox"
                          required
                          checked={consent}
                          onChange={(event) => setConsent(event.target.checked)}
                        />
                        <span>
                          Tôi đồng ý sử dụng ảnh chân dung để đối soát nhận diện sinh trắc học Face ID khi vào cổng sự kiện. Ảnh gốc được tự động lưu trữ trên Cloud và xóa sau 30 ngày.
                        </span>
                      </label>

                      <button
                        className="btn-confirm-booking-all"
                        disabled={pending || (!capturedBlob && !selectedFile) || !consent}
                        style={{ marginTop: "8px" }}
                      >
                        <ShieldCheck size={18} />
                        {pending ? "Đang trích xuất Face ID & Kích hoạt vé…" : "Xác nhận & Nhận thẻ vé điện tử"}
                      </button>
                    </fieldset>
                  </form>
                )}
              </>
            )}
          </>
        )}
      </section>
    </main>
  );
}
