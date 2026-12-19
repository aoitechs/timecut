"""精华视频管理 API"""

import logging
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from fastapi import APIRouter, Query, HTTPException, Response
from fastapi.responses import FileResponse, JSONResponse

from database import get_session, Highlight
from config import settings
from highlighter.job import job

logger = logging.getLogger("timecut.api")

router = APIRouter(prefix="/api/highlights", tags=["highlights"])

_trigger_highlight_callback = None


def register_highlight_callback(callback):
    global _trigger_highlight_callback
    _trigger_highlight_callback = callback


@router.get("/job")
def get_highlight_job():
    """返回当前精华视频生成任务的进度与日志"""
    return job.to_dict()


@router.post("/cancel")
def cancel_highlight_job():
    """手动停止当前精华生成（并清空补生成队列）。"""
    was_running = job.running
    job.request_cancel()
    if was_running:
        return {"status": "ok", "message": "已请求停止，正在取消当前任务并清空队列"}
    return {"status": "ok", "message": "当前没有正在运行的生成任务"}


@router.get("")
def list_highlights(page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=200), sort: str = Query("asc", pattern="^(asc|desc)$")):
    session = get_session()
    try:
        query = session.query(Highlight)
        # 按录制日期排序（asc = 录制时间在前的在前；desc = 最近的在前）
        if sort == "desc":
            query = query.order_by(Highlight.date.desc(), Highlight.id.desc())
        else:
            query = query.order_by(Highlight.date.asc(), Highlight.id.asc())
        total = query.count()
        records = query.offset((page - 1) * page_size).limit(page_size).all()
        # 该日原始录像是否还在（前端据此显示「清理原录像」按钮）
        rec_stats: dict[str, tuple[int, int]] = {}

        def recordings_of(date: str) -> tuple[int, int]:
            if date not in rec_stats:
                count = size = 0
                day_dir = settings.recordings_dir / date
                if re.fullmatch(r"\d{4}-\d{2}-\d{2}", date or "") and day_dir.is_dir():
                    for f in day_dir.glob("*.mp4"):
                        count += 1
                        try:
                            size += f.stat().st_size
                        except OSError:
                            pass
                rec_stats[date] = (count, size)
            return rec_stats[date]

        items = []
        for h in records:
            rec_count, rec_size = recordings_of(h.date)
            items.append({
                "id": h.id, "camera_id": h.camera_id, "file_path": h.file_path,
                "file_size": h.file_size,
                "file_size_mb": round(h.file_size / 1024 / 1024, 1) if h.file_size else 0,
                "duration": h.duration,
                "duration_min": round(h.duration / 60, 1) if h.duration else 0,
                "date": h.date, "clip_count": h.clip_count,
                "strategy": h.strategy,
                "created_at": h.created_at.isoformat() if h.created_at else None,
                "recordings_count": rec_count,
                "recordings_size_mb": round(rec_size / 1024 / 1024, 1),
            })
        return {"total": total, "page": page, "page_size": page_size, "items": items}
    finally:
        session.close()



@router.get("/calendar")
def highlights_calendar(month: str = Query(..., pattern=r"^\d{4}-\d{2}$")):
    """按月返回每天状态：highlight=有精华 / missing=有录像未生成 / none=无录像"""
    import calendar as _cal
    year, mon = int(month[:4]), int(month[5:7])
    if not 1 <= mon <= 12:
        raise HTTPException(400, "月份无效")
    session = get_session()
    try:
        hl = {h.date: h.id for h in session.query(Highlight).filter(Highlight.date.like(month + "-%")).all()}
    finally:
        session.close()
    rec_root = Path(settings.data_dir) / "recordings"
    days = {}
    for d in range(1, _cal.monthrange(year, mon)[1] + 1):
        date = f"{month}-{d:02d}"
        if date in hl:
            days[date] = {"status": "highlight", "highlight_id": hl[date]}
        elif (rec_root / date).is_dir() and any((rec_root / date).glob("*.mp4")):
            days[date] = {"status": "missing"}
        else:
            days[date] = {"status": "none"}
    return {"month": month, "days": days}

