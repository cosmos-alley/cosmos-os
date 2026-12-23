#!/usr/bin/env python3
"""
Cosmos OS 選配橋接器：AlleyVerse (Ground Control) 雙模式連接器
- 模式 1：owner_direct（創辦人本機直連・免訂閱）
  僅當本機私密 cosmos.config.json（已列 .gitignore）配置了擁有者專屬的
  project_id + workspace_id + expected_email（或顯式 mode="owner_direct"）時啟用；
  透過本機 Firebase CLI OAuth 憑證直連 Firestore，創辦人本人完全免付費、免金鑰。
- 模式 2：cloud_subscription（公開版付費訂閱解鎖・預設）
  一般使用者在 alleyverse.com 訂閱 Pro 方案後，於「🔑 連線與金鑰中心」貼上專屬的
  ALLEYVERSE_BRIDGE_TOKEN（avk_...，僅存 chmod 600 .env）。
  所有同步與寫入皆經由 AlleyVerse 雲端 Cloud Function（cosmosBridge）伺服器端即時驗權，
  即使修改開源版本地程式碼也無法繞過付費牆。
"""

from __future__ import annotations

import ipaddress
import json
import os
import random
import re
import shutil
import string
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

TW_TZ = timezone(timedelta(hours=8))
DONE_STATUSES = {"done", "完成", "closed", "已完成", "archived"}
FIREBASE_CONFIG_PATH = Path.home() / ".config" / "configstore" / "firebase-tools.json"
DEFAULT_BRIDGE_URL = "https://asia-east1-project-hub-3a82e.cloudfunctions.net/cosmosBridge"
DEFAULT_SUBSCRIBE_URL = "https://alleyverse.com"


def _now_iso() -> str:
    return datetime.now(TW_TZ).strftime("%Y-%m-%d %H:%M:%S+08:00")


def _utc_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _read_env_value(project_dir: Path | None, key: str) -> str:
    val = os.environ.get(key, "").strip()
    if val:
        return val
    if not project_dir:
        return ""
    env_path = project_dir / ".env"
    if not env_path.exists() or not env_path.is_file():
        return ""
    try:
        for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            k = k.strip()
            if k.startswith("export "):
                k = k[7:].strip()
            if k == key:
                return v.strip().strip("\"'")
    except Exception:
        pass
    return ""


def _validate_public_https_url(url: str) -> tuple[bool, str]:
    s = (url or "").strip()
    if not s:
        return False, "缺少雲端橋接網址"
    parsed = urllib.parse.urlparse(s)
    if (parsed.scheme or "").lower() != "https":
        return False, "雲端橋接網址必須使用 https://"
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return False, "雲端橋接網址不可指向本機或內網位址"
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            return False, "雲端橋接網址不可指向私有或本機 IP"
    except ValueError:
        pass
    return True, ""


def get_av_config(config: dict[str, Any]) -> dict[str, Any]:
    raw = (config.get("integrations") or {}).get("alleyverse") or {}
    enabled = bool(raw.get("enabled", False))
    project_id = str(raw.get("project_id", "")).strip()
    workspace_id = str(raw.get("workspace_id", "")).strip()
    expected_email = str(raw.get("expected_email", "")).strip().lower()
    raw_mode = str(raw.get("mode", "")).strip().lower()

    # Auto-detect owner_direct for existing founder local configs (backward compatible!)
    if raw_mode in ("owner_direct", "cloud_subscription"):
        mode = raw_mode
    elif enabled and project_id and workspace_id and expected_email:
        mode = "owner_direct"
    else:
        mode = "cloud_subscription"

    return {
        "enabled": enabled,
        "mode": mode,
        "project_id": project_id,
        "workspace_id": workspace_id,
        "expected_email": expected_email,
        "app_url": str(raw.get("app_url") or "https://alleyverse.com").strip(),
        "bridge_url": str(raw.get("bridge_url") or DEFAULT_BRIDGE_URL).strip(),
        "subscribe_url": str(raw.get("subscribe_url") or DEFAULT_SUBSCRIBE_URL).strip(),
    }


def _read_firebase_cli_auth() -> tuple[str, str, int]:
    """Return (access_token, email, expires_at_ms) from firebase-tools.json or env."""
    env_tok = os.environ.get("FIREBASE_ACCESS_TOKEN", "").strip()
    if env_tok:
        return env_tok, os.environ.get("FIREBASE_USER_EMAIL", "").strip().lower(), int(time.time() * 1000) + 3600_000
    try:
        if not FIREBASE_CONFIG_PATH.exists():
            return "", "", 0
        data = json.loads(FIREBASE_CONFIG_PATH.read_text(encoding="utf-8"))
        toks = data.get("tokens") or {}
        user = data.get("user") or {}
        return (
            str(toks.get("access_token", "")),
            str(user.get("email", "")).strip().lower(),
            int(toks.get("expires_at", 0) or 0),
        )
    except Exception:
        return "", "", 0


