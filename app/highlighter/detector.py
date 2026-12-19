"""运动检测器 - 使用 FFmpeg 分析录像中的运动密集时段"""

import logging
import os
import subprocess
from pathlib import Path

from config import settings
from . import analysis_cache
from .job import job, JobCancelled

logger = logging.getLogger("timecut.detector")

# 精扫保存的 scene 分数下限：灵敏度映射的最低阈值是 0.01，
# 存到 0.008 保证改灵敏度后可直接用缓存分数重新过滤，无需重解码。
SCORE_FLOOR = 0.008
# 粗扫命中阈值（关键帧间隔数秒，分数语义与精扫不同，刻意放宽保召回）：
# scene 分数对持续小幅运动不敏感，signalstats YDIF（平均亮度差）更稳，
# 两者任一命中即视为疑似活动。阈值可用环境变量微调。
COARSE_SCENE_THRESHOLD = float(os.environ.get("TIMECUT_COARSE_SCENE", "0.01"))
COARSE_YDIF_THRESHOLD = float(os.environ.get("TIMECUT_COARSE_YDIF", "2.5"))
# 粗扫命中点向两侧外扩的精扫窗口（秒）；窗口间隔小于该值时合并
COARSE_EXPAND_SEC = float(os.environ.get("TIMECUT_COARSE_EXPAND", "20"))
# 弱命中需连续该帧数才成窗口（过滤光线/噪点单帧触发）；
# 强命中（scene>=3 倍阈值或 YDIF>=2.5 倍阈值）单帧立即成窗口保召回
COARSE_CONSEC_FRAMES = int(os.environ.get("TIMECUT_COARSE_CONSEC", "2"))
# 候选窗口覆盖超过全长该比例时直接全量精扫，省去多次 seek 开销
COARSE_FULL_COVERAGE = 0.7
# 短于该时长的文件不值得粗扫，直接精扫
COARSE_MIN_DURATION = 60.0


def sort_by_score_round_robin(segments: list, hour_of) -> list:
    """按分数降序排序；分数相同（±1 秒内视为同级）的片段按时段轮转交错。

    避免稳定排序下同分片段总是早晨排前面，把截断名额（如 AI 候选池 Top-N）
    全部占满。hour_of(item) 返回片段所属时段编号（0-23），轮转按时段升序进行：
    例如 0 点段 5 个、19 点段 3 个同分片段 → 0点, 19点, 0点, 19点, ... 交错排列。
    """
    keyed = sorted(segments, key=lambda s: s[0].score, reverse=True)
    result = []
    i = 0
    while i < len(keyed):
        j = i + 1
        while j < len(keyed) and keyed[i][0].score - keyed[j][0].score < 1.0:
            j += 1
        group = keyed[i:j]
        if len(group) == 1:
            result.extend(group)
        else:
            by_hour: dict[int, list] = {}
            for item in group:
                by_hour.setdefault(hour_of(item), []).append(item)
            hours = sorted(by_hour)
            idx = 0
            while True:
                emitted = False
                for h in hours:
                    if idx < len(by_hour[h]):
                        result.append(by_hour[h][idx])
                        emitted = True
                if not emitted:
                    break
                idx += 1
        i = j
    return result


def file_hour_of(src) -> int:
    """从录像文件名解析所属小时（20261011_190019.mp4 → 19），解析失败返回 0"""
    stem = src.stem
    if len(stem) == 15 and stem[8] == "_":
        try:
            return int(stem[9:11])
        except ValueError:
            pass
    return 0


class MotionSegment:
    """一个运动密集片段"""

    def __init__(self, start: float, end: float, score: float,
                 person_ts: list | None = None):
        self.start = start
        self.end = end
        self.score = score
        # YOLO 检测到人的时间戳（绝对秒，可选；用于长片段取"人物最密集"窗口）
        self.person_ts = person_ts

    @property
    def duration(self) -> float:
        return self.end - self.start