@router.get("/{highlight_id}/thumbnail")
def highlight_thumbnail(highlight_id: int):
    """返回精华视频缩略图（视频更新后自动重新生成）"""
    session = get_session()
    try:
        hl = session.query(Highlight).filter(Highlight.id == highlight_id).first()
        if not hl:
            raise HTTPException(404, "精华视频不存在")
    finally:
        session.close()
    video_path = Path(settings.data_dir) / hl.file_path
    if not video_path.exists():
        raise HTTPException(404, "视频文件不存在")
    thumb_path = Path(settings.data_dir) / "highlights" / "thumbs" / f"{video_path.stem}.jpg"
    # 视频比缓存新（内容被重新生成过）时强制重新抽帧，避免旧封面残留
    if not thumb_path.exists() or video_path.stat().st_mtime > thumb_path.stat().st_mtime:
        thumb_path.parent.mkdir(parents=True, exist_ok=True)
        if not _generate_thumbnail(video_path, thumb_path):
            if not thumb_path.exists():
                return Response(status_code=204)
    return FileResponse(str(thumb_path), media_type="image/jpeg", headers={"Cache-Control": "public, max-age=86400"})


def _generate_thumbnail(video_path: Path, thumb_path: Path) -> bool:
    """多时间点采样抽帧，选曝光最均衡的一帧作为封面（避免黑场/过曝/糊帧）"""
    duration = _probe_duration(video_path)
    offsets = [2.0]
    if duration and duration > 5:
        offsets += [duration * 0.2, duration * 0.5]
    with tempfile.TemporaryDirectory(prefix="timecut_thumb_") as td:
        best = None  # (score, tmp_path)
        for i, ts in enumerate(offsets):
            tmp = Path(td) / f"f{i}.jpg"
            try:
                subprocess.run(
                    ["ffmpeg", "-y", "-ss", str(ts), "-i", str(video_path),
                     "-frames:v", "1", "-vf", "scale=320:-1", "-q:v", "5", str(tmp)],
                    capture_output=True, text=True, timeout=30,
                )
            except Exception:
                continue
            if not tmp.exists() or tmp.stat().st_size == 0:
                continue
            yavg = _frame_luma(tmp)
            if yavg is None:
                continue
            # 亮度越接近 128 越均衡；太暗/过曝直接记低分
            score = -abs(yavg - 128) if 25 <= yavg <= 235 else -100 - abs(yavg - 128)
            if best is None or score > best[0]:
                best = (score, tmp)
        if best:
            try:
                shutil.copy(best[1], thumb_path)
                return True
            except Exception:
                return False
    return False


def _probe_duration(video_path: Path) -> float:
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


def _frame_luma(image_path: Path) -> float | None:
    """用 ffmpeg signalstats 计算图片平均亮度（YAVG 0-255），失败返回 None"""
    try:
        result = subprocess.run(
            ["ffmpeg", "-i", str(image_path),
             "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG",
             "-f", "null", "-"],
            capture_output=True, text=True, timeout=30,
        )
        for line in result.stderr.splitlines():
            m = re.search(r"lavfi\.signalstats\.YAVG=([\d.]+)", line)
            if m:
                return float(m.group(1))
    except Exception:
        pass
    return None


@router.get("/play/{highlight_id}")
def play_highlight(highlight_id: int):
    """在线播放精华视频（支持拖拽进度，无 attachment 下载头）"""
    session = get_session()
    try:
        hl = session.query(Highlight).filter(Highlight.id == highlight_id).first()
        if not hl:
            raise HTTPException(404, "精华视频不存在")
        file_path = Path(settings.data_dir) / hl.file_path
        if not file_path.exists():
            raise HTTPException(404, "视频文件不存在")
        return FileResponse(
            path=str(file_path), media_type="video/mp4",
            headers={"Accept-Ranges": "bytes"},
        )
    finally:
        session.close()