def _try_refresh_firebase_token() -> None:
    """Invoke firebase CLI read-only command to trigger its built-in OAuth refresh."""
    fb = shutil.which("firebase") or ("/opt/homebrew/bin/firebase" if Path("/opt/homebrew/bin/firebase").exists() else "")
    if not fb:
        return
    try:
        subprocess.run(
            [fb, "projects:list", "--json"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=12,
        )
    except Exception:
        pass


def get_valid_auth(av_cfg: dict[str, Any], require_email_match: bool = True) -> tuple[bool, str, str]:
    """Owner-direct Firebase CLI auth check (Founder free channel)."""
    if not av_cfg["enabled"]:
        return False, "AlleyVerse 橋接器目前未啟用", ""
    if not av_cfg["project_id"] or not av_cfg["workspace_id"]:
        return False, "AlleyVerse 缺少 project_id 或 workspace_id 設定", ""

    tok, email, exp_ms = _read_firebase_cli_auth()
    now_ms = int(time.time() * 1000)
    if (not tok or (exp_ms and exp_ms < now_ms + 60_000)) and not os.environ.get("FIREBASE_ACCESS_TOKEN"):
        _try_refresh_firebase_token()
        tok, email, exp_ms = _read_firebase_cli_auth()

    if not tok:
        return False, "找不到本機 Firebase 登入憑證（請先在終端機執行 firebase login）", email

    expected = av_cfg.get("expected_email", "")
    if require_email_match and expected and email and email != expected:
        return False, f"安全攔截：本機 Firebase 帳號為 {email}，與設定的 {expected} 不符，已中止操作", email

    return True, tok, email


# ================= CLOUD SUBSCRIPTION BRIDGE CLIENT =================

def _call_cloud_bridge(bridge_url: str, token: str, payload: dict[str, Any], timeout: int = 18) -> tuple[int, dict[str, Any]]:
    ok_u, err_u = _validate_public_https_url(bridge_url)
    if not ok_u:
        return 400, {"ok": False, "error": err_u}
    req = urllib.request.Request(
        bridge_url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "CosmosOS-AlleyVerseBridge/2.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = json.loads(resp.read(2_000_000).decode("utf-8", errors="replace"))
            return int(getattr(resp, "status", 200)), body
    except urllib.error.HTTPError as e:
        raw = ""
        try:
            raw = e.read(4000).decode("utf-8", errors="replace")
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return int(e.code), parsed
        except Exception:
            pass
        return int(e.code), {
            "ok": False,
            "subscription_required": int(e.code) in (401, 402),
            "error": f"AlleyVerse 雲端橋接 HTTP {e.code}：{raw[:180] or e.reason}",
        }
    except Exception as e:
        return 503, {"ok": False, "error": f"無法連線 AlleyVerse 雲端橋接服務：{e}"}


# ================= FIRESTORE REST VALUE CODEC (OWNER DIRECT) =================

def from_fs_value(v: Any) -> Any:
    if not isinstance(v, dict):
        return v
    if "nullValue" in v:
        return None
    if "booleanValue" in v:
        return bool(v["booleanValue"])
    if "integerValue" in v:
        return int(v["integerValue"])
    if "doubleValue" in v:
        return float(v["doubleValue"])
    if "stringValue" in v:
        return str(v["stringValue"])
    if "timestampValue" in v:
        return str(v["timestampValue"])
    if "arrayValue" in v:
        vals = (v["arrayValue"] or {}).get("values") or []
        return [from_fs_value(item) for item in vals]
    if "mapValue" in v:
        fields = (v["mapValue"] or {}).get("fields") or {}
        return {k: from_fs_value(val) for k, val in fields.items()}
    return v


def to_fs_value(val: Any) -> dict[str, Any]:
    if val is None:
        return {"nullValue": None}
    if isinstance(val, bool):
        return {"booleanValue": val}
    if isinstance(val, int):
        return {"integerValue": str(val)}
    if isinstance(val, float):
        return {"doubleValue": val}
    if isinstance(val, str):
        return {"stringValue": val}
    if isinstance(val, list):
        return {"arrayValue": {"values": [to_fs_value(x) for x in val]}}
    if isinstance(val, dict):
        return {"mapValue": {"fields": {str(k): to_fs_value(v) for k, v in val.items()}}}
    return {"stringValue": str(val)}


def _doc_url(av_cfg: dict[str, Any]) -> str:
    return (
        f"https://firestore.googleapis.com/v1/projects/{av_cfg['project_id']}"
        f"/databases/(default)/documents/workspaces/{av_cfg['workspace_id']}/data/main"
    )


def _fetch_main_doc(av_cfg: dict[str, Any], token: str) -> dict[str, Any]:
    req = urllib.request.Request(
        _doc_url(av_cfg),
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        raw = json.loads(resp.read().decode("utf-8"))
    fields = raw.get("fields") or {}
    return {k: from_fs_value(v) for k, v in fields.items()}


def load_cache(cache_path: Path) -> dict[str, Any]:
    if not cache_path.exists():
        return {"synced_at": "", "clients": [], "tasks": [], "content_count": 0, "recent_content": []}
    try:
        return json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception:
        return {"synced_at": "", "clients": [], "tasks": [], "content_count": 0, "recent_content": []}


def _write_cache(cache_path: Path, snapshot: dict[str, Any]) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = cache_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, cache_path)
    try:
        os.chmod(cache_path, 0o600)
    except Exception:
        pass


def get_status(config: dict[str, Any], cache_path: Path, project_dir: Path | None = None) -> dict[str, Any]:
    av = get_av_config(config)
    cache = load_cache(cache_path)

    if av["mode"] == "owner_direct":
        tok, email, _ = _read_firebase_cli_auth()
        return {
            "enabled": av["enabled"],
            "mode": "owner_direct",
            "unlocked": bool(av["enabled"]),
            "subscription_required": False,
            "plan": "founder",
            "expires_at": None,
            "project_id": av["project_id"],
            "workspace_id": av["workspace_id"],
            "app_url": av["app_url"],
            "subscribe_url": av["subscribe_url"],
            "auth_ready": bool(tok),
            "auth_email": email,
            "token_configured": False,
            "synced_at": cache.get("synced_at", ""),
            "clients_count": len(cache.get("clients", [])),
            "tasks_count": len(cache.get("tasks", [])),
            "content_count": int(cache.get("content_count", 0)),
            "clients": cache.get("clients", []),
            "tasks": cache.get("tasks", []),
            "recent_content": cache.get("recent_content", []),
        }

    # Cloud subscription mode (public open-source default)
    bridge_tok = _read_env_value(project_dir, "ALLEYVERSE_BRIDGE_TOKEN")
    plan = str(cache.get("plan") or ("pro" if bridge_tok else "free"))
    unlocked = bool(bridge_tok) and cache.get("subscription_active", True) is not False
    ws_id = str(cache.get("workspace_id") or av["workspace_id"] or "")
    return {
        "enabled": unlocked,
        "mode": "cloud_subscription",
        "unlocked": unlocked,
        "subscription_required": not unlocked,
        "plan": plan if unlocked else "free",
        "expires_at": cache.get("expires_at"),
        "project_id": "",
        "workspace_id": ws_id,
        "workspace_name": cache.get("workspace_name", ""),
        "app_url": av["app_url"],
        "subscribe_url": av["subscribe_url"],
        "auth_ready": unlocked,
        "auth_email": cache.get("auth_email", ""),
        "token_configured": bool(bridge_tok),
        "synced_at": cache.get("synced_at", ""),
        "clients_count": len(cache.get("clients", [])),
        "tasks_count": len(cache.get("tasks", [])),
        "content_count": int(cache.get("content_count", 0)),
        "clients": cache.get("clients", []) if unlocked else [],
        "tasks": cache.get("tasks", []) if unlocked else [],
        "recent_content": cache.get("recent_content", []) if unlocked else [],
    }


def verify_subscription(config: dict[str, Any], cache_path: Path, project_dir: Path | None = None) -> dict[str, Any]:
    """Verify AlleyVerse Pro subscription token directly against AlleyVerse Cloud Function."""
    av = get_av_config(config)
    if av["mode"] == "owner_direct":
        ok, tok_or_err, email = get_valid_auth(av, require_email_match=True)
        if not ok:
            return {"ok": False, "error": tok_or_err}
        return {"ok": True, "mode": "owner_direct", "plan": "founder", "email": email, "workspace_id": av["workspace_id"]}

    token = _read_env_value(project_dir, "ALLEYVERSE_BRIDGE_TOKEN")
    if not token:
        return {
            "ok": False,
            "subscription_required": True,
            "subscribe_url": av["subscribe_url"],
            "error": "此功能為 AlleyVerse Pro 訂閱解鎖項目。訂閱後請將專屬金鑰（avk_...）貼入連線中心即可開通。",
        }

    code, body = _call_cloud_bridge(av["bridge_url"], token, {"action": "status"})
    cache = load_cache(cache_path)
    if code == 200 and body.get("ok"):
        cache.update({
            "subscription_active": True,
            "plan": body.get("plan", "pro"),
            "expires_at": body.get("expires_at"),
            "workspace_id": body.get("workspace_id", ""),
            "workspace_name": body.get("workspace_name", ""),
            "auth_email": body.get("email", ""),
        })
        _write_cache(cache_path, cache)
        return {"ok": True, "mode": "cloud_subscription", **body}

    if code in (401, 402, 403):
        cache["subscription_active"] = False
        cache["plan"] = "free"
        _write_cache(cache_path, cache)

    return {
        "ok": False,
        "status_code": code,
        "subscription_required": bool(body.get("subscription_required") or code in (401, 402)),
        "subscribe_url": av["subscribe_url"],
        "error": body.get("error") or f"訂閱驗證未通過（HTTP {code}）",
    }


def pull_workspace(config: dict[str, Any], cache_path: Path, project_dir: Path | None = None) -> dict[str, Any]:
    av = get_av_config(config)

    if av["mode"] == "cloud_subscription":
        token = _read_env_value(project_dir, "ALLEYVERSE_BRIDGE_TOKEN")
        if not token:
            return {
                "ok": False,
                "subscription_required": True,
                "subscribe_url": av["subscribe_url"],
                "error": "AlleyVerse 雲端同步為 Pro 訂閱解鎖功能，請先訂閱並於連線中心貼上專屬金鑰（avk_...）。",
            }
        code, body = _call_cloud_bridge(av["bridge_url"], token, {"action": "pull"})
        if code != 200 or not body.get("ok"):
            if code in (401, 402, 403):
                c = load_cache(cache_path)
                c["subscription_active"] = False
                c["plan"] = "free"
                _write_cache(cache_path, c)
            return {
                "ok": False,
                "status_code": code,
                "subscription_required": bool(body.get("subscription_required") or code in (401, 402)),
                "subscribe_url": av["subscribe_url"],
                "error": body.get("error") or f"雲端同步失敗（HTTP {code}）",
            }
        snapshot = {
            "subscription_active": True,
            "plan": body.get("plan", "pro"),
            "expires_at": body.get("expires_at"),
            "synced_at": _now_iso(),
            "workspace_id": body.get("workspace_id", ""),
            "auth_email": body.get("auth_email", ""),
            "clients": body.get("clients") or [],
            "tasks": body.get("tasks") or [],
            "content_count": int(body.get("content_count") or 0),
            "recent_content": body.get("recent_content") or [],
        }
        _write_cache(cache_path, snapshot)
        return {"ok": True, **snapshot}

    # Owner direct mode (Founder free local Firestore channel)
    ok, tok_or_err, email = get_valid_auth(av, require_email_match=True)
    if not ok:
        return {"ok": False, "error": tok_or_err}

    try:
        doc = _fetch_main_doc(av, tok_or_err)
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": f"Firestore HTTP {e.code}（若為 401 請在終端機重跑 firebase login）"}
    except Exception as e:
        return {"ok": False, "error": f"無法連線 AlleyVerse：{e}"}

    raw_clients = doc.get("clients") or []
    clients = []
    client_name_map: dict[str, str] = {}
    for c in raw_clients:
        if not isinstance(c, dict):
            continue
        cid = str(c.get("id") or "")
        cname = str(c.get("name") or "未命名客戶").strip()
        if cid:
            client_name_map[cid] = cname
        projects = [str(p).strip() for p in (c.get("projects") or []) if isinstance(p, str) and p.strip()]
        clients.append({
            "id": cid or re.sub(r"[^\w\u4e00-\u9fff]+", "-", cname).strip("-").lower(),
            "name": cname,
            "color": str(c.get("color") or "#2D5A3D"),
            "projects": projects,
        })

    raw_tasks = doc.get("tasks") or []
    tasks = []
    for t in raw_tasks:
        if not isinstance(t, dict):
            continue
        st = str(t.get("status") or "").lower()
        if st in DONE_STATUSES:
            continue
        tasks.append({
            "id": str(t.get("id") or ""),
            "title": str(t.get("title") or "（未命名任務）"),
            "client_id": str(t.get("clientId") or ""),
            "client_name": client_name_map.get(str(t.get("clientId") or ""), ""),
            "project": str(t.get("project") or ""),
            "status": str(t.get("status") or ""),
            "priority": str(t.get("priority") or ""),
            "deadline": str(t.get("deadline") or ""),
        })
    tasks.sort(key=lambda x: x["deadline"] or "9999-99-99")

    raw_content = doc.get("contentItems") or []
    recent_content = []
    for it in reversed(raw_content[-12:]):
        if not isinstance(it, dict):
            continue
        recent_content.append({
            "id": str(it.get("id") or ""),
            "title": str(it.get("title") or "（無標題）"),
            "pillar": str(it.get("pillar") or ""),
            "status": str(it.get("status") or "idea"),
            "publishDate": str(it.get("publishDate") or ""),
            "platforms": list(it.get("platforms") or []),
        })

    snapshot = {
        "subscription_active": True,
        "plan": "founder",
        "synced_at": _now_iso(),
        "workspace_id": av["workspace_id"],
        "auth_email": email,
        "clients": clients,
        "tasks": tasks[:20],
        "content_count": len(raw_content),
        "recent_content": recent_content,
    }
    _write_cache(cache_path, snapshot)
    return {"ok": True, **snapshot}


def push_content_item(
    config: dict[str, Any],
    *,
    title: str,
    body_md: str,
    pillar: str = "",
    platforms: list[str] | None = None,
    status: str = "draft",
    publish_date: str = "",
    project_dir: Path | None = None,
) -> dict[str, Any]:
    """Safely append one content card to AlleyVerse contentItems (owner_direct OR cloud_subscription)."""
    av = get_av_config(config)

    if av["mode"] == "cloud_subscription":
        token = _read_env_value(project_dir, "ALLEYVERSE_BRIDGE_TOKEN")
        if not token:
            return {
                "ok": False,
                "subscription_required": True,
                "subscribe_url": av["subscribe_url"],
                "error": "推送內容到 AlleyVerse 看板為 Pro 訂閱解鎖功能，請先訂閱並貼上專屬金鑰（avk_...）。",
            }
        code, body = _call_cloud_bridge(av["bridge_url"], token, {
            "action": "push_content",
            "title": title,
            "body_md": body_md,
            "pillar": pillar,
            "platforms": platforms or ["Threads"],
            "status": status,
            "publish_date": publish_date,
        })
        if code != 200 or not body.get("ok"):
            return {
                "ok": False,
                "status_code": code,
                "subscription_required": bool(body.get("subscription_required") or code in (401, 402)),
                "subscribe_url": av["subscribe_url"],
                "error": body.get("error") or f"推送 AlleyVerse 失敗（HTTP {code}）",
            }
        return {"ok": True, **body}

    # Owner direct mode (Founder free local Firestore PATCH)
    ok, tok_or_err, email = get_valid_auth(av, require_email_match=True)
    if not ok:
        return {"ok": False, "error": tok_or_err}

    if status not in ("idea", "draft", "scheduled", "published"):
        status = "draft"
    plats = [str(p).strip() for p in (platforms or ["Threads"]) if str(p).strip()]

    try:
        doc = _fetch_main_doc(av, tok_or_err)
    except urllib.error.HTTPError as e:
        return {"ok": False, "error": f"讀取 AlleyVerse 失敗（HTTP {e.code}）"}
    except Exception as e:
        return {"ok": False, "error": f"無法連線 AlleyVerse：{e}"}

    existing = list(doc.get("contentItems") or [])
    rand3 = "".join(random.choices(string.ascii_lowercase + string.digits, k=3))
    new_id = f"ct{int(time.time() * 1000)}{rand3}"
    new_item = {
        "id": new_id,
        "createdAt": _utc_iso(),
        "title": title.strip()[:120] or "Cosmos OS 產出草稿",
        "pillar": pillar.strip(),
        "status": status,
        "publishDate": publish_date.strip(),
        "note": body_md.strip()[:40000],
        "images": [],
        "versions": [{"platform": p, "status": "待發布", "date": publish_date.strip(), "url": ""} for p in plats],
        "platforms": plats,
    }
    existing.append(new_item)

    patch_url = _doc_url(av) + "?updateMask.fieldPaths=contentItems"
    payload = {"fields": {"contentItems": to_fs_value(existing)}}
    req = urllib.request.Request(
        patch_url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {tok_or_err}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="PATCH",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            _ = resp.read()
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", errors="replace")[:250]
        except Exception:
            pass
        return {"ok": False, "error": f"寫入 AlleyVerse 失敗（HTTP {e.code}）：{detail}"}
    except Exception as e:
        return {"ok": False, "error": f"寫入 AlleyVerse 失敗：{e}"}

    return {
        "ok": True,
        "item_id": new_id,
        "title": new_item["title"],
        "status": status,
        "workspace_id": av["workspace_id"],
        "auth_email": email,
        "total_items": len(existing),
    }