class MotionDetector:
    """基于 FFmpeg scene/motion 检测筛选精华片段"""

    def __init__(self, sensitivity: int | None = None):
        self.sensitivity = sensitivity or settings.detection_sensitivity
        # 场景变化阈值：灵敏度越高阈值越低。
        # 实测家庭监控画面 scene 分数普遍集中在 0.02-0.05 区间，
        # 旧映射在灵敏度 50 时阈值高达 0.15，导致几乎检不出运动。
        self._scene_threshold = max(0.01, 0.05 - (self.sensitivity / 100) * 0.04)

    def analyze(self, video_path: Path) -> list[MotionSegment]:
        if not video_path.exists():
            logger.warning(f"文件不存在: {video_path}")
            return []
        logger.info(f"分析运动: {video_path}")
        scene_changes = self._detect_scenes(video_path)
        if not scene_changes:
            return []
        segments = self._cluster_timestamps(scene_changes)
        logger.info(f"检测到 {len(segments)} 个运动片段")
        return segments

    @staticmethod
    def coarse_enabled() -> bool:
        env = os.environ.get("TIMECUT_COARSE_SCAN", "").strip().lower()
        if env in ("0", "false", "off", "no"):
            return False
        if env in ("1", "true", "on", "yes"):
            return True
        return bool(getattr(settings, "coarse_scan_enabled", True))

    def _cache_params(self) -> dict:
        # 参数与灵敏度无关：原始分数存到 SCORE_FLOOR，改灵敏度只重新过滤。
        # 粗扫开关/阈值变化会改变候选窗口，必须进缓存键。
        return {
            "floor": SCORE_FLOOR,
            "coarse": self.coarse_enabled(),
            "coarse_scene": COARSE_SCENE_THRESHOLD,
            "coarse_ydif": COARSE_YDIF_THRESHOLD,
            "coarse_expand": COARSE_EXPAND_SEC,
            "coarse_consec": COARSE_CONSEC_FRAMES,
        }

    def scene_scores(self, video_path: Path) -> list[tuple[float, float]]:
        """[(时间戳, scene 分数)]，分数 >= SCORE_FLOOR。优先命中落盘缓存。"""
        params = self._cache_params()
        cached = analysis_cache.get("scene", video_path, params)
        if cached is not None:
            return [(float(ts), float(sc)) for ts, sc in cached.get("scores", [])]
        scores = self._scan_scores(video_path)
        if scores is not None:
            analysis_cache.put("scene", video_path, params,
                               {"scores": [[round(ts, 3), round(sc, 6)]
                                           for ts, sc in scores]})
            return scores
        return []

    def _scan_scores(self, video_path: Path) -> list[tuple[float, float]] | None:
        """实际扫描。返回 None 表示扫描失败（不写缓存，避免把失败当空结果）。"""
        duration = self._get_duration(video_path)
        if self.coarse_enabled() and duration >= COARSE_MIN_DURATION:
            windows = self._coarse_windows(video_path, duration)
            if windows is not None:
                if not windows:
                    logger.info(f"粗扫判定全静止，跳过精扫: {video_path.name}")
                    return []
                coverage = sum(e - s for s, e in windows) / duration
                if coverage <= COARSE_FULL_COVERAGE:
                    logger.info(
                        f"粗扫候选窗口 {len(windows)} 个，覆盖 {coverage:.0%}，"
                        f"只精扫窗口: {video_path.name}")
                    scores: list[tuple[float, float]] = []
                    for start, end in windows:
                        part = self._fine_scan(video_path, start, end)
                        if part is None:
                            return None
                        scores.extend(part)
                    scores.sort()
                    return scores
                logger.info(f"粗扫覆盖 {coverage:.0%} 过高，全量精扫: {video_path.name}")
        return self._fine_scan(video_path, 0.0, None)

    def _coarse_windows(self, video_path: Path,
                        duration: float) -> list[tuple[float, float]] | None:
        """只解关键帧判静止，返回疑似活动窗口；全静止返回 []；失败返回 None（回退全量）。

        粗扫走 CPU 解关键帧：关键帧量只有全帧的 1/50~1/100，CPU 足够，
        也避开 VAAPI 与 -skip_frame 的兼容性问题。
        """
        vf = ("scale=320:-2,signalstats,select='gte(scene,0)',"
              "metadata=print")
        cmd = ["ffmpeg", "-skip_frame", "nokey", "-i", str(video_path),
               "-filter:v", vf, "-f", "null", "-"]
        try:
            returncode, stderr = self._run_ffmpeg(cmd)
        except JobCancelled:
            raise
        except (subprocess.TimeoutExpired, FileNotFoundError):
            return None
        job.check_cancelled()
        if returncode != 0:
            logger.warning(f"粗扫失败，回退全量精扫: {video_path.name}")
            return None
        hits = []
        cur_ts = None
        cur_scene = 0.0
        cur_ydif = 0.0
        run = 0  # 连续弱命中帧数

        def flush():
            nonlocal run
            if cur_ts is None or cur_ts <= 0:
                return
            strong = (cur_scene >= COARSE_SCENE_THRESHOLD * 3
                      or cur_ydif >= COARSE_YDIF_THRESHOLD * 2.5)
            weak = (cur_scene >= COARSE_SCENE_THRESHOLD
                    or cur_ydif >= COARSE_YDIF_THRESHOLD)
            if strong:
                hits.append(cur_ts)
                run = max(run, COARSE_CONSEC_FRAMES)
            elif weak:
                run += 1
                if run >= COARSE_CONSEC_FRAMES:
                    hits.append(cur_ts)
            else:
                run = 0

        for line in stderr.splitlines():
            if "pts_time:" in line:
                flush()
                cur_scene = cur_ydif = 0.0
                cur_ts = None
                for p in line.split():
                    if p.startswith("pts_time:"):
                        try:
                            cur_ts = float(p.split(":")[1])
                        except ValueError:
                            pass
                        break
            elif "lavfi.scene_score=" in line:
                try:
                    cur_scene = float(line.rsplit("=", 1)[1])
                except ValueError:
                    pass
            elif "lavfi.signalstats.YDIF=" in line:
                try:
                    cur_ydif = float(line.rsplit("=", 1)[1])
                except ValueError:
                    pass
        flush()
        if not hits:
            return []
        windows: list[list[float]] = []
        for ts in sorted(hits):
            start = max(0.0, ts - COARSE_EXPAND_SEC)
            end = min(duration, ts + COARSE_EXPAND_SEC)
            if windows and start - windows[-1][1] <= COARSE_EXPAND_SEC:
                windows[-1][1] = max(windows[-1][1], end)
            else:
                windows.append([start, end])
        return [(s, e) for s, e in windows]

    def _fine_scan(self, video_path: Path, start: float,
                   end: float | None) -> list[tuple[float, float]] | None:
        """fps=2 / 640 宽精扫 [start, end]（end=None 为全文件），返回原始分数。

        可选 VAAPI 硬件解码：TIMECUT_FFMPEG_HWACCEL=vaapi 时启用，
        需容器直通 /dev/dri。失败自动回退 CPU 命令重试一次。
        窗口模式用输入 seek（-ss 在 -i 前），pts_time 相对窗口起点，需加偏移。
        """
        hwaccel = os.environ.get("TIMECUT_FFMPEG_HWACCEL", "").lower()
        scene_filter = (f"select='gte(scene,{SCORE_FLOOR})',"
                        "metadata=print:key=lavfi.scene_score")
        cpu_filter = f"fps=2,scale=640:-2,{scene_filter}"
        seek = []
        if start > 0:
            seek += ["-ss", f"{start:.3f}"]
        limit = []
        if end is not None:
            limit = ["-t", f"{max(0.1, end - start):.3f}"]
        if hwaccel == "vaapi":
            cmd = [
                "ffmpeg",
                "-hwaccel", "vaapi",
                "-hwaccel_device", os.environ.get("TIMECUT_VAAPI_DEVICE", "/dev/dri/renderD128"),
                "-hwaccel_output_format", "vaapi",
                *seek, "-i", str(video_path), *limit,
                "-filter:v", f"fps=2,scale_vaapi=w=640:h=-2,hwdownload,format=nv12,{scene_filter}",
                "-f", "null", "-",
            ]
        else:
            cmd = ["ffmpeg", *seek, "-i", str(video_path), *limit,
                   "-filter:v", cpu_filter, "-f", "null", "-"]
        try:
            returncode, stderr = self._run_ffmpeg(cmd)
            if hwaccel == "vaapi" and returncode != 0:
                job.check_cancelled()
                logger.warning("VAAPI 解码失败，回退 CPU: %s", stderr[-500:])
                cpu_cmd = ["ffmpeg", *seek, "-i", str(video_path), *limit,
                           "-filter:v", cpu_filter, "-f", "null", "-"]
                returncode, stderr = self._run_ffmpeg(cpu_cmd)
        except JobCancelled:
            raise
        except (subprocess.TimeoutExpired, FileNotFoundError):
            return None
        job.check_cancelled()
        if returncode != 0:
            logger.warning(f"精扫失败 rc={returncode}: {video_path.name}")
            return None
        scores = []
        cur_ts = None
        for line in stderr.splitlines():
            if "pts_time:" in line:
                cur_ts = None
                for p in line.split():
                    if p.startswith("pts_time:"):
                        try:
                            cur_ts = float(p.split(":")[1]) + start
                        except ValueError:
                            pass
                        break
            elif "lavfi.scene_score=" in line and cur_ts is not None:
                try:
                    scores.append((cur_ts, float(line.rsplit("=", 1)[1])))
                except ValueError:
                    pass
                cur_ts = None
        return scores

    def _detect_scenes(self, video_path: Path) -> list[float]:
        """超过当前灵敏度阈值的 scene 时间戳（2 秒内去重，与旧行为一致）"""
        timestamps = [ts for ts, sc in self.scene_scores(video_path)
                      if sc > self._scene_threshold]
        if not timestamps:
            return []
        deduped = [timestamps[0]]
        for ts in timestamps[1:]:
            if ts - deduped[-1] > 2.0:
                deduped.append(ts)
        return deduped

    @staticmethod
    def _run_ffmpeg(cmd: list) -> tuple[int, str]:
        """运行 ffmpeg 并注册到 job，取消时由 job.request_cancel 终止进程。"""
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL,
                                stderr=subprocess.PIPE, text=True)
        job.register_proc(proc)
        try:
            _, stderr = proc.communicate(timeout=600)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise
        finally:
            job.unregister_proc(proc)
        if job.is_cancelled():
            raise JobCancelled()
        return proc.returncode, stderr or ""

    def _cluster_timestamps(self, timestamps: list[float], gap_sec: float = 30) -> list[MotionSegment]:
        if not timestamps:
            return []
        segments = []
        cluster_start = timestamps[0]
        cluster_end = timestamps[0]
        for ts in timestamps[1:]:
            if ts - cluster_end <= gap_sec:
                cluster_end = ts
            else:
                if cluster_end - cluster_start >= 5:
                    # 不封顶：用真实活动跨度（秒）作分数，避免大量同分满分导致选段偏向早晨
                    score = cluster_end - cluster_start
                    segments.append(MotionSegment(
                        start=max(0, cluster_start - 5),
                        end=cluster_end + 5,
                        score=score,
                    ))
                cluster_start = ts
                cluster_end = ts
        if cluster_end - cluster_start >= 5:
            score = cluster_end - cluster_start
            segments.append(MotionSegment(
                start=max(0, cluster_start - 5),
                end=cluster_end + 5,
                score=score,
            ))
        return segments

    @staticmethod
    def _get_duration(video_path: Path) -> float:
        try:
            result = subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration",
                 "-of", "default=noprint_wrappers=1:nokey=1", str(video_path)],
                capture_output=True, text=True, timeout=30,
            )
            if result.stdout:
                return float(result.stdout.strip())
        except Exception:
            pass
        return 0.0
