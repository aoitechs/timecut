"""YOLO 人物检测器 - OpenCV DNN 运行 YOLO11n ONNX 模型，判断运动片段里是否有人

官方导出的 YOLOv8/YOLO11 ONNX 模型输入固定 640x640，输出形状 (1, 4+80, N)，
其中类别 0 = person。检测结果用于精华片段的人物过滤 + 长片段内
"人物最密集"的 20 秒窗口选取。

模型加载失败 / OpenCV 不可用时不中断流程（available=False，所有片段放行）。
"""

import logging
import os
import subprocess
import tempfile
from pathlib import Path

try:
    import cv2
    import numpy as np
    _CV_READY = True
except ImportError:
    _CV_READY = False

from config import settings
from highlighter.ai_selector import extract_frame
from highlighter.job import job, JobCancelled

logger = logging.getLogger("timecut.person_detector")

COCO_PERSON_CLASS = 0
MODEL_INPUT_SIZE = 640  # 官方导出模型的固定输入尺寸


class PersonDetector:
    """加载一次模型；available=False 时不做任何过滤"""

    def __init__(self):
        self.conf = float(getattr(settings, "yolo_confidence", 0.4))
        self.available = False
        self._net = None
        if not _CV_READY:
            logger.warning("OpenCV 未安装，YOLO 人物过滤禁用")
            return
        model_path = Path(getattr(settings, "yolo_model_path", "") or "")
        if not model_path.exists():
            logger.warning(f"YOLO 模型不存在: {model_path}，人物过滤禁用")
            return
        try:
            self._net = cv2.dnn.readNetFromONNX(str(model_path))
            self._net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
            # CPU 是 OPENCV 后端默认目标；不显式 setPreferableTarget，
            # 兼容 OpenCV 5.0 新图引擎（该接口在新引擎下不受支持）
            self.available = True
            logger.info(f"YOLO 人物检测已启用: {model_path}")
        except Exception as e:
            logger.error(f"YOLO 模型加载失败: {e}，人物过滤禁用")

    def person_timestamps(self, video_path: Path, start: float, end: float,
                          frames: int) -> list[float]:
        """在 [start, end] 区间内均匀采样 frames 帧，返回检测到人的时间戳（绝对秒）

        批量抽帧：一次 ffmpeg 顺序解码抽全部采样帧，替代每帧一个进程 +
        每次从关键帧重解 GOP。抽到的帧与采样时间戳按顺序对应
        （内容时刻与标注时刻偏差 < 半个采样间隔，对人物窗定位无影响）。
        批量失败时回退逐帧抽取。
        """
        if not self.available or frames <= 0 or end <= start:
            return []
        timestamps = [start + (end - start) * (i + 0.5) / frames
                      for i in range(frames)]
        jpegs = extract_frames_batch(video_path, start, end, frames)
        if jpegs is None:
            jpegs = [extract_frame(video_path, ts) for ts in timestamps]
        hits = []
        for ts, jpeg in zip(timestamps, jpegs):
            job.check_cancelled()
            if jpeg and self._frame_has_person(jpeg):
                hits.append(ts)
        return hits


    def _frame_has_person(self, jpeg: bytes) -> bool:
        """判断一帧 JPEG 是否检测到人（存在任一 > 置信度阈值的 person 框）"""
        arr = np.frombuffer(jpeg, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if frame is None:
            return False
        letterboxed = self._letterbox(frame)
        blob = cv2.dnn.blobFromImage(
            letterboxed, 1 / 255.0,
            (MODEL_INPUT_SIZE, MODEL_INPUT_SIZE), (0, 0, 0), swapRB=True,
        )
        self._net.setInput(blob)
        pred = self._net.forward()        # (1, 4+80, N)
        pred = pred[0].transpose(1, 0)    # (N, 4+80)
        scores = pred[:, 4:]              # (N, 80)
        ids = scores.argmax(axis=1)
        confs = scores.max(axis=1)
        for cls_id, conf in zip(ids, confs):
            if int(cls_id) == COCO_PERSON_CLASS and float(conf) >= self.conf:
                return True
        return False

    @staticmethod
    def _letterbox(img):
        """等比缩放并居中填充到模型输入尺寸（无畸变）"""
        h, w = img.shape[:2]
        r = min(MODEL_INPUT_SIZE / w, MODEL_INPUT_SIZE / h)
        nw, nh = max(1, int(round(w * r))), max(1, int(round(h * r)))
        resized = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
        canvas = np.full((MODEL_INPUT_SIZE, MODEL_INPUT_SIZE, 3), 114, dtype=np.uint8)
        top, left = (MODEL_INPUT_SIZE - nh) // 2, (MODEL_INPUT_SIZE - nw) // 2
        canvas[top:top + nh, left:left + nw] = resized
        return canvas


def extract_frames_batch(video_path: Path, start: float, end: float,
                         frames: int) -> list[bytes | None] | None:
    """一次 ffmpeg 抽取 [start, end] 内均匀分布的 frames 帧 JPEG。

    成功返回与 frames 等长的列表（个别帧缺失为 None）；
    整体失败返回 None，调用方回退逐帧抽取。
    """
    duration = end - start
    if frames <= 0 or duration <= 0:
        return None
    fps = frames / duration
    with tempfile.TemporaryDirectory(prefix="timecut_yolo_") as td:
        pattern = str(Path(td) / "f_%04d.jpg")
        # 优先 VAAPI 硬解（与精扫一致）：CPU 解 4K HEVC 全片段是 YOLO 阶段
        # 主要耗时，254 个片段 4 路并行曾耗近 17 分钟。失败回退 CPU 重试。
        hwaccel = os.environ.get("TIMECUT_FFMPEG_HWACCEL", "").lower()
        attempts = []
        if hwaccel == "vaapi":
            attempts.append([
                "ffmpeg", "-y", "-v", "error",
                "-hwaccel", "vaapi",
                "-hwaccel_device", os.environ.get(
                    "TIMECUT_VAAPI_DEVICE", "/dev/dri/renderD128"),
                "-hwaccel_output_format", "vaapi",
                "-ss", f"{start:.3f}", "-i", str(video_path),
                "-t", f"{duration:.3f}",
                "-vf", f"fps={fps:.6f},scale_vaapi=w=640:h=-2,"
                       "hwdownload,format=nv12",
                "-q:v", "5", pattern,
            ])
        attempts.append([
            "ffmpeg", "-y", "-v", "error",
            "-ss", f"{start:.3f}", "-i", str(video_path),
            "-t", f"{duration:.3f}",
            "-vf", f"fps={fps:.6f},scale=640:-1",
            "-q:v", "5", pattern,
        ])
        # 超时按片段时长比例：硬解下数秒完成，CPU 慢解也不该等满 300 秒
        timeout = max(30.0, min(180.0, duration * 2))
        files = []
        stderr = ""
        for cmd in attempts:
            for old in Path(td).glob("f_*.jpg"):
                old.unlink()
            proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL,
                                    stderr=subprocess.PIPE, text=True)
            job.register_proc(proc)
            try:
                _, stderr = proc.communicate(timeout=timeout)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.communicate()
                logger.warning(
                    f"YOLO 批量抽帧超时({timeout:.0f}s): {video_path.name}")
                stderr = "timeout"
                continue
            finally:
                job.unregister_proc(proc)
            if job.is_cancelled():
                raise JobCancelled()
            files = sorted(Path(td).glob("f_*.jpg"))
            if proc.returncode == 0 and files:
                break
            logger.warning(
                f"YOLO 批量抽帧失败 rc={proc.returncode}: {(stderr or '')[-300:]}")
            files = []
        if not files:
            return None
        jpegs: list[bytes | None] = []
        for i in range(frames):
            if i < len(files) and files[i].stat().st_size > 0:
                jpegs.append(files[i].read_bytes())
            else:
                jpegs.append(None)
        return jpegs