@router.get("/download/{highlight_id}")
def download_highlight(highlight_id: int):
    session = get_session()
    try:
        hl = session.query(Highlight).filter(Highlight.id == highlight_id).first()
        if not hl:
            raise HTTPException(404, "精华视频不存在")
        file_path = Path(settings.data_dir) / hl.file_path
        if not file_path.exists():
            raise HTTPException(404, "视频文件不存在")
        return FileResponse(
            path=str(file_path), media_type="video/mp4",
            filename=f"精华_{hl.date}.mp4",
        )
    finally:
        session.close()


@router.delete("/{highlight_id}")
def delete_highlight(highlight_id: int):
    session = get_session()
    try:
        hl = session.query(Highlight).filter(Highlight.id == highlight_id).first()
        if not hl:
            raise HTTPException(404, "精华视频不存在")
        file_path = Path(settings.data_dir) / hl.file_path
        # 仅当没有其他记录引用同一文件时才删除文件（避免多记录共用文件被误删）
        refs = session.query(Highlight).filter(
            Highlight.file_path == hl.file_path,
            Highlight.id != highlight_id,
        ).count()
        if file_path.exists() and refs == 0:
            file_path.unlink()
        session.delete(hl)
        session.commit()
        return {"status": "ok", "deleted": highlight_id}
    except Exception as e:
        session.rollback()
        raise HTTPException(500, str(e))
    finally:
        session.close()


@router.post("/trigger")
async def trigger_highlight(date: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$")):
    """手动触发精华检测：可指定日期补生成，不传则分析最近一个有录像的日期"""
    if not _trigger_highlight_callback:
        return {"status": "error", "message": "精华检测未注册"}
    if job.running:
        return {"status": "error", "message": "已有任务正在生成中，请稍后再试"}
    if date:
        day_dir = Path(settings.data_dir) / "recordings" / date
        if not day_dir.exists() or not list(day_dir.glob("*.mp4")):
            return {"status": "error", "message": f"{date} 没有录像文件，无法生成"}
    else:
        date = _find_latest_recording_date()
        if not date:
            return {"status": "error", "message": "没有可用的录像，无法生成精华视频"}
    import asyncio
    asyncio.create_task(_trigger_highlight_callback([date]))
    return {"status": "ok", "message": f"已开始生成 {date} 的精华视频，可查看实时进度"}


@router.get("/missing")
def missing_highlights(days: int = Query(30, ge=1, le=365)):
    """有录像但缺精华视频的日期列表"""
    from highlighter.scheduler import HighlightScheduler
    # 复用调度器的判定逻辑（无状态方法，临时实例即可）
    dates = HighlightScheduler.__new__(HighlightScheduler).missing_highlight_dates(days)
    return {"missing": dates, "count": len(dates)}


@router.post("/backfill")
async def backfill_highlights(payload: dict):
    """批量补生成缺失日期的精华视频（串行排队）。body: {"dates": ["2026-12-15", ...]}"""
    if not _trigger_highlight_callback:
        return {"status": "error", "message": "精华检测未注册"}
    if job.running:
        return {"status": "error", "message": "已有任务正在生成中，请稍后再试"}
    dates = payload.get("dates") or []
    valid = []
    for d in dates:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(d)):
            continue
        day_dir = Path(settings.data_dir) / "recordings" / d
        if day_dir.exists() and list(day_dir.glob("*.mp4")):
            valid.append(d)
    if not valid:
        return {"status": "error", "message": "所选日期都没有录像文件"}
    import asyncio
    asyncio.create_task(_trigger_highlight_callback(sorted(valid)))
    return {"status": "ok", "message": f"已排队补生成 {len(valid)} 天：{'、'.join(sorted(valid))}"}


def _find_latest_recording_date() -> str | None:
    """找到最近一个有录像文件的日期目录"""
    rec_dir = Path(settings.data_dir) / "recordings"
    if not rec_dir.exists():
        return None
    for d in sorted((x.name for x in rec_dir.iterdir() if x.is_dir() and re.fullmatch(r"\d{4}-\d{2}-\d{2}", x.name)), reverse=True):
        if list((rec_dir / d).glob("*.mp4")):
            return d
    return None
