#!/usr/bin/env python3
"""
Cosmos OS 安全連線與金鑰管理中心（connections.py · 零外部依賴）
- 統一管理：Claude Code / Gemini (Google AI) / Codex (OpenAI) / OpenRouter・9router / Antigravity / AlleyVerse (Firebase) / n8n
- 安全設計：
  1. 所有 API Key 僅存於本機專案 `.env`（已列入 .gitignore）並強制設為 chmod 600（僅本人可讀寫）
  2. API 查詢只回傳遮罩預覽（如 AIza••••1234），絕不將明文金鑰回傳給前端或寫入 state JSON
  3. 「一鍵啟動終端機登入」採用嚴格指令白名單（僅允許 claude / codex / firebase），杜絕任意指令注入
"""

from __future__ import annotations

import json
import os
import platform
import shutil
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

import runner
from connectors import alleyverse as av_connector

ALLOWED_SECRET_KEYS = {
    "GEMINI_API_KEY",
    "GEMINI_MODEL_PRO",
    "GEMINI_MODEL_FAST",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "OPENROUTER_API_KEY",
    "OPENROUTER_BASE_URL",
    "OPENROUTER_MODEL",
    "THREADS_USER_ID",
    "THREADS_ACCESS_TOKEN",
    "IG_BUSINESS_ACCOUNT_ID",
    "META_ACCESS_TOKEN",
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_UPLOAD_PRESET",
    "IMGBB_API_KEY",
    "IMAGE_UPLOAD_WEBHOOK_URL",
    "ALLEYVERSE_BRIDGE_TOKEN",
}

SECRET_MASK_KEYS = {
    "GEMINI_API_KEY",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "OPENROUTER_API_KEY",
    "THREADS_ACCESS_TOKEN",
    "META_ACCESS_TOKEN",
    "IMGBB_API_KEY",
    "IMAGE_UPLOAD_WEBHOOK_URL",
    "ALLEYVERSE_BRIDGE_TOKEN",
}

# Strict allowlist for one-click interactive CLI login (never accepts arbitrary user commands)
ALLOWED_LOGIN_COMMANDS: dict[str, tuple[str, list[str]]] = {
    "claude": ("claude", ["claude", "login"]),
    "gemini": ("gemini", ["gemini"]),
    "codex": ("codex", ["codex", "login"]),
    "firebase": ("firebase", ["firebase", "login"]),
}


