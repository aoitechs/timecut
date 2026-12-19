"""精华检测调度器 - 每天定时执行"""

import asyncio
import logging
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from config import settings
from database import get_session, Highlight
from diary.generator import run_diary_for_date
from .detector import MotionDetector
from .ai_selector import AISelector
from .clipper import HighlightClipper
from .job import job, JobCancelled
from notify import send_notify

logger = logging.getLogger("timecut.scheduler")


class HighlightScheduler:
    """调度每日精华视频的检测与合成任务"""

    def __init__(self, recorder_manager=None):
        self._scheduler = AsyncIOScheduler(timezone=settings.tz)
        self._detector = MotionDetector()
        self._clipper = HighlightClipper()
        self._recorder = recorder_manager
        self._tz = ZoneInfo(settings.tz)

    def start(self):
        hour, minute = settings.highlight_schedule_time.split(":")
        if settings.highlight_enabled:
            self._scheduler.add_job(
                self.run_daily_highlight,
                "cron", hour=int(hour), minute=int(minute),
                id="daily_highlight", replace_existing=True,
            )
            logger.info(f"精华检测定时任务已启动: 每天 {settings.highlight_schedule_time}")
        if settings.diary_enabled:
            self._scheduler.add_job(
                self.run_daily_diary,
                "cron", hour=int(hour), minute=int(minute),
                id="daily_diary", replace_existing=True,
            )
            logger.info(f"日记生成定时任务已启动: 每天 {settings.highlight_schedule_time}")
        if settings.highlight_enabled:
            check_hour = (int(hour) + 2) % 24
            self._scheduler.add_job(
                self.check_missing_highlights,
                "cron", hour=check_hour, minute=int(minute),
                id="missing_highlight_check", replace_existing=True,
            )
            logger.info(f"精华缺失自检任务已启动: 每天 {check_hour:02d}:{minute}")
        self._scheduler.start()
        if not settings.highlight_enabled and not settings.diary_enabled:
            logger.info("精华检测与日记功能均未启用")

    async def run_daily_diary(self, target_date: str | None = None):
        """每日日记生成入口（重活放后台线程执行）"""
        today = datetime.now(self._tz)
        if target_date:
            date_str = target_date
        else:
            date_str = (today - timedelta(days=1)).strftime("%Y-%m-%d")
        day_dir = settings.recordings_dir / date_str
        if not day_dir.exists() or not list(day_dir.glob("*.mp4")):
            logger.info(f"{date_str} 无录像，跳过日记生成")
            return
        await asyncio.to_thread(run_diary_for_date, date_str)

    async def run_daily_highlight(self, target_date: str | None = None, _queue: bool = False):
        """精华检测入口（重活放后台线程执行，避免阻塞 Web 服务）"""
        if not _queue:
            job.clear_cancel()
        logger.info("===== 开始每日精华检测 =====")
        if self._recorder:
            self._recorder.scan_new_recordings()
        today = datetime.now(self._tz)
        if target_date:
            date_str = target_date
        else:
            date_str = (today - timedelta(days=1)).strftime("%Y-%m-%d")
        day_dir = settings.recordings_dir / date_str
        if not day_dir.exists():
            logger.info(f"前一天无录像文件 ({date_str})")
            send_notify(f"⚠️ TimeCut {date_str} 无录像", "该日期没有录像文件，未生成精华视频，请检查摄像头/录制状态。")
            return
        video_files = sorted(day_dir.glob("*.mp4"))
        if not video_files:
            logger.info(f"前一天无录像片段 ({date_str})")
            send_notify(f"⚠️ TimeCut {date_str} 无录像片段", "录像目录为空，未生成精华视频，请检查录制状态。")
            return
        await asyncio.to_thread(self._run_highlight, date_str, video_files)

    def _run_highlight(self, date_str: str, video_files: list):
        """在后台线程执行检测、打分、拼接，并更新任务进度与日志"""
        logger.info(f"找到 {len(video_files)} 个录像片段待分析 ({date_str})")
        job.start(date_str, total=len(video_files))
        job.log_line(f"开始生成 {date_str} 的精华视频，共 {len(video_files)} 个录像片段")
        try:
            all_segments = []  # list of (MotionSegment, source_file_path)
            # 多文件并行分析：4K 硬解单路吞吐有限，核显/CPU 都有余量，
            # 默认 4 路（TIMECUT_ANALYZE_WORKERS 可调）。结果按文件顺序合并。
            workers = max(1, int(os.environ.get(
                "TIMECUT_ANALYZE_WORKERS",
                str(getattr(settings, "analyze_workers", 4)))))
            job.set_stage("分析录像", done=0, total=len(video_files), current=f"{workers} 路并行")
            job.log_line(f"{workers} 路并行分析 {len(video_files)} 个录像片段")
            results: dict[int, list] = {}
            done_count = 0
            with ThreadPoolExecutor(max_workers=workers) as pool:
                futures = {pool.submit(self._detector.analyze, vf): i
                           for i, vf in enumerate(video_files)}
                for fut in as_completed(futures):
                    job.check_cancelled()
                    i = futures[fut]
                    results[i] = fut.result()  # JobCancelled 在此抛出
                    done_count += 1
                    job.set_stage("分析录像", done=done_count, total=len(video_files),
                                  current=video_files[i].name)
                    job.log_line(f"[{done_count}/{len(video_files)}] 完成: {video_files[i].name}")
            for i, vf in enumerate(video_files):
                for seg in results.get(i, []):
                    all_segments.append((seg, vf))
            if not all_segments:
                job.finish(False, "未检测到运动，跳过精华生成")
                send_notify(f"ℹ️ TimeCut {date_str} 未生成精华", "未检测到运动片段，跳过精华生成。")
                logger.info("未检测到运动，跳过精华生成")
                return
            logger.info(f"共检测到 {len(all_segments)} 个运动片段")
            job.log_line(f"共检测到 {len(all_segments)} 个运动片段")
            job.check_cancelled()
            # YOLO 人物过滤：只保留检测到人的片段，并记录人物时间点供取窗
            if settings.yolo_enabled:
                all_segments = self._person_filter(all_segments)
            ai_success = False
            if settings.ai_enabled:
                logger.info("启用大模型识别精华片段")
                job.set_stage("大模型打分", done=0, total=0)
                ai_selector = AISelector()
                all_segments, ai_success = ai_selector.score_segments(
                    all_segments, progress_cb=job.ai_score
                )
                if not ai_success:
                    logger.warning("大模型调用全部失败，自动降级为系统自动（运动检测）")
                    job.log_line("大模型调用全部失败，自动降级为系统自动（运动检测）")
            job.check_cancelled()
            job.set_stage("拼接片段", current="正在拼接片段，视频越长耗时越久...")
            output = self._clipper.create_highlight(
                video_files=video_files, segments=all_segments,
                date=date_str,
            )
            if output and output.exists():
                session = get_session()
                try:
                    hl = Highlight(
                        camera_id=1,
                        file_path=str(output.relative_to(settings.highlights_dir.parent)),
                        file_size=output.stat().st_size,
                        duration=self._clipper.target_duration,
                        date=date_str, clip_count=len(all_segments),
                        strategy="ai" if (settings.ai_enabled and ai_success) else "motion",
                    )
                    session.add(hl)
                    session.commit()
                    logger.info("精华视频记录已保存到数据库")
                except Exception as e:
                    session.rollback()
                    logger.error(f"保存精华视频记录失败: {e}")
                finally:
                    session.close()
                job.finish(True, f"生成成功: {output.name}（{output.stat().st_size / 1024 / 1024:.1f} MB）")
                send_notify(f"✅ TimeCut {date_str} 精华视频已生成", f"文件 {output.name}，{output.stat().st_size / 1024 / 1024:.1f} MB，拼接 {len(all_segments)} 个片段。")
            else:
                job.finish(False, "精华视频生成失败，请查看日志")
                send_notify(f"❌ TimeCut {date_str} 精华生成失败", "拼接失败，请查看容器日志。")
        except JobCancelled:
            job.finish(False, "已取消生成")
            send_notify(f"⏹️ TimeCut {date_str} 精华生成已取消", "用户手动停止，补生成队列已清空。")
            logger.info("精华生成被用户取消")
        except Exception as e:
            logger.exception("精华生成异常")
            job.finish(False, f"生成异常: {e}")
            send_notify(f"❌ TimeCut {date_str} 精华生成异常", str(e))
        logger.info("===== 每日精华检测完成 =====")

    def _person_filter(self, segments: list) -> list:
        """YOLO 人物过滤：每个片段采样若干帧判断是否有人，只保留有人片段。

        为长片段采样更多帧，把"有人"的时间戳挂到 MotionSegment.person_ts，
        供剪辑器选取人物最密集的 20 秒窗口。当天无人物时回退纯运动模式。
        """
        from .person_detector import PersonDetector
        from . import analysis_cache
        import threading
        detector = PersonDetector()
        if not detector.available:
            return segments
        workers = max(1, int(os.environ.get(
            "TIMECUT_YOLO_WORKERS",
            str(getattr(settings, "yolo_workers", 4)))))
        job.log_line(f"YOLO 人物检测（{workers} 路并行）...")
        # OpenCV DNN net 不能多线程共享：每线程独立加载模型；
        # 限制 cv2 内部线程防过订阅（并行路数 × 内部线程打架）
        try:
            import cv2
            cv2.setNumThreads(1 if workers > 1 else 0)
        except Exception:
            pass
        local = threading.local()

        def thread_detector() -> PersonDetector:
            det = getattr(local, "detector", None)
            if det is None:
                det = PersonDetector()
                local.detector = det
            return det

        def check_one(item):
            seg, src = item
            job.check_cancelled()
            frames = max(3, min(int(seg.duration / 3), 20))
            params = {
                "start": round(seg.start, 2), "end": round(seg.end, 2),
                "frames": frames,
                "conf": float(getattr(settings, "yolo_confidence", 0.4)),
                "model": str(getattr(settings, "yolo_model_path", "")),
            }
            cached = analysis_cache.get("yolo", src, params)
            if cached is not None:
                return [float(t) for t in cached.get("person_ts", [])]
            det = thread_detector()
            if not det.available:
                det = detector
            person_ts = det.person_timestamps(src, seg.start, seg.end, frames)
            analysis_cache.put("yolo", src, params,
                               {"person_ts": [round(t, 3) for t in person_ts]})
            return person_ts

        results: dict[int, list] = {}
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = {pool.submit(check_one, item): i
                       for i, item in enumerate(segments)}
            for fut in as_completed(futures):
                job.check_cancelled()
                results[futures[fut]] = fut.result()
        kept, dropped = [], 0
        for i, (seg, src) in enumerate(segments):
            seg.person_ts = results.get(i, [])
            if seg.person_ts:
                kept.append((seg, src))
            else:
                dropped += 1
        job.log_line(f"YOLO 人物检测完成：{len(segments)} 个片段，{dropped} 个无人物被过滤")
        if not kept:
            logger.warning("当天未检测到人物，回退为纯运动模式生成")
            job.log_line("当天未检测到人物，回退为纯运动模式生成")
            return segments
        return kept

    def missing_highlight_dates(self, days: int = 30) -> list[str]:
        """有录像但没有精华视频的日期（最近 days 天，升序）。"""
        session = get_session()
        try:
            done = {row[0] for row in session.query(Highlight.date).all()}
        finally:
            session.close()
        rec = settings.recordings_dir
        if not rec.exists():
            return []
        today = datetime.now(getattr(self, "_tz", ZoneInfo(settings.tz))).date()
        missing = []
        for d in sorted(x.name for x in rec.iterdir() if x.is_dir()):
            try:
                day = datetime.strptime(d, "%Y-%m-%d").date()
            except ValueError:
                continue
            if (today - day).days > days or day >= today:
                continue
            if d not in done and list((rec / d).glob("*.mp4")):
                missing.append(d)
        return missing

    async def check_missing_highlights(self):
        """每日自检：有缺失精华就报警，避免多天没出视频无人知晓。"""
        missing = await asyncio.to_thread(self.missing_highlight_dates)
        if missing:
            logger.warning(f"缺失精华视频日期: {missing}")
            send_notify(
                f"⚠️ TimeCut 有 {len(missing)} 天缺精华视频",
                "缺失日期：" + "、".join(missing) + "\n可在 Web 面板精华页一键补生成。",
            )
        else:
            logger.info("精华缺失自检通过")

    async def run_backfill(self, dates: list[str]):
        """按日期顺序逐个补生成（串行，避免 CPU 打满）。"""
        job.clear_cancel()
        for d in sorted(dates):
            if job.is_cancelled():
                logger.info("补生成队列已取消，剩余日期跳过")
                break
            logger.info(f"补生成精华: {d}")
            await self.run_daily_highlight(d, _queue=True)

    def stop(self):
        self._scheduler.shutdown(wait=False)
        logger.info("精华检测调度器已停止")
