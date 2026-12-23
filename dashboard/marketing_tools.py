#!/usr/bin/env python3
"""
Cosmos OS 行銷實戰工具引擎（marketing_tools.py · 零外部依賴）
1. UTM 追蹤連結產生器與紀錄庫（utm_links.json，chmod 600，支援預設渠道模板與 UTF-8 BOM CSV 匯出）
2. 本機圖片一鍵上傳公開 HTTPS 圖床（支援 Cloudinary / imgbb / 自訂 HTTPS Webhook，內建 Magic Bytes 驗圖、8MB 上限與防 SSRF）
"""

from __future__ import annotations

import base64
import csv
import io
import ipaddress
import json
import os
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

import connections

_MKT_LOCK = threading.RLock()
MAX_IMAGE_BYTES = 8 * 1024 * 1024  # 8 MB (aligns with Meta IG Graph API image limit)

UTM_PRESETS: list[dict[str, str]] = [
    {"id": "threads_post", "label": "🧵 Threads 貼文", "source": "threads", "medium": "social", "content": "post"},
    {"id": "ig_post", "label": "📸 IG 圖文", "source": "instagram", "medium": "social", "content": "feed"},
    {"id": "ig_story", "label": "📱 IG 限動", "source": "instagram", "medium": "story", "content": "story_link"},
    {"id": "ig_bio", "label": "🔗 IG Bio", "source": "instagram", "medium": "bio", "content": "profile"},
    {"id": "edm", "label": "✉️ 電子報 EDM", "source": "newsletter", "medium": "email", "content": "cta_btn"},
    {"id": "meta_ad", "label": "🎯 Meta 廣告", "source": "meta", "medium": "paid_social", "content": "ad_v1"},
    {"id": "kol", "label": "🤝 KOL 合作", "source": "kol", "medium": "influencer", "content": "partner"},
]


def _atomic_write_private_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, path)
    try:
        os.chmod(path, 0o600)
    except Exception:
        pass


def _is_public_url(url: str, *, require_https: bool = False) -> tuple[bool, str]:
    s = (url or "").strip()
    if not s:
        return False, "網址不可為空"
    parsed = urllib.parse.urlparse(s)
    scheme = (parsed.scheme or "").lower()
    if require_https and scheme != "https":
        return False, "必須使用公開的 https:// 網址"
    if scheme not in ("https", "http"):
        return False, "目標網址僅支援 http:// 或 https://"
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return False, "目標網址不可指向本機或內網主機"
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            return False, "目標網址不可指向私有或本機 IP"
    except ValueError:
        pass
    return True, ""


def normalize_utm_value(val: str) -> str:
    """Normalize UTM token: trim, collapse spaces into underscores, lowercase ASCII letters."""
    s = re.sub(r"\s+", "_", str(val or "").strip())
    # Lowercase only ASCII characters while preserving CJK/numbers/hyphens/underscores
    return "".join(ch.lower() if "A" <= ch <= "Z" else ch for ch in s)[:80]


def build_utm_url(
    base_url: str,
    *,
    utm_source: str,
    utm_medium: str,
    utm_campaign: str,
    utm_content: str = "",
    utm_term: str = "",
) -> dict[str, str]:
    ok, err = _is_public_url(base_url, require_https=False)
    if not ok:
        raise ValueError(err)

    src = normalize_utm_value(utm_source)
    med = normalize_utm_value(utm_medium)
    cmp_ = normalize_utm_value(utm_campaign)
    cnt = normalize_utm_value(utm_content)
    trm = normalize_utm_value(utm_term)

    if not src or not med or not cmp_:
        raise ValueError("utm_source（來源）、utm_medium（媒介）與 utm_campaign（活動名稱）為必填")

    parsed = urllib.parse.urlsplit(base_url.strip())
    existing = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    utm_keys = {"utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"}
    filtered = [(k, v) for k, v in existing if k.lower() not in utm_keys]
    filtered.extend([
        ("utm_source", src),
        ("utm_medium", med),
        ("utm_campaign", cmp_),
    ])
    if cnt:
        filtered.append(("utm_content", cnt))
    if trm:
        filtered.append(("utm_term", trm))

    new_query = urllib.parse.urlencode(filtered, doseq=True)
    full_url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, new_query, parsed.fragment))
    return {
        "base_url": base_url.strip(),
        "full_url": full_url,
        "utm_source": src,
        "utm_medium": med,
        "utm_campaign": cmp_,
        "utm_content": cnt,
        "utm_term": trm,
    }


def load_utm_links(utm_file: Path) -> list[dict[str, Any]]:
    with _MKT_LOCK:
        if not utm_file.exists():
            return []
        try:
            data = json.loads(utm_file.read_text(encoding="utf-8"))
            items = data.get("items") if isinstance(data, dict) else data
            return items if isinstance(items, list) else []
        except Exception:
            return []


