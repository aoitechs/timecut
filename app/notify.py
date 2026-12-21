"""通知模块 - 精华视频生成结果推送（Server酱 / 通用 Webhook）

配置（.env 或环境变量）：
  SERVERCHAN_SENDKEY=SCTxxxx        Server酱 Turbo SendKey（sct.ftqq.com）
  SERVERCHAN_SENDKEY=scx-<uid>-xxx  Server酱 Max SendKey（max.ft07.com），自动路由专属域名
  NOTIFY_WEBHOOK_URL=https://...    通用 Webhook，POST JSON {title, desp}
两者可同时配置；都不配则不发送。发送失败只记日志，不影响主流程。
"""

import json
import logging
import urllib.parse
import urllib.request

from config import settings

logger = logging.getLogger("timecut.notify")


def _post(url: str, data: bytes, content_type: str, headers: dict | None = None) -> bool:
    req = urllib.request.Request(
        url, data=data, headers={"Content-Type": content_type, **(headers or {})}, method="POST"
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
    if sendkey.startswith("scx-"):
        # Server酱 Max：专属域名 <uid>.max.ft07.com，新版 JSON 接口
        uid = sendkey.split("-")[1]
        url = f"https://{uid}.max.ft07.com/v1/send"
        data = json.dumps({"title": title, "desp": desp}, ensure_ascii=False).encode()
        ok = _post(url, data, "application/json", {"Authorization": f"Bearer {sendkey}"}) or ok
    elif sendkey:
        url = f"https://sctapi.ftqq.com/{sendkey}.send"
        data = urllib.parse.urlencode({"title": title, "desp": desp}).encode()
        ok = _post(url, data, "application/x-www-form-urlencoded") or ok
    webhook = getattr(settings, "notify_webhook_url", "") or ""
    if webhook:
        if "ntfy" in webhook:
            # ntfy：webhook 填 https://ntfy.sh/<topic>，按其 JSON 格式发布
            topic = webhook.rstrip("/").rsplit("/", 1)[-1]
            base = webhook.rstrip("/").rsplit("/", 1)[0]
            data = json.dumps(
                {"topic": topic, "title": title, "message": desp or title, "markdown": True},
                ensure_ascii=False,
            ).encode()
            ok = _post(base + "/", data, "application/json") or ok
        else:
            data = json.dumps({"title": title, "desp": desp}, ensure_ascii=False).encode()
            ok = _post(webhook, data, "application/json") or ok
    if not sendkey and not webhook:
        logger.debug("未配置通知渠道，跳过通知")
    return ok
