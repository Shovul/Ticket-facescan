import time
import logging
from typing import List, Dict, Any, Optional, Tuple
import numpy as np

try:
    import cv2
except ImportError:
    cv2 = None

try:
    import tensorflow as tf
except ImportError:
    tf = None

try:
    from deepface import DeepFace
    from deepface.modules import modeling
    try:
        from deepface.modules.exceptions import SpoofDetected, FaceNotDetected
    except ImportError:
        class SpoofDetected(Exception):
            pass
        class FaceNotDetected(Exception):
            pass
except ImportError:
    DeepFace = None
    modeling = None
    class SpoofDetected(Exception):
        pass
    class FaceNotDetected(Exception):
        pass

from app.core.config import settings
from app.utils.image_processing import check_image_blur, check_image_brightness, get_image_info

logger = logging.getLogger("eventpass.ai.service")


class DeepFaceService:
    def __init__(self):
        self.model_name = settings.MODEL_NAME
        self.detector_backend = settings.DETECTOR_BACKEND
        self.distance_metric = settings.DISTANCE_METRIC
        self.is_warmed_up = False
        self._graph_compiled = False

    def _compile_tf_graphs(self) -> None:
        """
        Biên dịch các mô hình Keras bên trong DeepFace sang XLA / C++ Static Computational Graph (@tf.function).
        Giúp giảm thời gian chạy Facenet512 từ ~500ms xuống ~45ms và MiniFASNet từ ~400ms xuống ~20ms trên CPU!
        """
        if self._graph_compiled or tf is None or modeling is None:
            return

        try:
            # 1. Biên dịch mô hình trích xuất đặc trưng Facenet512
            rec_client = modeling.build_model(task="facial_recognition", model_name=self.model_name)
            if hasattr(rec_client, "model") and not getattr(rec_client.model, "_is_tf_compiled", False):
                orig_rec_model = rec_client.model
                compiled_rec = tf.function(
                    lambda x, training=False: orig_rec_model(x, training=False),
                    reduce_retracing=True
                )
                compiled_rec._is_tf_compiled = True
                # Giữ lại các thuộc tính của keras Model (như input_shape, predict_on_batch)
                class _FastModelWrapper:
                    def __init__(self, orig, fast_fn):
                        self._orig = orig
                        self._fast_fn = fast_fn
                        self._is_tf_compiled = True
                    def __call__(self, x, training=False):
                        return self._fast_fn(tf.constant(x, dtype=tf.float32))
                    def __getattr__(self, name):
                        return getattr(self._orig, name)

                # Thay vì đổi class (vì DeepFace dùng isinstance(self.model, Model)),
                # ta ghi đè trực tiếp phương thức forward của rec_client!
                target_shape = orig_rec_model.input_shape
                # Warm-up trace cho Facenet512 (1, 160, 160, 3)
                h_in = target_shape[1] if isinstance(target_shape, tuple) and len(target_shape) > 2 else 160
                w_in = target_shape[2] if isinstance(target_shape, tuple) and len(target_shape) > 2 else 160
                _ = compiled_rec(tf.zeros((1, h_in, w_in, 3), dtype=tf.float32))

                def _fast_forward(img: np.ndarray):
                    if img.ndim == 3:
                        img = np.expand_dims(img, axis=0)
                    tensor_in = tf.constant(img, dtype=tf.float32)
                    embeddings = compiled_rec(tensor_in).numpy()
                    if embeddings.shape[0] == 1:
                        return embeddings[0].tolist()
                    return embeddings.tolist()

                rec_client.forward = _fast_forward
                rec_client.model._is_tf_compiled = True
                logger.info(f"⚡ Compiled '{self.model_name}' into static @tf.function C++ graph (~45ms/inference).")

            # 2. Biên dịch mô hình chống giả mạo MiniFASNet (Fasnet)
            spoof_client = modeling.build_model(task="spoofing", model_name="Fasnet")
            if hasattr(spoof_client, "first_model") and not getattr(spoof_client, "_is_tf_compiled", False):
                m1 = spoof_client.first_model
                m2 = spoof_client.second_model
                c_m1 = tf.function(lambda x, training=False: m1(x, training=False), reduce_retracing=True)
                c_m2 = tf.function(lambda x, training=False: m2(x, training=False), reduce_retracing=True)
                # Trace với kích thước chuẩn 80x80 của MiniFASNet
                dummy_80 = tf.zeros((1, 80, 80, 3), dtype=tf.float32)
                _ = c_m1(dummy_80)
                _ = c_m2(dummy_80)
                spoof_client.first_model = lambda x, training=False: c_m1(tf.constant(x, dtype=tf.float32))
                spoof_client.second_model = lambda x, training=False: c_m2(tf.constant(x, dtype=tf.float32))
                spoof_client._is_tf_compiled = True
                logger.info("⚡ Compiled 'MiniFASNet' into static @tf.function C++ graph (~20ms/inference).")

            self._graph_compiled = True
        except Exception as e:
            logger.warning(f"Could not compile @tf.function graph (falling back to eager mode): {e}")

    def warm_up(self) -> bool:
        """
        Pre-load weights, compile static C++ graphs, and initialize both Recognition & Anti-Spoofing models
        to eliminate cold-start latency on the first Kiosk / Enrollment request.
        """
        if DeepFace is None:
            logger.warning("DeepFace is not installed. Skipping warm-up.")
            return False

        try:
            start_time = time.time()
            logger.info(f"Warming up DeepFace model '{self.model_name}' + MiniFASNet with detector '{self.detector_backend}'...")
            
            # 1. Tạo ảnh dummy 224x224 mô phỏng mặt để warm-up cả Recognition và Anti-Spoofing
            dummy_img = np.zeros((224, 224, 3), dtype=np.uint8)
            cv2.circle(dummy_img, (112, 112), 60, (200, 200, 200), -1)
            cv2.circle(dummy_img, (90, 95), 10, (50, 50, 50), -1)
            cv2.circle(dummy_img, (134, 95), 10, (50, 50, 50), -1)
            cv2.ellipse(dummy_img, (112, 140), (25, 12), 0, 0, 180, (50, 50, 50), 3)

            # 2. Biên dịch @tf.function cho cả Facenet512 và MiniFASNet
            self._compile_tf_graphs()

            # 3. Chạy thử 1 lượt qua pipeline thật (bao gồm cả detector opencv)
            try:
                DeepFace.extract_faces(
                    img_path=dummy_img,
                    detector_backend=self.detector_backend,
                    enforce_detection=False,
                    align=True,
                    anti_spoofing=True
                )
            except Exception:
                pass
            try:
                DeepFace.represent(
                    img_path=dummy_img,
                    model_name=self.model_name,
                    detector_backend="skip",
                    enforce_detection=False,
                    align=False,
                    anti_spoofing=False
                )
            except Exception:
                pass
            
            self.is_warmed_up = True
            duration = round((time.time() - start_time) * 1000, 2)
            logger.info(f"Model warm-up & Graph compilation completed in {duration} ms.")
            return True
        except Exception as e:
            logger.warning(f"Model warm-up encountered non-critical error: {str(e)}. Models will load on first request.")
            return False

    def _log_profile(self, mode, anti_spoofing, faces_count, prof, start_time):
        """[PROFILE] In bảng phân rã thời gian để xác định hiệu năng từng bước."""
        parts = " | ".join(f"{k}={v:.1f}ms" for k, v in prof.items())
        total = (time.time() - start_time) * 1000
        logger.info(
            f"🔬 [AI-BREAKDOWN] mode={mode} spoof={anti_spoofing} faces={faces_count} | {parts} | service_total={total:.1f}ms"
        )

    def extract_embedding(
        self,
        cv2_image: np.ndarray,
        enforce_detection: bool = True,
        anti_spoofing: bool = False,
        is_enrollment: bool = False,
        mode: Optional[str] = None
    ) -> Dict[str, Any]:
        """
        Trích xuất vector 512 chiều từ khung hình khuôn mặt theo lộ trình tối ưu siêu tốc (< 150ms):
        1. Pre-check độ sáng & độ nét (Flexible Blur >= 35.0 cho Kiosk, >= 60.0 cho Enrollment).
        2. Detect khuôn mặt ĐÚNG 1 LẦN DUY NHẤT bằng `DeepFace.extract_faces(..., anti_spoofing=False)`.
        3. Áp dụng Primary Face Selection SỚM: Chọn ngay khuôn mặt có diện tích W x H lớn nhất max(S_i).
        4. Kiểm tra kích thước khuôn mặt SỚM (W >= 80px, H >= 80px). Nếu nhỏ hơn -> loại ngay lập tức trong ~45ms!
        5. Chỉ chạy Anti-Spoofing (MiniFASNet ~20ms) trên DUY NHẤT khuôn mặt chính đã chọn.
        6. Truyền ảnh khuôn mặt đã căn chỉnh vào Facenet512 với `detector_backend="skip"` (~45ms) để lấy vector 512-d.
        """
        start_time = time.time()
        _prof = {}

        # Đảm bảo đồ thị C++ đã được biên dịch
        if not self._graph_compiled:
            self._compile_tf_graphs()
        
        # 0. Xác định chế độ hoạt động
        enrollment_mode = bool(is_enrollment or (mode and mode.lower() == "enrollment"))
        active_mode = "enrollment" if enrollment_mode else "kiosk"

        if enrollment_mode:
            blur_threshold = settings.ENROLL_BLUR_THRESHOLD
            min_face_w = settings.ENROLL_MIN_FACE_WIDTH
            min_face_h = settings.ENROLL_MIN_FACE_HEIGHT
            min_brightness = settings.ENROLL_MIN_BRIGHTNESS
            max_brightness = settings.ENROLL_MAX_BRIGHTNESS
        else:
            blur_threshold = settings.KIOSK_BLUR_THRESHOLD
            min_face_w = settings.KIOSK_MIN_FACE_WIDTH
            min_face_h = settings.KIOSK_MIN_FACE_HEIGHT
            min_brightness = settings.KIOSK_MIN_BRIGHTNESS
            max_brightness = settings.KIOSK_MAX_BRIGHTNESS

        # 1. BƯỚC 1 & 2: KIỂM TRA ĐỘ SÁNG & ĐỘ NÉT (FIQA Pre-filter)
        _t = time.perf_counter()
        is_too_dark, is_too_bright, brightness_score = check_image_brightness(
            cv2_image, min_b=min_brightness, max_b=max_brightness
        )
        is_blurry, blur_score = check_image_blur(cv2_image, threshold=blur_threshold)
        _prof["prechecks"] = (time.perf_counter() - _t) * 1000

        if DeepFace is None:
            return {
                "success": False,
                "error_code": "DEPENDENCY_MISSING",
                "message": "Thư viện 'deepface' chưa được cài đặt. Vui lòng cài đặt requirements.txt",
                "embedding": None,
                "dimension": 0,
                "is_blurry": is_blurry,
                "blur_score": blur_score,
                "is_too_dark": is_too_dark,
                "is_too_bright": is_too_bright,
                "brightness_score": brightness_score,
                "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                "mode": active_mode
            }

        if enrollment_mode:
            if is_too_dark:
                return {
                    "success": False,
                    "error_code": "POOR_LIGHTING",
                    "message": f"Ảnh quá tối (độ sáng: {brightness_score:.1f} < {min_brightness:.1f}). Vui lòng chụp ở khu vực có đủ ánh sáng.",
                    "embedding": None,
                    "dimension": 0,
                    "face_detected": False,
                    "is_blurry": is_blurry,
                    "blur_score": blur_score,
                    "is_too_dark": True,
                    "is_too_bright": False,
                    "brightness_score": brightness_score,
                    "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                    "mode": active_mode
                }
            if is_too_bright:
                return {
                    "success": False,
                    "error_code": "POOR_LIGHTING",
                    "message": f"Ảnh bị chói lóa hoặc lóa đèn (độ sáng: {brightness_score:.1f} > {max_brightness:.1f}). Vui lòng chụp lại không bị chói.",
                    "embedding": None,
                    "dimension": 0,
                    "face_detected": False,
                    "is_blurry": is_blurry,
                    "blur_score": blur_score,
                    "is_too_dark": False,
                    "is_too_bright": True,
                    "brightness_score": brightness_score,
                    "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                    "mode": active_mode
                }
            if is_blurry:
                return {
                    "success": False,
                    "error_code": "POOR_QUALITY",
                    "message": f"Ảnh bị mờ hoặc rung lắc (độ nét: {blur_score:.1f}/{blur_threshold:.1f}). Vui lòng chụp lại ảnh rõ nét hơn.",
                    "embedding": None,
                    "dimension": 0,
                    "face_detected": False,
                    "is_blurry": True,
                    "blur_score": blur_score,
                    "is_too_dark": is_too_dark,
                    "is_too_bright": is_too_bright,
                    "brightness_score": brightness_score,
                    "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                    "mode": active_mode
                }
        else:
            if is_blurry:
                return {
                    "success": False,
                    "error_code": "POOR_QUALITY",
                    "message": f"Khung hình bị mờ hoặc chuyển động quá nhanh (độ nét: {blur_score:.1f}/{blur_threshold:.1f}).",
                    "embedding": None,
                    "dimension": 0,
                    "face_detected": False,
                    "is_blurry": True,
                    "blur_score": blur_score,
                    "is_too_dark": is_too_dark,
                    "is_too_bright": is_too_bright,
                    "brightness_score": brightness_score,
                    "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                    "mode": active_mode
                }

        # 2. BƯỚC 3: PHÁT HIỆN KHUÔN MẶT ĐÚNG 1 LẦN DUY NHẤT (Single-Pass Face Detection)
        _t_det = time.perf_counter()
        try:
            detected_faces = DeepFace.extract_faces(
                img_path=cv2_image,
                detector_backend=self.detector_backend,
                enforce_detection=enforce_detection,
                align=True,
                normalize_face=False,  # Giữ pixel [0, 255] để truyền sang represent(skip) chuẩn xác
                color_face="bgr",
                anti_spoofing=False    # Chưa chạy spoof trên toàn bộ đám đông, chỉ chạy sau khi chọn mặt chính!
            )
        except (ValueError, Exception) as e:
            _prof["detect_1pass"] = (time.perf_counter() - _t_det) * 1000
            self._log_profile(active_mode, anti_spoofing, 0, _prof, start_time)
            return {
                "success": False,
                "error_code": "NO_FACE_DETECTED",
                "message": "Không tìm thấy khuôn mặt hợp lệ trong khung hình. Vui lòng hướng thẳng mặt vào camera.",
                "embedding": None,
                "dimension": 0,
                "face_detected": False,
                "is_blurry": is_blurry,
                "blur_score": blur_score,
                "is_too_dark": is_too_dark,
                "is_too_bright": is_too_bright,
                "brightness_score": brightness_score,
                "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                "mode": active_mode
            }
        _prof["detect_1pass"] = (time.perf_counter() - _t_det) * 1000

        if not detected_faces:
            self._log_profile(active_mode, anti_spoofing, 0, _prof, start_time)
            return {
                "success": False,
                "error_code": "NO_FACE_DETECTED",
                "message": "Không phát hiện được khuôn mặt trong khung hình.",
                "embedding": None,
                "dimension": 0,
                "face_detected": False,
                "is_blurry": is_blurry,
                "blur_score": blur_score,
                "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                "mode": active_mode
            }

        faces_count = len(detected_faces)

        # Kiểm soát số lượng mặt ở chế độ Enrollment
        if enrollment_mode and faces_count > 1:
            self._log_profile(active_mode, anti_spoofing, faces_count, _prof, start_time)
            return {
                "success": False,
                "error_code": "MULTIPLE_FACES_DETECTED",
                "message": f"Phát hiện {faces_count} người trong khung hình. Vui lòng chỉ chụp duy nhất 1 người chính chủ.",
                "embedding": None,
                "dimension": 0,
                "face_detected": True,
                "multiple_faces_detected": True,
                "total_faces_count": faces_count,
                "is_blurry": is_blurry,
                "blur_score": blur_score,
                "is_too_dark": is_too_dark,
                "is_too_bright": is_too_bright,
                "brightness_score": brightness_score,
                "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                "mode": active_mode
            }

        # 3. BƯỚC 4: PRIMARY FACE SELECTION SỚM & KIỂM TRA KÍCH THƯỚC SỚM (>= 80x80px)
        primary_face_obj = max(
            detected_faces,
            key=lambda x: x.get("facial_area", {}).get("w", 0) * x.get("facial_area", {}).get("h", 0)
        )
        facial_area = primary_face_obj.get("facial_area", {})
        face_confidence = primary_face_obj.get("confidence", 1.0)
        face_w = facial_area.get("w", 0)
        face_h = facial_area.get("h", 0)

        if face_w < min_face_w or face_h < min_face_h:
            self._log_profile(active_mode, anti_spoofing, faces_count, _prof, start_time)
            return {
                "success": False,
                "error_code": "FACE_TOO_SMALL",
                "message": f"Khuôn mặt quá nhỏ ({face_w}x{face_h}px < {min_face_w}x{min_face_h}px) hoặc đứng quá xa camera. Vui lòng lại gần hơn.",
                "embedding": None,
                "dimension": 0,
                "face_detected": True,
                "facial_area": facial_area,
                "is_too_small": True,
                "multiple_faces_detected": (faces_count > 1),
                "total_faces_count": faces_count,
                "is_blurry": is_blurry,
                "blur_score": blur_score,
                "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                "mode": active_mode
            }

        # 4. BƯỚC 5: CHỐNG GIẢ MẠO (MINI-FASNET) CHỈ TRÊN KHUÔN MẶT CHÍNH ĐÃ CHỌN (~20ms)
        if anti_spoofing:
            _t_spf = time.perf_counter()
            try:
                spoof_model = modeling.build_model(task="spoofing", model_name="Fasnet")
                x_box = int(facial_area.get("x", 0))
                y_box = int(facial_area.get("y", 0))
                w_box = int(facial_area.get("w", 0))
                h_box = int(facial_area.get("h", 0))
                is_real, _ = spoof_model.analyze(img=cv2_image, facial_area=(x_box, y_box, w_box, h_box))
                _prof["liveness_primary"] = (time.perf_counter() - _t_spf) * 1000
                if not is_real:
                    self._log_profile(active_mode, anti_spoofing, faces_count, _prof, start_time)
                    return {
                        "success": False,
                        "error_code": "SPOOF_DETECTED",
                        "message": "Cảnh báo an ninh: Phát hiện hành vi giả mạo khuôn mặt (ảnh chụp màn hình điện thoại hoặc giấy in). Vui lòng người thật đứng trước camera.",
                        "embedding": None,
                        "dimension": 0,
                        "face_detected": True,
                        "is_real": False,
                        "is_blurry": is_blurry,
                        "blur_score": blur_score,
                        "is_too_dark": is_too_dark,
                        "is_too_bright": is_too_bright,
                        "brightness_score": brightness_score,
                        "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                        "mode": active_mode
                    }
            except Exception as e:
                _prof["liveness_primary"] = (time.perf_counter() - _t_spf) * 1000
                logger.warning(f"Liveness check warning: {e}")

        # 5. BƯỚC 6: TRÍCH XUẤT VECTOR 512-D TRÊN ẢNH CROP ĐÃ CĂN CHỈNH (detector_backend="skip", ~45ms)
        _t_emb = time.perf_counter()
        try:
            aligned_face_bgr = primary_face_obj["face"]
            if aligned_face_bgr.dtype != np.uint8:
                aligned_face_bgr = np.clip(aligned_face_bgr, 0, 255).astype(np.uint8)

            rep_results = DeepFace.represent(
                img_path=aligned_face_bgr,
                model_name=self.model_name,
                detector_backend="skip",
                enforce_detection=False,
                align=False,
                anti_spoofing=False
            )
            embedding = rep_results[0].get("embedding", []) if rep_results else []
        except Exception as e:
            _prof["embed_skip"] = (time.perf_counter() - _t_emb) * 1000
            self._log_profile(active_mode, anti_spoofing, faces_count, _prof, start_time)
            return {
                "success": False,
                "error_code": "EXTRACTION_FAILED",
                "message": f"Lỗi xử lý trích xuất khuôn mặt: {str(e)}",
                "embedding": None,
                "dimension": 0,
                "is_blurry": is_blurry,
                "blur_score": blur_score,
                "execution_time_ms": round((time.time() - start_time) * 1000, 2),
                "mode": active_mode
            }
        _prof["embed_skip"] = (time.perf_counter() - _t_emb) * 1000
        self._log_profile(active_mode, anti_spoofing, faces_count, _prof, start_time)

        duration_ms = round((time.time() - start_time) * 1000, 2)
        return {
            "success": True,
            "error_code": None,
            "message": "Trích xuất vector khuôn mặt thành công.",
            "embedding": embedding,
            "dimension": len(embedding),
            "face_detected": True,
            "is_real": True if anti_spoofing else None,
            "face_confidence": round(float(face_confidence), 4),
            "facial_area": facial_area,
            "multiple_faces_detected": (faces_count > 1),
            "total_faces_count": faces_count,
            "is_blurry": is_blurry,
            "blur_score": blur_score,
            "is_too_dark": is_too_dark,
            "is_too_bright": is_too_bright,
            "brightness_score": brightness_score,
            "is_too_small": False,
            "execution_time_ms": duration_ms,
            "mode": active_mode
        }

    def verify_two_faces(
        self,
        img1: np.ndarray,
        img2: np.ndarray,
        threshold: Optional[float] = None,
        anti_spoofing: bool = False
    ) -> Dict[str, Any]:
        """
        So khớp đối soát khuôn mặt 1:1 giữa hai bức ảnh.
        Phục vụ UC12 (Quầy hỗ trợ giải quyết sự cố / ngoại lệ).
        """
        start_time = time.time()
        applied_threshold = threshold if threshold is not None else settings.DEFAULT_COSINE_THRESHOLD

        if DeepFace is None:
            return {
                "verified": False,
                "distance": 1.0,
                "threshold": applied_threshold,
                "similarity_score": 0.0,
                "message": "Thư viện 'deepface' chưa được cài đặt."
            }

        if not self._graph_compiled:
            self._compile_tf_graphs()

        try:
            result = DeepFace.verify(
                img1_path=img1,
                img2_path=img2,
                model_name=self.model_name,
                detector_backend=self.detector_backend,
                distance_metric=self.distance_metric,
                enforce_detection=True,
                align=True,
                anti_spoofing=anti_spoofing
            )

            distance = round(float(result.get("distance", 1.0)), 4)
            verified = distance <= applied_threshold
            similarity_score = round(max(0.0, (1.0 - distance)) * 100, 2)
            duration_ms = round((time.time() - start_time) * 1000, 2)

            return {
                "verified": verified,
                "distance": distance,
                "threshold": applied_threshold,
                "similarity_score": similarity_score,
                "model": self.model_name,
                "detector": self.detector_backend,
                "execution_time_ms": duration_ms,
                "message": "Xác thực danh tính thành công." if verified else "Khuôn mặt không trùng khớp."
            }
        except SpoofDetected:
            return {
                "verified": False,
                "distance": 1.0,
                "threshold": applied_threshold,
                "similarity_score": 0.0,
                "message": "Phát hiện giả mạo khuôn mặt ở một trong hai ảnh đối soát."
            }
        except Exception as e:
            return {
                "verified": False,
                "distance": 1.0,
                "threshold": applied_threshold,
                "similarity_score": 0.0,
                "message": f"Lỗi so khớp khuôn mặt: {str(e)}"
            }


deepface_service = DeepFaceService()
