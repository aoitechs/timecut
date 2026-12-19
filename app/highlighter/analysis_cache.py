"""分析结果落盘缓存 - scene 分数 / YOLO 结果按文件指纹缓存，补生成与重跑免重复分析

缓存键：文件指纹（绝对路径 + 大小 + mtime_ns 的 sha1）+ 参数摘要。
文件被替换（大小/mtime 变化）自动失效；每条记录带 version 字段，
算法变更时升 CACHE_VERSION 即可整体失效。

目录：settings.data_dir/analysis_cache/{scene,yolo}/，可用
TIMECUT_CACHE_DIR 覆盖。settings.analysis_cache_enabled=False 或
TIMECUT_ANALYSIS_CACHE=0 时整体禁用（读写都跳过）。
"""

import hashlib
import json
import logging
import os
import threading
from pathlib import Path

from config import settings

logger = logging.getLogger("timecut.analysis_cache")

CACHE_VERSION = 1
_lock = threading.Lock()


def enabled() -> bool:
    env = os.environ.get("TIMECUT_ANALYSIS_CACHE", "").strip().lower()
    if env in ("0", "false", "off", "no"):
        return False
    if env in ("1", "true", "on", "yes"):
        return True
    return bool(getattr(settings, "analysis_cache_enabled", True))


def _cache_root() -> Path:
    env = os.environ.get("TIMECUT_CACHE_DIR", "").strip()
    if env:
        return Path(env)
    return Path(settings.data_dir) / "analysis_cache"


def file_fingerprint(path: Path) -> str | None:
    """路径+大小+mtime 指纹；文件不存在返回 None"""
    try:
        st = path.stat()
    except OSError:
        return None
    raw = f"{path.resolve()}|{st.st_size}|{st.st_mtime_ns}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def _params_key(params: dict) -> str:
    raw = json.dumps(params, sort_keys=True, ensure_ascii=False)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:12]


def _entry_path(kind: str, fingerprint: str, params: dict) -> Path:
    return _cache_root() / kind / f"{fingerprint}_{_params_key(params)}.json"


def get(kind: str, video_path: Path, params: dict) -> dict | None:
    """命中返回 payload dict，未命中/禁用/损坏返回 None"""
    if not enabled():
        return None
    fp = file_fingerprint(video_path)
    if not fp:
        return None
    path = _entry_path(kind, fp, params)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if data.get("version") != CACHE_VERSION or data.get("fingerprint") != fp:
        return None
    if data.get("params") != params:
        return None
    payload = data.get("payload")
    return payload if isinstance(payload, dict) else None


def put(kind: str, video_path: Path, params: dict, payload: dict) -> None:
    if not enabled():
        return
    fp = file_fingerprint(video_path)
    if not fp:
        return
    path = _entry_path(kind, fp, params)
    data = {
        "version": CACHE_VERSION,
        "kind": kind,
        "fingerprint": fp,
        "source": str(video_path),
        "params": params,
        "payload": payload,
    }
    try:
        with _lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(f".tmp{os.getpid()}-{threading.get_ident()}")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            tmp.replace(path)
    except OSError as e:
        logger.warning(f"分析缓存写入失败 {path}: {e}")
