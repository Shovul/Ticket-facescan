import type { MutableRefObject } from "react";

/**
 * Dừng stream webcam hiện tại và tăng requestId để hủy các yêu cầu mở camera đang chờ.
 */
export function stopCameraStreamRef(
  streamRef: MutableRefObject<MediaStream | null>,
  requestIdRef: MutableRefObject<number>,
  videoRef?: MutableRefObject<HTMLVideoElement | null>
) {
  requestIdRef.current += 1;
  if (streamRef.current) {
    streamRef.current.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }
  if (videoRef?.current) {
    videoRef.current.srcObject = null;
  }
}

/**
 * Mở webcam an toàn trước React StrictMode / unmount nhanh, bỏ qua AbortError khi video bị gỡ.
 */
export async function startCameraStreamRef(
  streamRef: MutableRefObject<MediaStream | null>,
  videoRef: MutableRefObject<HTMLVideoElement | null>,
  requestIdRef: MutableRefObject<number>,
  constraints: MediaStreamConstraints = {
    video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
    audio: false,
  }
): Promise<boolean> {
  if (streamRef.current) {
    streamRef.current.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  const requestId = ++requestIdRef.current;
  const stream = await navigator.mediaDevices.getUserMedia(constraints);

  if (requestId !== requestIdRef.current || !videoRef.current) {
    stream.getTracks().forEach((track) => track.stop());
    return false;
  }

  streamRef.current = stream;
  const video = videoRef.current;
  video.srcObject = stream;

  try {
    await video.play();
    return requestId === requestIdRef.current;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return false;
    }
    throw err;
  }
}