def create_utm_link(
    *,
    utm_file: Path,
    payload: dict[str, Any],
    now_tw_fn: Callable[[], datetime],
) -> dict[str, Any]:
    built = build_utm_url(
        str(payload.get("base_url") or ""),
        utm_source=str(payload.get("utm_source") or ""),
        utm_medium=str(payload.get("utm_medium") or ""),
        utm_campaign=str(payload.get("utm_campaign") or ""),
        utm_content=str(payload.get("utm_content") or ""),
        utm_term=str(payload.get("utm_term") or ""),
    )
    now_iso = now_tw_fn().strftime("%Y-%m-%d %H:%M:%S+08:00")
    rec = {
        "id": f"utm_{int(now_tw_fn().timestamp() * 1000)}",
        "label": str(payload.get("label") or built["utm_campaign"]).strip()[:60],
        "brand_id": str(payload.get("brand_id") or ""),
        "brand_name": str(payload.get("brand_name") or ""),
        "note": str(payload.get("note") or "").strip()[:160],
        **built,
        "created_at": now_iso,
    }
    with _MKT_LOCK:
        items = load_utm_links(utm_file)
        items.insert(0, rec)
        _atomic_write_private_json(utm_file, {"items": items[:300]})
    return rec


def delete_utm_link(utm_file: Path, item_id: str) -> bool:
    with _MKT_LOCK:
        items = load_utm_links(utm_file)
        new_items = [x for x in items if x.get("id") != item_id]
        if len(new_items) == len(items):
            return False
        _atomic_write_private_json(utm_file, {"items": new_items})
        return True


