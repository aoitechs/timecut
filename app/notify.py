"""通知模块 - 精华视频生成结果推送（Server酱 / 通用 Webhook）

配置（.env 或环境变量）：
  SERVERCHAN_SENDKEY=SCTxxxx        Server酱 SendKey（sct.ftqq.com 获取）
  NOTIFY_WEBHOOK_URL=https://...    通用 Webhook，POST JSON {title, desp}
两者可同时配置；都不配则不发送。发送失败只记日志，不影响主流程。
"""

import json
import logging
import urllib.parse
import urllib.request

from config import settings

logger = logging.getLogger("timecut.notify")


def _post(url: str, data: bytes, content_type: str) -> bool:
    req = urllib.request.Request(
        url, data=data, headers={"Content-Type": content_type}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            logger.info(f"通知发送结果 {resp.status}: {body[:200]}")
            return resp.status == 200
    except Exception as e:
        logger.warning(f"通知发送失败: {e}")
        return False


def send_notify(title: str, desp: str = "") -> bool:
    """发送一条通知到所有已配置渠道，任一成功返回 True。"""
    ok = False
    sendkey = getattr(settings, "serverchan_sendkey", "") or ""
    if sendkey:
        url = f"https://sctapi.ftqq.com/{sendkey}.send"
        data = urllib.parse.urlencode({"title": title, "desp": desp}).encode()
        ok = _post(url, data, "application/x-www-form-urlencoded") or ok
    webhook = getattr(settings, "notify_webhook_url", "") or ""
    if webhook:
        data = json.dumps({"title": title, "desp": desp}, ensure_ascii=False).encode()
        ok = _post(webhook, data, "application/json") or ok
    if not sendkey and not webhook:
        logger.debug("未配置通知渠道，跳过通知")
    return ok