def mask_secret(val: str) -> str:
    s = (val or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "••••" + s[-2:]
    return f"{s[:4]}••••{s[-4:]}"


def parse_env_file(env_path: Path) -> dict[str, str]:
    out: dict[str, str] = {}
    try:
        if not env_path.exists() or not env_path.is_file():
            return out
        raw = env_path.read_text(encoding="utf-8", errors="replace")
    except Exception:
        return out
    for line in raw.splitlines():
        s = line.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        k, v = s.split("=", 1)
        k = k.strip()
        if k.startswith("export "):
            k = k[7:].strip()
        val = v.strip().strip("\"'")
        if val.startswith("<YOUR_") or val == "your_api_key_here":
            continue
        out[k] = val
    return out


def upsert_env_values(env_path: Path, updates: dict[str, str]) -> list[str]:
    """Update only allowlisted keys in .env, preserving unrelated comments/lines, with chmod 600."""
    clean_updates: dict[str, str] = {}
    for k, v in updates.items():
        if k not in ALLOWED_SECRET_KEYS:
            continue
        val = str(v if v is not None else "").strip().replace("\n", "").replace("\r", "")
        # Ignore masked placeholder if frontend accidentally sends it back unchanged
        if "••••" in val:
            continue
        clean_updates[k] = val

    existing_lines: list[str] = []
    if env_path.exists() and env_path.is_file():
        existing_lines = env_path.read_text(encoding="utf-8", errors="replace").splitlines()
    else:
        existing_lines = [
            "# Cosmos OS 本機金鑰設定檔（已列入 .gitignore，僅限本機讀取）",
        ]

    written_keys: set[str] = set()
    new_lines: list[str] = []
    for line in existing_lines:
        s = line.strip()
        if s and not s.startswith("#") and "=" in s:
            raw_k = s.split("=", 1)[0].strip()
            k = raw_k[7:].strip() if raw_k.startswith("export ") else raw_k
            if k in clean_updates:
                written_keys.add(k)
                if clean_updates[k] != "":
                    new_lines.append(f"{k}={clean_updates[k]}")
                continue
        new_lines.append(line)

    for k, val in clean_updates.items():
        if k not in written_keys and val != "":
            new_lines.append(f"{k}={val}")

    tmp = env_path.with_suffix(".env.tmp")
    tmp.write_text("\n".join(new_lines).rstrip() + "\n", encoding="utf-8")
    try:
        os.chmod(tmp, 0o600)
    except Exception:
        pass
    os.replace(tmp, env_path)
    try:
        os.chmod(env_path, 0o600)
    except Exception:
        pass

    # Immediately refresh process env for non-empty updates (or remove if cleared)
    for k, val in clean_updates.items():
        if val:
            os.environ[k] = val
        elif k in os.environ:
            os.environ.pop(k, None)

    return sorted(clean_updates.keys())


def get_effective_key(project_dir: Path, key: str) -> str:
    env_map = parse_env_file(project_dir / ".env")
    if env_map.get(key):
        return env_map[key]
    if os.environ.get(key, "").strip():
        return os.environ[key].strip()
    sec_map = parse_env_file(Path.home() / ".secrets" / "local-tools.env")
    return sec_map.get(key, "")


def _find_cli(bin_name: str) -> str:
    for cand in (f"/opt/homebrew/bin/{bin_name}", f"/usr/local/bin/{bin_name}", bin_name):
        if Path(cand).exists():
            return cand
        found = shutil.which(cand)
        if found:
            return found
    return ""


def _check_antigravity_presence() -> dict[str, Any]:
    try:
        agy_dir = Path.home() / ".gemini" / "antigravity"
        agy_rules = Path.home() / ".gemini" / "config" / "AGENTS.md"
        agy_hooks = Path.home() / ".gemini" / "config" / "hooks.json"
        installed = agy_dir.exists() or agy_rules.exists()
        rules_ok = agy_rules.exists()
        hooks_ok = agy_hooks.exists()
    except Exception:
        installed, rules_ok, hooks_ok = False, False, False
    return {
        "installed": installed,
        "rules_synced": rules_ok,
        "hooks_enabled": hooks_ok,
        "status_label": "🟢 本機 Antigravity 已同步共用規則與 Skills" if installed else "⚪ 未偵測到本機 Antigravity 設定",
    }


def _check_local_port_9router(base_url: str) -> bool:
    if not base_url:
        return False
    try:
        url = base_url.rstrip("/") + "/models"
        req = urllib.request.Request(url, headers={"Accept": "application/json"}, method="GET")
        with urllib.request.urlopen(req, timeout=2) as resp:
            return resp.status < 500
    except Exception:
        return False


def get_connections_status(config: dict[str, Any], project_dir: Path, av_cache_path: Path) -> dict[str, Any]:
    engines = runner.detect_engines(config, project_dir)
    av_status = av_connector.get_status(config, av_cache_path, project_dir=project_dir)
    av_bridge_token = get_effective_key(project_dir, "ALLEYVERSE_BRIDGE_TOKEN")
    agy = _check_antigravity_presence()

    gemini_key = get_effective_key(project_dir, "GEMINI_API_KEY")
    anthropic_key = get_effective_key(project_dir, "ANTHROPIC_API_KEY")
    openai_key = get_effective_key(project_dir, "OPENAI_API_KEY")
    or_key = get_effective_key(project_dir, "OPENROUTER_API_KEY")
    or_url = get_effective_key(project_dir, "OPENROUTER_BASE_URL") or "https://openrouter.ai/api/v1"
    or_model = get_effective_key(project_dir, "OPENROUTER_MODEL") or "google/gemini-2.5-pro"

    th_uid = get_effective_key(project_dir, "THREADS_USER_ID")
    th_token = get_effective_key(project_dir, "THREADS_ACCESS_TOKEN")
    ig_id = get_effective_key(project_dir, "IG_BUSINESS_ACCOUNT_ID")
    meta_token = get_effective_key(project_dir, "META_ACCESS_TOKEN")
    cloud_name = get_effective_key(project_dir, "CLOUDINARY_CLOUD_NAME")
    cloud_preset = get_effective_key(project_dir, "CLOUDINARY_UPLOAD_PRESET")
    imgbb_key = get_effective_key(project_dir, "IMGBB_API_KEY")
    img_webhook = get_effective_key(project_dir, "IMAGE_UPLOAD_WEBHOOK_URL")
    img_host_ready = bool((cloud_name and cloud_preset) or imgbb_key or img_webhook)
    img_host_active = (
        "cloudinary" if (cloud_name and cloud_preset)
        else ("imgbb" if imgbb_key else ("webhook" if img_webhook else ""))
    )

    gemini_model_pro = get_effective_key(project_dir, "GEMINI_MODEL_PRO") or str(config.get("runner", {}).get("gemini_model_pro", "gemini-2.5-pro"))
    gemini_model_fast = get_effective_key(project_dir, "GEMINI_MODEL_FAST") or str(config.get("runner", {}).get("gemini_model_fast", "gemini-2.5-flash"))

    claude_cli_path = _find_cli("claude")
    gemini_cli_path = _find_cli("gemini")
    npx_cli_path = _find_cli("npx")
    gemini_oauth_ok = (Path.home() / ".gemini" / "oauth_creds.json").exists()
    codex_cli_path = _find_cli("codex")
    firebase_cli_path = _find_cli("firebase")

    return {
        "ok": True,
        "env_file": str(project_dir / ".env"),
        "env_exists": (project_dir / ".env").exists(),
        "providers": {
            "claude": {
                "name": "Claude Code / Anthropic",
                "cli_installed": bool(claude_cli_path),
                "cli_path": claude_cli_path,
                "api_configured": bool(anthropic_key),
                "api_masked": mask_secret(anthropic_key),
                "ready": bool(claude_cli_path or anthropic_key),
                "status_label": engines["claude"]["status_label"] if claude_cli_path else ("🟢 API Key 就緒" if anthropic_key else "⚪ 未安裝 CLI 也未設 Key"),
                "can_launch_login": bool(claude_cli_path),
            },
            "gemini": {
                "name": "Gemini / Google AI Studio",
                "cli_installed": bool(gemini_cli_path),
                "cli_path": gemini_cli_path,
                "oauth_ready": gemini_oauth_ok,
                "api_configured": bool(gemini_key),
                "api_masked": mask_secret(gemini_key),
                "model_pro": gemini_model_pro,
                "model_fast": gemini_model_fast,
                "ready": bool(gemini_key or gemini_oauth_ok),
                "status_label": (
                    f"🟢 API 就緒（{gemini_model_pro}）"
                    if gemini_key
                    else ("🟢 Gemini CLI Google 帳號已登入" if gemini_oauth_ok else "🟡 尚未登入或設定 GEMINI_API_KEY")
                ),
                "can_launch_login": bool(gemini_cli_path or npx_cli_path),
                "get_key_url": "https://aistudio.google.com/apikey",
            },
            "codex": {
                "name": "Codex / OpenAI",
                "cli_installed": bool(codex_cli_path),
                "cli_path": codex_cli_path,
                "api_configured": bool(openai_key),
                "api_masked": mask_secret(openai_key),
                "ready": bool(codex_cli_path or openai_key),
                "status_label": engines["codex"]["status_label"] if codex_cli_path else ("🟢 API Key 就緒" if openai_key else "⚪ 未安裝 CLI 也未設 Key"),
                "can_launch_login": bool(codex_cli_path),
            },
            "openrouter": {
                "name": "OpenRouter / 9router（通用閘道）",
                "api_configured": bool(or_key),
                "api_masked": mask_secret(or_key),
                "base_url": or_url,
                "model": or_model,
                "ready": bool(or_key or ("localhost" in or_url or "127.0.0.1" in or_url)),
                "status_label": f"🟢 已設定（{or_model}）" if or_key else "⚪ 選配（可接 OpenRouter 或本機 9router）",
            },
            "antigravity": {
                "name": "Antigravity（本機桌面代理）",
                **agy,
                "note": "Antigravity 透過共用的 AGENTS.md、HANDOFF.md 與 ~/.agents/skills/ 與 Cosmos OS 即時同步；若要在背景排程自動跑 Gemini，請在上方填入 GEMINI_API_KEY。",
            },
            "alleyverse": {
                "name": "AlleyVerse（雲端客戶與內容看板橋接）",
                "enabled": av_status["enabled"],
                "mode": av_status["mode"],
                "unlocked": av_status["unlocked"],
                "subscription_required": av_status["subscription_required"],
                "plan": av_status.get("plan", "free"),
                "expires_at": av_status.get("expires_at"),
                "subscribe_url": av_status.get("subscribe_url", "https://alleyverse.com"),
                "app_url": av_status.get("app_url", "https://alleyverse.com"),
                "workspace_id": av_status["workspace_id"],
                "workspace_name": av_status.get("workspace_name", ""),
                "project_id": av_status["project_id"],
                "cli_installed": bool(firebase_cli_path),
                "auth_ready": av_status["auth_ready"],
                "auth_email": av_status["auth_email"],
                "token_configured": bool(av_bridge_token),
                "token_masked": mask_secret(av_bridge_token),
                "synced_at": av_status["synced_at"],
                "clients_count": av_status["clients_count"],
                "can_launch_login": bool(firebase_cli_path) and av_status["mode"] == "owner_direct",
                "status_label": (
                    f"🟢 本機直連（{av_status['auth_email']}）"
                    if (av_status["mode"] == "owner_direct" and av_status["enabled"] and av_status["auth_ready"])
                    else (
                        "🟡 需執行 Firebase 登入"
                        if av_status["mode"] == "owner_direct"
                        else (
                            f"💎 Pro 訂閱已解鎖（{av_status.get('workspace_name') or av_status['workspace_id'] or '已連線'}）"
                            if av_status["unlocked"]
                            else "🔒 付費訂閱解鎖功能（輸入 AlleyVerse Pro 金鑰即可開通）"
                        )
                    )
                ),
            },
            "threads": {
                "name": "Threads 官方直發 API",
                "user_id": th_uid or "me",
                "api_configured": bool(th_token),
                "api_masked": mask_secret(th_token),
                "ready": bool(th_token),
                "status_label": (
                    f"🟢 已設定 Token（ID: {th_uid or 'me'}）"
                    if th_token
                    else "⚪ 尚未設定（填 Token 即可直發＋抓官方成效）"
                ),
            },
            "instagram": {
                "name": "Instagram Graph API（Meta 官方）",
                "account_id": ig_id,
                "api_configured": bool(meta_token),
                "api_masked": mask_secret(meta_token),
                "ready": bool(meta_token and ig_id),
                "status_label": (
                    f"🟢 已就緒（IG ID: {ig_id}）"
                    if (meta_token and ig_id)
                    else "⚪ 尚未設定（填 IG Business ID 與 Meta Token）"
                ),
            },
            "image_host": {
                "name": "公開圖床（本機圖片／Canva 匯出自動轉 HTTPS）",
                "active_provider": img_host_active,
                "cloud_name": cloud_name,
                "upload_preset": cloud_preset,
                "imgbb_configured": bool(imgbb_key),
                "imgbb_masked": mask_secret(imgbb_key),
                "webhook_configured": bool(img_webhook),
                "webhook_masked": mask_secret(img_webhook),
                "ready": img_host_ready,
                "status_label": (
                    f"🟢 Cloudinary 就緒（{cloud_name}）" if img_host_active == "cloudinary"
                    else ("🟢 imgbb 圖床就緒" if img_host_active == "imgbb"
                    else ("🟢 自訂 HTTPS Webhook 就緒" if img_host_active == "webhook"
                    else "⚪ 任選一組（推薦免費 imgbb 或 Cloudinary）即可一鍵上傳 IG/Threads 圖"))
                ),
            },
        },
    }


def launch_cli_login(provider: str) -> dict[str, Any]:
    """Open macOS Terminal with a strictly allowlisted interactive login command."""
    pid = (provider or "").strip().lower()
    if pid not in ALLOWED_LOGIN_COMMANDS:
        return {"ok": False, "error": f"不支援的登入項目：{pid}（僅支援 claude / gemini / codex / firebase）"}

    bin_name, argv = ALLOWED_LOGIN_COMMANDS[pid]
    bin_path = _find_cli(bin_name)
    if not bin_path and pid == "gemini":
        npx_path = _find_cli("npx")
        if npx_path:
            cmd_str = f"{npx_path} -y @google/gemini-cli"
        else:
            return {"ok": False, "error": "本機找不到 `gemini` 或 `npx`，請先安裝 Node.js 或 @google/gemini-cli。"}
    elif not bin_path:
        return {"ok": False, "error": f"本機找不到 `{bin_name}` 指令，請先安裝後再登入。"}
    else:
        cmd_str = (f"{bin_path} " + " ".join(argv[1:])).strip()
    if platform.system() == "Darwin":
        apple_script = (
            'tell application "Terminal"\n'
            "  activate\n"
            f'  do script "{cmd_str}"\n'
            "end tell"
        )
        try:
            subprocess.Popen(["osascript", "-e", apple_script], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return {
                "ok": True,
                "provider": pid,
                "command": cmd_str,
                "message": f"已在 macOS 終端機開啟 `{cmd_str}`，請在彈出的瀏覽器完成登入後，回到這裡點「↻ 重新整理狀態」！",
            }
        except Exception as e:
            return {"ok": False, "error": f"無法自動開啟終端機（{e}），請手動在終端機執行：`{cmd_str}`"}

    return {"ok": True, "provider": pid, "command": cmd_str, "message": f"請在終端機執行：`{cmd_str}` 完成登入。"}


def test_connection(provider: str, config: dict[str, Any], project_dir: Path, av_cache_path: Path) -> dict[str, Any]:
    pid = (provider or "").strip().lower()

    if pid == "gemini":
        key = get_effective_key(project_dir, "GEMINI_API_KEY")
        if not key:
            if (Path.home() / ".gemini" / "oauth_creds.json").exists():
                return {"ok": True, "message": "🟢 已偵測到 Gemini CLI Google OAuth 登入憑證！"}
            return {"ok": False, "error": "尚未完成 Gemini CLI 登入，也未設定 GEMINI_API_KEY。"}
        req = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/models?pageSize=3",
            headers={"x-goog-api-key": key, "Accept": "application/json"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                cnt = len(data.get("models") or [])
                return {"ok": True, "message": f"🟢 Gemini API 金鑰驗證成功（已讀到 {cnt}+ 個可用模型）！"}
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"Gemini API 驗證失敗（HTTP {e.code}），請檢查金鑰是否正確。"}
        except Exception as e:
            return {"ok": False, "error": f"無法連線 Gemini API：{e}"}

    if pid == "claude":
        bin_path = _find_cli("claude")
        if bin_path:
            try:
                p = subprocess.run([bin_path, "--version"], capture_output=True, text=True, timeout=6)
                ver = (p.stdout or p.stderr or "").strip()
                if p.returncode == 0:
                    return {"ok": True, "message": f"🟢 Claude Code CLI 就緒（{ver}）！"}
            except Exception as e:
                return {"ok": False, "error": f"Claude CLI 檢查失敗：{e}"}
        key = get_effective_key(project_dir, "ANTHROPIC_API_KEY")
        if key:
            return {"ok": True, "message": "🟢 已偵測到 ANTHROPIC_API_KEY（可作為 API 備援）。"}
        return {"ok": False, "error": "未找到 claude CLI，也未設定 ANTHROPIC_API_KEY。"}

    if pid == "codex":
        bin_path = _find_cli("codex")
        if bin_path:
            try:
                p = subprocess.run([bin_path, "--version"], capture_output=True, text=True, timeout=6)
                ver = (p.stdout or p.stderr or "").strip()
                if p.returncode == 0:
                    return {"ok": True, "message": f"🟢 Codex CLI 就緒（{ver}）！"}
            except Exception as e:
                return {"ok": False, "error": f"Codex CLI 檢查失敗：{e}"}
        key = get_effective_key(project_dir, "OPENAI_API_KEY")
        if key:
            return {"ok": True, "message": "🟢 已偵測到 OPENAI_API_KEY。"}
        return {"ok": False, "error": "未找到 codex CLI，也未設定 OPENAI_API_KEY。"}

    if pid == "openrouter":
        base_url = (get_effective_key(project_dir, "OPENROUTER_BASE_URL") or "https://openrouter.ai/api/v1").rstrip("/")
        key = get_effective_key(project_dir, "OPENROUTER_API_KEY")
        headers = {"Accept": "application/json"}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        req = urllib.request.Request(f"{base_url}/models", headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                return {"ok": True, "message": f"🟢 通用閘道連線成功（HTTP {resp.status} · {base_url}）！"}
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"閘道驗證失敗（HTTP {e.code}），請確認 API Key 與網址。"}
        except Exception as e:
            return {"ok": False, "error": f"無法連線閘道 {base_url}：{e}"}

    if pid == "alleyverse":
        res = av_connector.pull_workspace(config, av_cache_path, project_dir=project_dir)
        if res.get("ok"):
            plan_lbl = "本機直連" if res.get("plan") == "founder" else f"💎 {str(res.get('plan') or 'pro').upper()} 訂閱有效"
            return {
                "ok": True,
                "message": f"🟢 AlleyVerse 連線成功（{plan_lbl} · {res.get('auth_email') or '已驗證'} · 同步到 {len(res.get('clients', []))} 位客戶、{len(res.get('tasks', []))} 項任務）！",
            }
        return {
            "ok": False,
            "subscription_required": bool(res.get("subscription_required")),
            "subscribe_url": res.get("subscribe_url", ""),
            "error": res.get("error", "AlleyVerse 連線失敗"),
        }

    if pid == "threads":
        token = get_effective_key(project_dir, "THREADS_ACCESS_TOKEN")
        uid = get_effective_key(project_dir, "THREADS_USER_ID") or "me"
        if not token:
            return {"ok": False, "error": "尚未設定 THREADS_ACCESS_TOKEN。"}
        qs = urllib.parse.urlencode({"fields": "id,username", "access_token": token})
        req = urllib.request.Request(
            f"https://graph.threads.net/v1.0/{urllib.parse.quote(uid)}?{qs}",
            headers={"Accept": "application/json"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                handle = data.get("username") or data.get("id") or uid
                return {"ok": True, "message": f"🟢 Threads 官方 API 驗證成功（帳號：@{handle} · ID: {data.get('id', uid)}）！"}
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"Threads API 驗證失敗（HTTP {e.code}），請確認 Token 是否過期或權限不足。"}
        except Exception as e:
            return {"ok": False, "error": f"無法連線 Threads API：{e}"}

    if pid == "instagram":
        token = get_effective_key(project_dir, "META_ACCESS_TOKEN")
        ig_id = get_effective_key(project_dir, "IG_BUSINESS_ACCOUNT_ID")
        if not token or not ig_id:
            return {"ok": False, "error": "請同時填寫 IG_BUSINESS_ACCOUNT_ID 與 META_ACCESS_TOKEN。"}
        qs = urllib.parse.urlencode({"fields": "id,username", "access_token": token})
        req = urllib.request.Request(
            f"https://graph.facebook.com/v21.0/{urllib.parse.quote(ig_id)}?{qs}",
            headers={"Accept": "application/json"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                handle = data.get("username") or data.get("id") or ig_id
                return {"ok": True, "message": f"🟢 Instagram Graph API 驗證成功（帳號：@{handle}）！"}
        except urllib.error.HTTPError as e:
            return {"ok": False, "error": f"Instagram API 驗證失敗（HTTP {e.code}），請檢查 IG 專業帳號 ID 與 Token。"}
        except Exception as e:
            return {"ok": False, "error": f"無法連線 Meta Graph API：{e}"}

    return {"ok": False, "error": f"不支援測試的項目：{pid}"}