def export_utm_csv(utm_file: Path) -> bytes:
    """Export UTM history as UTF-8 BOM CSV for Excel / GA4 / client handoff."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "建立時間", "品牌", "名稱/備註", "Source", "Medium", "Campaign", "Content", "Term", "原始網址", "完整 UTM 網址",
    ])
    for it in load_utm_links(utm_file):
        writer.writerow([
            str(it.get("created_at") or "")[:16],
            it.get("brand_name") or "",
            it.get("label") or it.get("note") or "",
            it.get("utm_source") or "",
            it.get("utm_medium") or "",
            it.get("utm_campaign") or "",
            it.get("utm_content") or "",
            it.get("utm_term") or "",
            it.get("base_url") or "",
            it.get("full_url") or "",
        ])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


# ================= PUBLIC HTTPS IMAGE HOST UPLOADER =================

def detect_image_magic(raw: bytes) -> tuple[str, str] | None:
    """Strictly verify real binary image signature (rejects SVG/HTML/scripts disguised as images)."""
    if not raw or len(raw) < 12:
        return None
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp", ".webp"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif", ".gif"
    return None


def get_image_host_status(project_dir: Path) -> dict[str, Any]:
    cloud_name = connections.get_effective_key(project_dir, "CLOUDINARY_CLOUD_NAME")
    cloud_preset = connections.get_effective_key(project_dir, "CLOUDINARY_UPLOAD_PRESET")
    imgbb_key = connections.get_effective_key(project_dir, "IMGBB_API_KEY")
    webhook_url = connections.get_effective_key(project_dir, "IMAGE_UPLOAD_WEBHOOK_URL")

    cloudinary_ready = bool(cloud_name and cloud_preset)
    imgbb_ready = bool(imgbb_key)
    webhook_ready = bool(webhook_url and _is_public_url(webhook_url, require_https=True)[0])

    active_provider = ""
    if cloudinary_ready:
        active_provider = "cloudinary"
    elif imgbb_ready:
        active_provider = "imgbb"
    elif webhook_ready:
        active_provider = "webhook"

    label_map = {
        "cloudinary": f"🟢 Cloudinary 圖床就緒（{cloud_name}）",
        "imgbb": "🟢 imgbb 圖床就緒",
        "webhook": "🟢 自訂 HTTPS 上傳端點就緒",
        "": "🟡 尚未設定公開圖床（請於連線中心填入 imgbb 或 Cloudinary）",
    }
    return {
        "ready": bool(active_provider),
        "active_provider": active_provider,
        "status_label": label_map[active_provider],
        "cloudinary": {
            "ready": cloudinary_ready,
            "cloud_name": cloud_name,
            "upload_preset": cloud_preset,
        },
        "imgbb": {
            "ready": imgbb_ready,
            "api_masked": connections.mask_secret(imgbb_key) if imgbb_key else "",
        },
        "webhook": {
            "ready": webhook_ready,
            "url_masked": connections.mask_secret(webhook_url) if webhook_url else "",
        },
    }


def _http_post_raw(url: str, data: bytes, content_type: str, timeout: int = 25) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=data,
        headers={
            "Content-Type": content_type,
            "User-Agent": "CosmosOS-MediaUploader/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read(2_000_000).decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            body = e.read(1200).decode("utf-8", errors="replace")
            detail = body[:240]
        except Exception:
            detail = str(e.reason)
        raise RuntimeError(f"圖床 API HTTP {e.code}：{detail}")
    except Exception as e:
        raise RuntimeError(f"圖床上傳連線失敗：{e}")


def load_media_assets(assets_file: Path) -> list[dict[str, Any]]:
    with _MKT_LOCK:
        if not assets_file.exists():
            return []
        try:
            data = json.loads(assets_file.read_text(encoding="utf-8"))
            items = data.get("items") if isinstance(data, dict) else data
            return items if isinstance(items, list) else []
        except Exception:
            return []


def delete_media_asset(assets_file: Path, asset_id: str) -> bool:
    with _MKT_LOCK:
        items = load_media_assets(assets_file)
        new_items = [x for x in items if x.get("id") != asset_id]
        if len(new_items) == len(items):
            return False
        _atomic_write_private_json(assets_file, {"items": new_items})
        return True


def upload_image_base64(
    *,
    project_dir: Path,
    assets_file: Path,
    filename: str,
    data_base64: str,
    brand_name: str = "",
    note: str = "",
    now_tw_fn: Callable[[], datetime],
) -> dict[str, Any]:
    raw_b64 = str(data_base64 or "").strip()
    if "," in raw_b64 and raw_b64.lower().startswith("data:"):
        raw_b64 = raw_b64.split(",", 1)[1]
    if not raw_b64:
        raise ValueError("缺少圖片內容")
    try:
        raw_bytes = base64.b64decode(raw_b64, validate=True)
    except Exception:
        raise ValueError("圖片 Base64 編碼格式無效")

    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise ValueError(f"圖片大小 {len(raw_bytes) / (1024 * 1024):.1f} MB 超過上限（8 MB，對齊 Meta IG 官方限制）")

    magic = detect_image_magic(raw_bytes)
    if not magic:
        raise ValueError("僅支援真正的 PNG / JPG / WEBP / GIF 圖片檔（不支援 SVG 或其他非圖片格式）")
    mime_type, ext = magic

    clean_stem = re.sub(r"[^A-Za-z0-9_\-\u4e00-\u9fff]+", "_", Path(filename or "cosmos_card").stem).strip("_") or "cosmos_card"
    clean_name = f"{clean_stem[:48]}{ext}"

    status = get_image_host_status(project_dir)
    provider = status["active_provider"]
    if not provider:
        raise RuntimeError("尚未設定公開圖床（請點「🔑 設定圖床」填入 Cloudinary 或 imgbb 金鑰）")

    b64_clean = base64.b64encode(raw_bytes).decode("ascii")
    public_url = ""

    if provider == "cloudinary":
        cloud_name = connections.get_effective_key(project_dir, "CLOUDINARY_CLOUD_NAME")
        preset = connections.get_effective_key(project_dir, "CLOUDINARY_UPLOAD_PRESET")
        endpoint = f"https://api.cloudinary.com/v1_1/{urllib.parse.quote(cloud_name)}/image/upload"
        form = urllib.parse.urlencode({
            "file": f"data:{mime_type};base64,{b64_clean}",
            "upload_preset": preset,
        }).encode("utf-8")
        resp = _http_post_raw(endpoint, form, "application/x-www-form-urlencoded")
        public_url = str(resp.get("secure_url") or resp.get("url") or "").strip()

    elif provider == "imgbb":
        api_key = connections.get_effective_key(project_dir, "IMGBB_API_KEY")
        form = urllib.parse.urlencode({
            "key": api_key,
            "image": b64_clean,
            "name": clean_stem[:40],
        }).encode("utf-8")
        resp = _http_post_raw("https://api.imgbb.com/1/upload", form, "application/x-www-form-urlencoded")
        d = resp.get("data") or {}
        public_url = str(d.get("url") or d.get("display_url") or "").strip()

    elif provider == "webhook":
        webhook_url = connections.get_effective_key(project_dir, "IMAGE_UPLOAD_WEBHOOK_URL")
        ok_u, err_u = _is_public_url(webhook_url, require_https=True)
        if not ok_u:
            raise RuntimeError(f"自訂上傳端點不安全：{err_u}")
        body = json.dumps({
            "filename": clean_name,
            "mime_type": mime_type,
            "data_base64": b64_clean,
        }).encode("utf-8")
        resp = _http_post_raw(webhook_url, body, "application/json")
        public_url = str(resp.get("secure_url") or resp.get("url") or resp.get("image_url") or "").strip()

    if public_url.startswith("http://"):
        public_url = "https://" + public_url[7:]
    ok_pub, err_pub = _is_public_url(public_url, require_https=True)
    if not ok_pub:
        raise RuntimeError(f"圖床未回傳有效的公開 https:// 圖片連結（{err_pub}）")

    now_iso = now_tw_fn().strftime("%Y-%m-%d %H:%M:%S+08:00")
    rec = {
        "id": f"img_{int(now_tw_fn().timestamp() * 1000)}",
        "filename": clean_name,
        "mime_type": mime_type,
        "size_bytes": len(raw_bytes),
        "provider": provider,
        "url": public_url,
        "brand_name": str(brand_name or ""),
        "note": str(note or "").strip()[:120],
        "created_at": now_iso,
    }
    with _MKT_LOCK:
        items = load_media_assets(assets_file)
        items.insert(0, rec)
        _atomic_write_private_json(assets_file, {"items": items[:150]})
    return rec
