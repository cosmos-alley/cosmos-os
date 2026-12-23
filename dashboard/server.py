#!/usr/bin/env python3
"""
Cosmos OS 本機後端伺服器（v2.0 · 零外部套件依賴）
- 綁定 127.0.0.1:8765（僅限本機存取，附 Origin CSRF 防護與安全路徑檢查）
- 設定檔驅動（cosmos.config.json，無寫死個人資料；便於朋友共用與 GitHub 開源）
- 狀態檔拆分為 office_state.json / finance_state.json / calendar_cache.json（自動無痛遷移舊版 hub_state.json）
- 內建本機真執行引擎（runner.py）：呼叫 Claude Code / Gemini API / Codex 實跑任務，回寫真實 Token 並把產出 Markdown 釘上拍板白板
- 動態掃描設定目錄下的所有 Skills（SKILL.md），不再寫死清單
"""

from __future__ import annotations

import csv
import io
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import calendar_sync
import chat_store
import connections
import crew
import custom_sops
import finance_calc
import marketing_tools
import outputs_catalog
import publisher
import runner
import skill_router
import sop_engine
import source_tools
import token_telemetry
from connectors import alleyverse as av_connector

TW_TZ = timezone(timedelta(hours=8))

DASHBOARD_DIR = Path(__file__).resolve().parent
PROJECT_DIR = DASHBOARD_DIR.parent
DATA_DIR = DASHBOARD_DIR / "data"
RUNS_DIR = DATA_DIR / "runs"
SOP_MEMORY_DIR = DATA_DIR / "sop_memory"
CUSTOM_SOPS_FILE = DATA_DIR / "custom_sops.json"
SOP_UPLOAD_DIR = DATA_DIR / "sop_uploads"
CHATS_DIR = DATA_DIR / "chats"
BRANDS_DIR = PROJECT_DIR / "brands"

CONFIG_FILE = PROJECT_DIR / "cosmos.config.json"
CONFIG_EXAMPLE_FILE = PROJECT_DIR / "cosmos.config.example.json"

LEGACY_STATE_FILE = DATA_DIR / "hub_state.json"
LEGACY_BACKUP_FILE = DATA_DIR / "hub_state.legacy.bak.json"
OFFICE_STATE_FILE = DATA_DIR / "office_state.json"
FINANCE_STATE_FILE = DATA_DIR / "finance_state.json"
CALENDAR_CACHE_FILE = DATA_DIR / "calendar_cache.json"
ALLEYVERSE_CACHE_FILE = DATA_DIR / "alleyverse_cache.json"

SUMMARY_MD_FILE = DATA_DIR / "hub_summary.md"
DISPATCH_QUEUE_FILE = DATA_DIR / "dispatch_queue.json"
TOKEN_USAGE_FILE = DATA_DIR / "token_usage.json"
CREW_FILE = DATA_DIR / "crew.json"
PUBLISH_QUEUE_FILE = DATA_DIR / "publish_queue.json"
UTM_LINKS_FILE = DATA_DIR / "utm_links.json"
MEDIA_ASSETS_FILE = DATA_DIR / "media_assets.json"

HOST = "127.0.0.1"
PORT = int(os.environ.get("COSMOS_DASHBOARD_PORT", "8765"))

_STATE_LOCK = threading.RLock()

# 短操作：整段「讀取 → 修改 → 存檔」都在同一把鎖內，兩個請求同時進來才不會互相蓋掉。
# 會連網或啟動 AI 的端點不可列入（會卡住所有人），那些在各自的存檔段落上鎖。
LOCKED_POST_PATHS = frozenset({
    "/api/state",
    "/api/home/command",
    "/api/runs/cancel",
    "/api/running-tasks",
    "/api/skills/assign",
    "/api/skills/dirs",
    "/api/brands",
    "/api/agent/task-reset",
    "/api/chat/archive",
    "/api/chat/restore",
    "/api/chat/clear",
    "/api/file/save",
    "/api/sops/custom",
    "/api/crew",
})

FINANCE_CATEGORIES = finance_calc.FINANCE_CATEGORIES

DEFAULT_CONFIG: dict[str, Any] = {
    "company_name": "Cosmos OS",
    "owner_name": "Founder",
    "timezone": "Asia/Taipei",
    "workspace_root": ".",
    "obsidian_summary_path": "",
    "skills_dirs": ["./skills", "~/.agents/skills"],
    "brand_profile_paths": ["./brand-profile.md"],
    "modules": {"office": True, "home": False, "calendar": False, "skills": True},
    "runner": {
        "enabled": True,
        "default_engine": "auto",
        "allow_fallback": True,
        "timeout_seconds": 300,
        "claude_bin": "claude",
        "codex_bin": "codex",
        "gemini_model_fast": "gemini-2.5-flash",
        "gemini_model_pro": "gemini-2.5-pro",
        "output_dir": "./dashboard/data/runs",
    },
    "agents": [
        {"id": "cosmo", "name": "Cosmo 總長", "dept": "👑 總長辦公室", "preferred_engine": "claude", "role_prompt": "你是個人公司總長，負責全局決策與跨部門派工。", "skills": []},
        {"id": "polaris", "name": "Polaris 策略", "dept": "🧭 策略情報部", "preferred_engine": "claude", "role_prompt": "你是策略企劃師，專門把文章與情報翻譯成品牌策略。", "skills": ["brand-intel-triage"]},
        {"id": "orion", "name": "Orion 情報", "dept": "🧭 策略情報部", "preferred_engine": "gemini", "role_prompt": "你是情報員，負責競品拆解、輿情與受眾調研。", "skills": []},
        {"id": "lyra", "name": "Lyra 寫手", "dept": "🎨 行銷內容部", "preferred_engine": "claude", "role_prompt": "你是文字內容寫手。", "skills": []},
        {"id": "vega", "name": "Vega 數據", "dept": "🎨 行銷內容部", "preferred_engine": "gemini", "role_prompt": "你是數據復盤與查證官。", "skills": []},
        {"id": "aura", "name": "Aura 視覺", "dept": "🎬 媒體製片部", "preferred_engine": "claude", "role_prompt": "你是視覺設計與簡報總監。", "skills": []},
        {"id": "nova", "name": "Nova 製片", "dept": "🎬 媒體製片部", "preferred_engine": "claude", "role_prompt": "你是影音、短影音與 AI 音樂 YouTube 製片人。", "skills": []},
        {"id": "juno", "name": "Juno 業務", "dept": "🤝 業務合作部", "preferred_engine": "claude", "role_prompt": "你是業務合作、KOL 與專案營運經理。", "skills": []},
        {"id": "atlas", "name": "Atlas 資訊", "dept": "💻 資訊工程部", "preferred_engine": "claude", "role_prompt": "你是技術架構、資安與轉換頁工程師。", "skills": []},
    ],
    "finance_defaults": {
        "accounts": [
            {"id": "main_bank", "name": "主要銀行", "role": "案款收款／儲蓄", "initial_balance": 0},
            {"id": "daily_bank", "name": "日常帳戶", "role": "日常消費／訂閱扣款", "initial_balance": 0},
            {"id": "cash", "name": "現金", "role": "零用小額支出", "initial_balance": 0},
        ],
        "monthly_budgets": {
            "餐飲": 10000,
            "訂閱項目": 3000,
            "工作成本": 3000,
            "生活採購": 4000,
            "交通": 2000,
            "娛樂": 2000,
            "其他": 2000,
        },
    },
}

SKILL_FRIENDLY_NAMES: dict[str, str] = {
    "brand-intel-triage": "情報轉品牌策略篩選器",
    "brand-positioning-checkup": "品牌定位健檢站",
    "brand-strategy-guide": "品牌全案策略指南",
    "revenue-target-setter": "商業目標制定工具",
    "resource-constraint-rescue": "山窮水盡救援工具",
    "social-account-positioning": "自媒體帳號定位工具",
    "copy-angle-generator": "文案切角產生器",
    "marketing-headline-generator": "行銷主張發想工具",
    "creative-repurposer": "素材一魚多吃變化器",
    "ai-image-prompt-generator": "生圖指令產生器",
    "visual-memorability-booster": "視覺印象強化器",
    "zh-tw-oral": "台灣口語去 AI 腔",
    "theo": "社群觸及教練 (theo)",
    "content-flow": "內容飛輪流程",
    "social-account-content-analyzer": "社群帳號與內容分析",
    "humanizer-zh-tw": "去 AI 味校對",
    "ai-verify": "發文前事實查證",
    "competitor-teardown": "競品拆解工具",
    "competitor-analysis-flow": "競品分析完整流程",
    "social-sentiment-analyzer": "社群輿情分析工具",
    "iris-seo": "SEO 內容策略",
    "influencer-social-strategy": "網紅合作佈局工具",
    "hello-nora": "行銷執行隊長 (hello-nora)",
    "landing-page-analyzer": "首頁與銷售頁分析",
    "vibe-security": "程式碼資安健檢",
    "seo-audit": "網站 SEO 健診",
    "elevenlabs-stt": "語音轉錄與字幕",
    "subtitle-proofread": "字幕同音錯字校稿",
    "script-breakdown": "爆款腳本拆解器",
    "hyperframes": "動態影片引擎 (HyperFrames)",
    "seedance-20": "Seedance 2.0 影音指令",
}

OFFICE_KEYS = (
    "todos",
    "approvals",
    "agent_tasks",
    "running_tasks",
    "n8n",
    "active_brand_id",
    "custom_brands",
    "skill_overrides",
    "custom_skill_dirs",
    "chat_sessions",
)
FINANCE_KEYS = ("accounts", "monthly_budgets", "subscriptions", "debts", "crypto", "finances", "shopping", "habits")


def load_config(*, custom_names: bool = True) -> dict[str, Any]:
    cfg = json.loads(json.dumps(DEFAULT_CONFIG))
    for path in (CONFIG_EXAMPLE_FILE, CONFIG_FILE):
        if path.exists():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                for k, v in loaded.items():
                    if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                        cfg[k].update(v)
                    else:
                        cfg[k] = v
            except Exception:
                pass
    if custom_names:
        crew.apply_names(cfg.get("agents") or [], crew.load(CREW_FILE))
    return cfg


def resolve_path(raw: str, base: Path = PROJECT_DIR) -> Path:
    p = Path(raw).expanduser()
    if not p.is_absolute():
        p = (base / p).resolve()
    return p.resolve()


def get_workspace_root(cfg: dict[str, Any] | None = None) -> Path:
    c = cfg or load_config()
    raw = str(c.get("workspace_root", ".")).strip() or "."
    return resolve_path(raw, PROJECT_DIR)


def get_obsidian_summary_path(cfg: dict[str, Any] | None = None) -> Path | None:
    c = cfg or load_config()
    raw = str(c.get("obsidian_summary_path", "")).strip()
    if not raw:
        return None
    return resolve_path(raw, PROJECT_DIR)


def get_runner_output_dir(cfg: dict[str, Any] | None = None) -> Path:
    c = cfg or load_config()
    raw = str(c.get("runner", {}).get("output_dir", "")).strip()
    if not raw:
        return RUNS_DIR
    return resolve_path(raw, PROJECT_DIR)


def _parse_output_frontmatter(fp: Path) -> tuple[dict[str, str], str]:
    return outputs_catalog.parse_output_frontmatter(fp)


def build_outputs_catalog(cfg: dict[str, Any], ws_root: Path) -> dict[str, Any]:
    return outputs_catalog.build_outputs_catalog(
        ws_root=ws_root,
        out_dir=get_runner_output_dir(cfg),
        data_dir=DATA_DIR,
        sop_memory_dir=SOP_MEMORY_DIR,
        runs_dir=RUNS_DIR,
        office_state=load_office_state(),
        tw_tz=TW_TZ,
    )


def get_allowed_roots(cfg: dict[str, Any] | None = None) -> list[Path]:
    c = cfg or load_config()
    roots = [
        get_workspace_root(c),
        PROJECT_DIR.resolve(),
        get_runner_output_dir(c),
        (Path.home() / "Downloads").resolve(),
    ]
    for raw_sd in c.get("skills_dirs") or []:
        try:
            roots.append(resolve_path(str(raw_sd), PROJECT_DIR))
        except Exception:
            pass
    # Deduplicate preserving order
    uniq: list[Path] = []
    for r in roots:
        if r not in uniq:
            uniq.append(r)
    return uniq


SENSITIVE_FILE_NAMES = {
    ".env",
    "cosmos.config.json",
    "cosmos.secrets.json",
    "firebase-tools.json",
    "id_rsa",
    "id_ed25519",
}
SENSITIVE_DIR_PARTS = {".git", ".ssh", ".secrets", ".gnupg", ".aws", ".kube"}
SENSITIVE_SUFFIXES = {".key", ".pem", ".p12", ".pfx", ".jks"}
STATIC_ALLOWED_EXTS = {
    ".html", ".js", ".css", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff2", ".woff"
}


def is_sensitive_file(rp: Path) -> bool:
    name_low = rp.name.lower()
    if name_low in SENSITIVE_FILE_NAMES or name_low.startswith(".env."):
        return True
    if rp.suffix.lower() in SENSITIVE_SUFFIXES:
        return True
    if any(part in SENSITIVE_DIR_PARTS for part in rp.parts):
        return True
    if ("secret" in name_low or "credential" in name_low) and name_low != "token_usage.json":
        return True
    return False


def is_path_allowed(rp: Path, cfg: dict[str, Any] | None = None) -> bool:
    if is_sensitive_file(rp):
        return False
    for root in get_allowed_roots(cfg):
        try:
            if rp.is_relative_to(root):
                return True
        except Exception:
            continue
    return False


def is_save_path_allowed(rp: Path, cfg: dict[str, Any] | None = None) -> bool:
    """Restrict direct browser file writes to outputs, published drafts, brand/SOP docs, and writable Obsidian folders."""
    if is_sensitive_file(rp):
        return False
    c = cfg or load_config()
    ws_root = get_workspace_root(c)
    writable_roots = [
        get_runner_output_dir(c).resolve(),
        (DATA_DIR / "published").resolve(),
        (DATA_DIR / "sop-memory").resolve(),
        SOP_MEMORY_DIR.resolve(),
    ]
    vault_root = (ws_root / "Obsidian Vault").resolve()
    vault_readonly = (vault_root / "01-素材庫").resolve()
    try:
        if rp.is_relative_to(vault_root):
            return not rp.is_relative_to(vault_readonly)
    except Exception:
        pass
    for root in writable_roots:
        try:
            if rp.is_relative_to(root):
                return True
        except Exception:
            continue
    # Allow editing explicit project SOP / brand profile Markdown docs only
    allowed_exact_docs = {
        (PROJECT_DIR / "MARKETING_SOP.md").resolve(),
        (PROJECT_DIR / "brand-profile.md").resolve(),
        (PROJECT_DIR / "brand-profile.example.md").resolve(),
    }
    for b in (c.get("brands") or []):
        for raw_bp in (b.get("profile_paths") or []):
            try:
                allowed_exact_docs.add(resolve_path(str(raw_bp), PROJECT_DIR))
            except Exception:
                pass
    if rp in allowed_exact_docs:
        return True
    return False


def now_tw() -> datetime:
    return datetime.now(TW_TZ)


def now_tw_iso() -> str:
    return now_tw().strftime("%Y-%m-%d %H:%M:%S+08:00")


def today_tw_str() -> str:
    return now_tw().strftime("%Y-%m-%d")


def current_month_prefix() -> str:
    return now_tw().strftime("%Y-%m")


def current_week_dates() -> list[str]:
    today = now_tw().date()
    monday = today - timedelta(days=today.weekday())
    return [(monday + timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)]


def _atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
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


def default_office_state() -> dict[str, Any]:
    return {
        "todos": [],
        "approvals": [],
        "agent_tasks": {},
        "running_tasks": [],
        "n8n": {"enabled": False, "webhook_url": ""},
        "active_brand_id": "",
        "custom_brands": [],
        "skill_overrides": {},
        "custom_skill_dirs": [],
        "chat_sessions": {},
    }


def get_brands_context(cfg: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], str, dict[str, Any]]:
    c = cfg or load_config()
    office = load_office_state()
    merged: list[dict[str, Any]] = []
    by_id: dict[str, dict[str, Any]] = {}

    base_brands = c.get("brands") or [
        {
            "id": "default",
            "name": c.get("company_name", "我的品牌"),
            "mode": "self",
            "color": "#B87B6F",
            "profile_paths": c.get("brand_profile_paths") or ["./brand-profile.md"],
            "voice_rule": "使用品牌自有口吻與自然台灣口語。",
            "pillars": ["實作紀錄", "方法心得", "觀點", "案例"],
        }
    ]
    for b in base_brands:
        if isinstance(b, dict) and b.get("id"):
            item = dict(b)
            item["source"] = "config"
            by_id[item["id"]] = item
            merged.append(item)

    for cb in office.get("custom_brands") or []:
        if isinstance(cb, dict) and cb.get("id"):
            bid = cb["id"]
            if bid in by_id:
                by_id[bid].update(cb)
            else:
                item = dict(cb)
                item.setdefault("source", "custom")
                by_id[bid] = item
                merged.append(item)

    active_id = str(office.get("active_brand_id") or c.get("active_brand_id") or (merged[0]["id"] if merged else "default"))
    active = by_id.get(active_id) or (merged[0] if merged else {"id": "default", "name": "預設品牌", "mode": "self", "color": "#B87B6F", "profile_paths": [], "voice_rule": "", "pillars": []})
    return merged, active["id"], active


def upsert_custom_brand(brand_data: dict[str, Any], brief_markdown: str | None = None) -> dict[str, Any]:
    with _STATE_LOCK:
        office = load_office_state()
        raw_name = str(brand_data.get("name", "")).strip()
        if not raw_name:
            raise ValueError("品牌／客戶名稱不可為空")
        raw_id = str(brand_data.get("id", "")).strip()
        if not raw_id:
            slug = re.sub(r"[^a-zA-Z0-9\u4e00-\u9fff_-]+", "-", raw_name).strip("-").lower()
            raw_id = f"brand-{slug[:24]}" if slug else f"brand-{int(now_tw().timestamp())}"
        # Partial updates (edit form, AlleyVerse sync) must not wipe fields they do not carry
        known, _, _ = get_brands_context()
        previous = next((b for b in known if b["id"] == raw_id), None)
        if previous:
            keep = ("mode", "color", "voice_rule", "pillars", "profile_paths", "projects", "source", "voice_skills", "skill_bindings")
            brand_data = {**{k: previous[k] for k in keep if k in previous}, **{k: v for k, v in brand_data.items() if v is not None}}
        mode = "self" if brand_data.get("mode") == "self" else "client"
        color = str(brand_data.get("color") or ("#B87B6F" if mode == "self" else "#2D5A3D"))
        voice_rule = str(brand_data.get("voice_rule") or (
            "套用自有品牌口吻與自然台灣口語。" if mode == "self" else "【接案客戶隔離】完全對齊客戶品牌調性，嚴禁套用個人創作者口吻。"
        ))
        pillars = brand_data.get("pillars")
        if isinstance(pillars, str):
            pillars = [x.strip() for x in pillars.split(",") if x.strip()]
        if not isinstance(pillars, list) or not pillars:
            pillars = ["產品賣點", "使用場景", "信任證據", "檔期活動"]

        BRANDS_DIR.mkdir(parents=True, exist_ok=True)
        safe_file_id = sop_engine.safe_brand_file_id(raw_id)
        brief_path = BRANDS_DIR / f"{safe_file_id}.md"
        if brief_markdown is not None:
            brief_path.write_text(brief_markdown.strip() + "\n", encoding="utf-8")
        elif not brief_path.exists() and not brand_data.get("profile_paths"):
            projects_note = ", ".join(brand_data.get("projects") or [])
            starter = (
                f"# {raw_name} — 品牌簡報（Client Brief）\n\n"
                f"- **類型**：{'自有品牌' if mode == 'self' else '接案客戶'}\n"
                + (f"- **進行中專案**：{projects_note}\n" if projects_note else "")
                + f"- **語氣鐵律**：{voice_rule}\n\n"
                f"## 目標客群與主力產品\n（請補充客戶產品、受眾痛點與禁語，AI 跑 SOP 時會自動帶入）\n"
            )
            brief_path.write_text(starter, encoding="utf-8")

        profile_paths = list(brand_data.get("profile_paths") or [f"./brands/{brief_path.name}"])
        entry = {
            "id": raw_id,
            "name": raw_name,
            "mode": mode,
            "color": color,
            "profile_paths": profile_paths,
            "voice_rule": voice_rule,
            "pillars": pillars,
            "projects": list(brand_data.get("projects") or []),
            "source": str(brand_data.get("source") or "custom"),
            "voice_skills": [str(x).strip()[:80] for x in (brand_data.get("voice_skills") or []) if str(x).strip()][:4],
        }
        if isinstance(brand_data.get("skill_bindings"), dict):
            entry["skill_bindings"] = brand_data["skill_bindings"]
        custom = list(office.get("custom_brands") or [])
        replaced = False
        for i, item in enumerate(custom):
            if item.get("id") == raw_id:
                custom[i] = entry
                replaced = True
                break
        if not replaced:
            custom.append(entry)
        office["custom_brands"] = custom
        if brand_data.get("set_active", True):
            office["active_brand_id"] = raw_id
        save_office_state(office)
        return entry


def default_finance_state(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    c = cfg or load_config()
    fdef = c.get("finance_defaults", {})
    return {
        "accounts": json.loads(json.dumps(fdef.get("accounts", DEFAULT_CONFIG["finance_defaults"]["accounts"]))),
        "monthly_budgets": json.loads(json.dumps(fdef.get("monthly_budgets", DEFAULT_CONFIG["finance_defaults"]["monthly_budgets"]))),
        "subscriptions": [],
        "debts": [],
        "crypto": [],
        "finances": [],
        "shopping": {"wishlist": [], "bought": []},
        "habits": [
            {"id": "h_workout", "name": "運動 20 分鐘", "target_per_week": 3, "logs": []},
            {"id": "h_read", "name": "閱讀／輸入 20 分鐘", "target_per_week": 5, "logs": []},
        ],
    }


def default_calendar_state() -> dict[str, Any]:
    return {"ics_url": "", "ics_urls": [], "show_finance_dates": True, "last_synced": "", "cached_events": []}


def ensure_data_dir() -> None:
    with _STATE_LOCK:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        RUNS_DIR.mkdir(parents=True, exist_ok=True)

        # Only a brand-new install is asked to pick a starting point; existing users keep every SOP visible
        if not CUSTOM_SOPS_FILE.exists():
            existing_user = OFFICE_STATE_FILE.exists() or LEGACY_STATE_FILE.exists()
            _atomic_write_json(CUSTOM_SOPS_FILE, custom_sops.empty_data("all" if existing_user else ""))

        # Seamless one-time migration from legacy monolithic hub_state.json -> split state files
        if LEGACY_STATE_FILE.exists() and not OFFICE_STATE_FILE.exists():
            try:
                legacy = json.loads(LEGACY_STATE_FILE.read_text(encoding="utf-8"))
                office = default_office_state()
                for k in OFFICE_KEYS:
                    if k in legacy:
                        office[k] = legacy[k]
                finance = default_finance_state()
                for k in FINANCE_KEYS:
                    if k in legacy:
                        finance[k] = legacy[k]
                cal = legacy.get("calendar") or default_calendar_state()
                _atomic_write_json(OFFICE_STATE_FILE, office)
                _atomic_write_json(FINANCE_STATE_FILE, finance)
                _atomic_write_json(CALENDAR_CACHE_FILE, cal)
                if not LEGACY_BACKUP_FILE.exists():
                    shutil.copy2(LEGACY_STATE_FILE, LEGACY_BACKUP_FILE)
            except Exception:
                pass

        if not OFFICE_STATE_FILE.exists():
            _atomic_write_json(OFFICE_STATE_FILE, default_office_state())
        if not FINANCE_STATE_FILE.exists():
            _atomic_write_json(FINANCE_STATE_FILE, default_finance_state())
        if not CALENDAR_CACHE_FILE.exists():
            _atomic_write_json(CALENDAR_CACHE_FILE, default_calendar_state())
        if not DISPATCH_QUEUE_FILE.exists():
            DISPATCH_QUEUE_FILE.write_text("[]\n", encoding="utf-8")


def _load_json_safe(path: Path, fallback: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return json.loads(json.dumps(fallback))


def _agent_chat_path(agent_id: str) -> Path:
    return chat_store.agent_chat_path(CHATS_DIR, agent_id)


def _new_chat_thread(title: str = "目前對話") -> dict[str, Any]:
    return chat_store.new_chat_thread(now_tw, title)


def _normalize_chat_msg(m: dict[str, Any], fallback_date: str) -> dict[str, Any]:
    return chat_store.normalize_chat_msg(m, fallback_date)


def load_agent_chat(agent_id: str) -> dict[str, Any]:
    return chat_store.load_agent_chat(
        chats_dir=CHATS_DIR,
        agent_id=agent_id,
        lock=_STATE_LOCK,
        now_tw_fn=now_tw,
        load_office_fn=load_office_state,
        atomic_write_fn=_atomic_write_json,
    )


def save_agent_chat(agent_id: str, data: dict[str, Any]) -> None:
    chat_store.save_agent_chat(
        chats_dir=CHATS_DIR,
        agent_id=agent_id,
        data=data,
        lock=_STATE_LOCK,
        now_tw_fn=now_tw,
        atomic_write_fn=_atomic_write_json,
    )


def build_chat_payload(agent_id: str, data: dict[str, Any]) -> dict[str, Any]:
    return chat_store.build_chat_payload(agent_id, data, now_tw)


def load_office_state() -> dict[str, Any]:
    ensure_data_dir()
    with _STATE_LOCK:
        data = _load_json_safe(OFFICE_STATE_FILE, default_office_state())
        for k, v in default_office_state().items():
            data.setdefault(k, json.loads(json.dumps(v)))
        return data


def load_finance_state() -> dict[str, Any]:
    ensure_data_dir()
    with _STATE_LOCK:
        defs = default_finance_state()
        data = _load_json_safe(FINANCE_STATE_FILE, defs)
        for k, v in defs.items():
            data.setdefault(k, json.loads(json.dumps(v)))
        yr = now_tw().strftime("%Y")
        first_acc = data["accounts"][0]["id"] if data.get("accounts") else "main_bank"
        second_acc = data["accounts"][1]["id"] if len(data.get("accounts", [])) > 1 else first_acc
        for f in data.get("finances", []):
            f.setdefault("category", "案款收入" if f.get("type") == "inc" else "其他")
            f.setdefault("account", first_acc if f.get("type") == "inc" else second_acc)
            d = str(f.get("date", ""))
            if re.match(r"^\d{2}/\d{2}$", d):
                f["date"] = f"{yr}-{d.replace('/', '-')}"
        return data


def load_calendar_state() -> dict[str, Any]:
    ensure_data_dir()
    with _STATE_LOCK:
        defs = default_calendar_state()
        data = _load_json_safe(CALENDAR_CACHE_FILE, defs)
        for k, v in defs.items():
            data.setdefault(k, json.loads(json.dumps(v)))
        return data


def load_state(include_calendar: bool = False) -> dict[str, Any]:
    with _STATE_LOCK:
        merged: dict[str, Any] = {}
        merged.update(load_office_state())
        merged.update(load_finance_state())
        if include_calendar:
            merged["calendar"] = load_calendar_state()
        return merged


def save_office_state(office: dict[str, Any]) -> None:
    with _STATE_LOCK:
        _atomic_write_json(OFFICE_STATE_FILE, office)
        write_summary_files(load_state(), load_dispatch_queue())


def save_finance_state(finance: dict[str, Any]) -> None:
    with _STATE_LOCK:
        _atomic_write_json(FINANCE_STATE_FILE, finance)
        write_summary_files(load_state(), load_dispatch_queue())


def save_calendar_state(cal: dict[str, Any]) -> None:
    with _STATE_LOCK:
        _atomic_write_json(CALENDAR_CACHE_FILE, cal)


def save_state(state: dict[str, Any]) -> None:
    with _STATE_LOCK:
        office = load_office_state()
        finance = load_finance_state()
        changed_office = False
        changed_finance = False
        for k in OFFICE_KEYS:
            if k in state:
                office[k] = state[k]
                changed_office = True
        for k in FINANCE_KEYS:
            if k in state:
                finance[k] = state[k]
                changed_finance = True
        if changed_office:
            _atomic_write_json(OFFICE_STATE_FILE, office)
        if changed_finance:
            _atomic_write_json(FINANCE_STATE_FILE, finance)
        if "calendar" in state and isinstance(state["calendar"], dict):
            _atomic_write_json(CALENDAR_CACHE_FILE, state["calendar"])
        write_summary_files(load_state(), load_dispatch_queue())


def load_dispatch_queue() -> list[dict[str, Any]]:
    ensure_data_dir()
    with _STATE_LOCK:
        return _load_json_safe(DISPATCH_QUEUE_FILE, [])


def save_dispatch_queue(queue: list[dict[str, Any]]) -> None:
    with _STATE_LOCK:
        _atomic_write_json(DISPATCH_QUEUE_FILE, queue[:100])


def account_name_map(state: dict[str, Any]) -> dict[str, str]:
    return finance_calc.account_name_map(state)


def compute_finance_metrics(state: dict[str, Any]) -> dict[str, Any]:
    return finance_calc.compute_finance_metrics(state, now_tw)


def render_hub_summary_md(state: dict[str, Any], queue: list[dict[str, Any]]) -> str:
    cfg = load_config()
    return finance_calc.render_hub_summary_md(
        state,
        queue,
        company=cfg.get("company_name", "Cosmos OS"),
        now_tw_fn=now_tw,
    )


def write_summary_files(state: dict[str, Any], queue: list[dict[str, Any]]) -> None:
    md_text = render_hub_summary_md(state, queue)
    SUMMARY_MD_FILE.write_text(md_text, encoding="utf-8")
    obs_path = get_obsidian_summary_path()
    if obs_path and obs_path.parent.exists():
        try:
            obs_path.write_text(md_text, encoding="utf-8")
        except Exception:
            pass


def export_finances_csv(state: dict[str, Any]) -> bytes:
    return finance_calc.export_finances_csv(state)


def infer_account(text: str, is_income: bool, accounts: list[dict[str, Any]]) -> str:
    return finance_calc.infer_account(text, is_income, accounts)


def infer_category(text: str, is_income: bool) -> str:
    return finance_calc.infer_category(text, is_income)


def _merge_patch(cur: Any, base: Any, patch: dict[str, Any]) -> Any:
    """Apply one page's changes (set / remove / order) on top of the latest saved value."""
    changes = patch.get("set")
    removed = {str(x) for x in (patch.get("remove") or [])}
    if isinstance(base, list):
        rows = [x for x in (cur if isinstance(cur, list) else []) if not (isinstance(x, dict) and str(x.get("id")) in removed)]
        fresh = []
        for item in changes if isinstance(changes, list) else []:
            if not isinstance(item, dict) or not item.get("id"):
                continue
            idx = next((i for i, x in enumerate(rows) if isinstance(x, dict) and x.get("id") == item["id"]), -1)
            if idx >= 0:
                rows[idx] = item
            else:
                fresh.append(item)
        rows = fresh + rows
        order = {str(k): i for i, k in enumerate(patch.get("order") or [])}
        if order:
            # Items this page has never seen keep the front, where new items are always inserted.
            rows.sort(key=lambda x: order.get(str(x.get("id")), -1) if isinstance(x, dict) else -1)
        return rows
    merged = {k: v for k, v in (cur if isinstance(cur, dict) else {}).items() if k not in removed}
    for k, v in (changes if isinstance(changes, dict) else {}).items():
        old = merged.get(k)
        merged[k] = {**old, **v} if isinstance(old, dict) and isinstance(v, dict) else v
    return merged


def apply_state_patch(patch: dict[str, Any]) -> None:
    """Merge only what a page changed, so a stale tab cannot wipe items added elsewhere meanwhile."""
    with _STATE_LOCK:
        state = load_state()
        defaults = {**default_office_state(), **default_finance_state()}
        partial = {
            k: _merge_patch(state.get(k), defaults.get(k), v)
            for k, v in patch.items()
            if k in OFFICE_KEYS + FINANCE_KEYS and isinstance(v, dict) and isinstance(defaults.get(k), (list, dict))
        }
        if partial:
            save_state(partial)


def handle_home_command(text: str) -> dict[str, Any]:
    return finance_calc.handle_home_command(
        text,
        load_state_fn=load_state,
        save_state_fn=save_state,
        now_tw_fn=now_tw,
    )


def parse_handoff() -> dict[str, Any]:
    ws_root = get_workspace_root()
    handoff_file = ws_root / "HANDOFF.md"
    team_handoffs_dir = ws_root / "team" / "handoffs"
    result: dict[str, Any] = {
        "exists": handoff_file.exists(),
        "path": str(handoff_file),
        "last_updated": "",
        "next_steps": [],
        "latest_entries": [],
        "team_handoff_files": [],
    }
    if handoff_file.exists():
        text = handoff_file.read_text(encoding="utf-8", errors="replace")
        m = re.search(r"最後更新時間[*：\s:]+([^\n]+)", text)
        if m:
            result["last_updated"] = m.group(1).strip()

        next_sec = re.search(r"下一步建議[*：\s:]*\n((?:\s+-\s+[^\n]+\n?)+)", text)
        if next_sec:
            for line in next_sec.group(1).splitlines():
                clean = re.sub(r"^\s*-\s*", "", line).strip()
                clean = re.sub(r"\*\*([^*]+)\*\*", r"\1", clean)
                if clean:
                    result["next_steps"].append(clean)

        entries = re.findall(r"^###\s+([^\n]+)\n((?:(?!^###\s).)*)", text, flags=re.M | re.S)
        for title, body in entries[:3]:
            prog_m = re.search(r"目前進度[*：\s:]+([^\n]+)", body)
            result["latest_entries"].append({
                "title": title.strip(),
                "progress": prog_m.group(1).strip() if prog_m else body.strip().splitlines()[0][:100],
            })

    if team_handoffs_dir.exists():
        files = sorted(
            [p for p in team_handoffs_dir.iterdir() if p.is_file() and not p.name.startswith(".")],
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )[:5]
        for p in files:
            result["team_handoff_files"].append({
                "name": p.name,
                "updated": datetime.fromtimestamp(p.stat().st_mtime, TW_TZ).strftime("%Y-%m-%d %H:%M"),
            })
    return result


def scan_skills() -> dict[str, Any]:
    cfg = load_config()
    office = load_office_state()
    custom_dirs = list(office.get("custom_skill_dirs") or [])
    manual_overrides = dict(office.get("skill_overrides") or {})
    res = skill_router.scan_and_route_skills(
        config=cfg,
        project_dir=PROJECT_DIR,
        custom_dirs=custom_dirs,
        manual_overrides=manual_overrides,
        friendly_names=SKILL_FRIENDLY_NAMES,
    )
    res["claude_count"] = res["byos_count"]
    res["pocket_count"] = res["builtin_count"]
    res["agents"] = [
        {"id": a["id"], "name": a["name"], "dept": a.get("dept", "")}
        for a in (cfg.get("agents") or [])
    ]
    return res


def forward_to_n8n(url: str, payload: dict[str, Any]) -> tuple[bool, str]:
    if not (url.startswith("http://") or url.startswith("https://")):
        return False, "Webhook URL 必須以 http:// 或 https:// 開頭"
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "CosmosOS/2.0"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            return True, f"HTTP {resp.status}"
    except urllib.error.HTTPError as e:
        return False, f"HTTP {e.code}: {e.reason}"
    except Exception as e:
        return False, str(e)


def _est_tokens(path: Path) -> int:
    if not path.exists() or not path.is_file():
        return 0
    try:
        return max(1, int(len(path.read_text(encoding="utf-8", errors="replace")) / 2.2))
    except Exception:
        return 0


def load_token_usage() -> dict[str, Any]:
    ensure_data_dir()
    with _STATE_LOCK:
        if TOKEN_USAGE_FILE.exists():
            try:
                return json.loads(TOKEN_USAGE_FILE.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {"engines": {"gemini": 0, "claude": 0, "codex": 0}, "agents": {}}


def record_token_usage(engine: str, agent_id: str, tokens: int) -> dict[str, Any]:
    with _STATE_LOCK:
        usage = load_token_usage()
        eng = engine.lower()
        if "claude" in eng:
            ekey = "claude"
        elif "codex" in eng:
            ekey = "codex"
        else:
            ekey = "gemini"
        usage.setdefault("engines", {"gemini": 0, "claude": 0, "codex": 0})
        usage.setdefault("agents", {})
        usage["engines"][ekey] = int(usage["engines"].get(ekey, 0)) + max(0, int(tokens))
        if agent_id:
            usage["agents"][agent_id] = int(usage["agents"].get(agent_id, 0)) + max(0, int(tokens))
        _atomic_write_json(TOKEN_USAGE_FILE, usage)
        return usage


def build_public_config() -> dict[str, Any]:
    cfg = load_config()
    engines_status = runner.detect_engines(cfg, PROJECT_DIR)
    brands, active_brand_id, active_brand = get_brands_context(cfg)
    av_cfg = av_connector.get_av_config(cfg)
    loaded_brands = []
    for raw_p in active_brand.get("profile_paths") or cfg.get("brand_profile_paths") or []:
        p = resolve_path(str(raw_p), PROJECT_DIR)
        if p.exists() and p.is_file():
            loaded_brands.append(p.name)
    return {
        "company_name": cfg.get("company_name", "Cosmos OS"),
        "owner_name": cfg.get("owner_name", "Founder"),
        "modules": cfg.get("modules", DEFAULT_CONFIG["modules"]),
        "agents": cfg.get("agents", DEFAULT_CONFIG["agents"]),
        "runner_enabled": bool(cfg.get("runner", {}).get("enabled", True)),
        "engines_status": engines_status,
        "brands": brands,
        "active_brand_id": active_brand_id,
        "active_brand": active_brand,
        "brand_profiles_loaded": loaded_brands,
        "alleyverse_enabled": av_cfg["enabled"],
        "alleyverse_app_url": av_cfg["app_url"],
        "config_file_exists": CONFIG_FILE.exists(),
    }


def build_env_telemetry(force_refresh: bool = False) -> dict[str, Any]:
    cfg = load_config()
    ws_root = get_workspace_root(cfg)
    state = load_state()
    queue = load_dispatch_queue()
    sk = scan_skills()
    usage = load_token_usage()
    engines_status = runner.detect_engines(cfg, PROJECT_DIR)
    runs = runner.list_runs(RUNS_DIR, limit=200)
    now_dt = now_tw()
    cosmos_stats = token_telemetry.compute_cosmos_dispatch_stats(runs, usage, now_dt)
    native_stats = token_telemetry.scan_native_cli_usage(now_dt, force=force_refresh)

    agents_md = ws_root / "AGENTS.md"
    team_md = ws_root / "team" / "TEAM.md"
    handoff_file = ws_root / "HANDOFF.md"
    obs_summary = get_obsidian_summary_path(cfg)

    sys_prompt_toks = _est_tokens(agents_md) + _est_tokens(team_md)
    skill_tok_map = {s["id"]: int(s.get("tokens_est", 0)) for s in sk.get("skills", [])}
    pocket_toks = sum(int(s.get("tokens_est", 0)) for s in sk.get("skills", []) if s.get("src") == "pocket")

    memory_files = [p for p in [handoff_file, obs_summary, SUMMARY_MD_FILE] if p is not None]
    memory_toks = sum(_est_tokens(p) for p in memory_files)
    shared_base = sys_prompt_toks + memory_toks

    engine_runs_count = {"gemini": 0, "claude": 0, "codex": 0}
    engine_active_cases: dict[str, list[dict[str, Any]]] = {"gemini": [], "claude": [], "codex": []}
    engine_recent_cases: dict[str, list[dict[str, Any]]] = {"gemini": [], "claude": [], "codex": []}
    completed_tasks: list[dict[str, Any]] = []
    seen_run_ids: set[str] = set()

    def _clean_run_title(rec: dict[str, Any]) -> str:
        of = str(rec.get("output_file") or "").strip()
        if of:
            try:
                fp = Path(of).expanduser()
                if fp.exists() and fp.is_file():
                    fm, _ = outputs_catalog.parse_output_frontmatter(fp)
                    if fm.get("title"):
                        return fm["title"]
            except Exception:
                pass
        meta_hint = str((rec.get("sop_meta") or {}).get("title_hint") or "").strip()
        if meta_hint:
            return meta_hint
        raw_t = str(rec.get("task_text") or "").strip().splitlines()[0] if rec.get("task_text") else ""
        return raw_t[:64] or "未命名派工任務"

    for r in runs:
        rid = str(r.get("id") or "")
        if rid:
            seen_run_ids.add(rid)
        ek = str(r.get("engine_actual") or "claude").strip().lower()
        if ek not in engine_runs_count:
            ek = "claude"
        engine_runs_count[ek] += 1
        st_r = str(r.get("status") or "")
        title_clean = _clean_run_title(r)
        case_obj = {
            "id": rid,
            "title": title_clean,
            "agent_id": str(r.get("agent_id") or ""),
            "agent_name": str(r.get("agent_name") or ""),
            "brand_name": str(r.get("brand_name") or ""),
            "engine": ek,
            "engine_label": str(r.get("engine_label") or ek.upper()),
            "sop_id": str(r.get("sop_id") or ""),
            "status": st_r,
            "started_at": str(r.get("started_at") or "")[:16],
            "finished_at": str(r.get("finished_at") or r.get("started_at") or "")[:16],
            "duration_ms": int(r.get("duration_ms") or 0),
            "tokens_total": int(r.get("tokens_total") or 0),
            "output_file": str(r.get("output_file") or ""),
            "error": str(r.get("error") or ""),
            "source": "dispatch",
        }
        if st_r == "running":
            engine_active_cases[ek].append(case_obj)
        else:
            if len(engine_recent_cases[ek]) < 15:
                engine_recent_cases[ek].append(case_obj)
            if st_r == "done":
                completed_tasks.append(case_obj)

    # Include any non-run running_tasks & completed todos from office state
    for rt in (state.get("running_tasks") or []):
        rt_id = str(rt.get("id") or "")
        if rt_id and rt_id in seen_run_ids:
            continue
        raw_eng = str(rt.get("engine") or "claude").lower()
        ek = "gemini" if "gemini" in raw_eng else ("codex" if "codex" in raw_eng else "claude")
        rt_obj = {
            "id": rt_id,
            "title": str(rt.get("title") or "未命名任務")[:64],
            "agent_id": str(rt.get("agent_id") or ""),
            "agent_name": str(rt.get("agent_name") or ""),
            "brand_name": "",
            "engine": ek,
            "engine_label": str(rt.get("engine") or ek.upper()),
            "sop_id": "",
            "status": str(rt.get("status") or ""),
            "started_at": str(rt.get("started_at") or "")[:16],
            "finished_at": str(rt.get("updated_at") or "")[:16],
            "duration_ms": 0,
            "tokens_total": 0,
            "output_file": "",
            "error": "",
            "source": "dispatch",
        }
        if rt.get("status") == "running":
            engine_active_cases[ek].append(rt_obj)
        elif rt.get("status") == "done":
            completed_tasks.append(rt_obj)

    for td in (state.get("todos") or []):
        if td.get("done"):
            completed_tasks.append({
                "id": str(td.get("id") or ""),
                "title": str(td.get("text") or "").strip()[:64],
                "agent_id": "",
                "agent_name": str(td.get("dept") or ("居家" if td.get("scope") == "home" else "待辦")),
                "brand_name": "",
                "engine": "",
                "engine_label": "待辦已完成",
                "sop_id": "",
                "status": "done",
                "started_at": "",
                "finished_at": "",
                "duration_ms": 0,
                "tokens_total": 0,
                "output_file": "",
                "error": "",
                "source": "todo",
            })

    agent_rows = []
    for ag in cfg.get("agents", []):
        aid = ag["id"]
        aeng = ag.get("preferred_engine", "claude")
        mounted = sys_prompt_toks + sum(skill_tok_map.get(sid, 0) for sid in ag.get("skills", []))
        runtime = int(usage.get("agents", {}).get(aid, 0))
        total_a = mounted + runtime
        agent_rows.append({
            "id": aid,
            "name": ag["name"],
            "engine": aeng,
            "mounted_tokens": mounted,
            "runtime_tokens": runtime,
            "total_tokens": total_a,
            "pct": round((total_a / 1000000) * 100, 2),
        })

    total_skills = len(sk.get("skills", []))
    eng_defs = [
        ("claude", "Claude Code", engines_status["claude"]["status_label"], "#a855f7", 1000000, _est_tokens(team_md) * 2, total_skills),
        ("gemini", "Gemini API", engines_status["gemini"]["status_label"], "#3b82f6", 1000000, pocket_toks, total_skills),
        ("codex", "Codex", engines_status["codex"]["status_label"], "#10b981", 200000, _est_tokens(agents_md), total_skills),
    ]
    engines_out = []
    for eid, ename, etag, ecolor, elimit, eskill_toks, eskill_cnt in eng_defs:
        rt = int(usage.get("engines", {}).get(eid, 0))
        used = shared_base + eskill_toks + rt
        pct = min(100.0, round((used / elimit) * 100, 1))
        engines_out.append({
            "id": eid,
            "name": ename,
            "tag": etag,
            "ready": bool(engines_status[eid]["ready"]),
            "color": ecolor,
            "limit": elimit,
            "shared_tokens": shared_base,
            "skill_tokens": eskill_toks,
            "runtime_tokens": rt,
            "used_tokens": used,
            "pct": pct,
            "skills": eskill_cnt,
            "dispatches": engine_runs_count[eid],
            "cosmos": cosmos_stats.get(eid) or {},
            "native": native_stats.get(eid) or {},
            "active_cases": engine_active_cases[eid],
            "recent_cases": engine_recent_cases[eid],
        })

    git_branch = "local"
    for candidate in (PROJECT_DIR / ".git" / "HEAD", ws_root / ".git" / "HEAD"):
        if candidate.exists():
            raw = candidate.read_text(encoding="utf-8", errors="replace").strip()
            if raw.startswith("ref: refs/heads/"):
                git_branch = raw.replace("ref: refs/heads/", "")
            elif raw:
                git_branch = raw[:8]
            break

    n8n_cfg = state.get("n8n", {})
    inst_preview = agents_md.read_text(encoding="utf-8", errors="replace")[:3500] if agents_md.exists() else "（工作區尚無 AGENTS.md）"
    mem_preview = handoff_file.read_text(encoding="utf-8", errors="replace")[:3500] if handoff_file.exists() else "（工作區尚無 HANDOFF.md）"

    return {
        "company_name": cfg.get("company_name", "Cosmos OS"),
        "project_name": PROJECT_DIR.name,
        "parent_path": str(PROJECT_DIR.parent).replace(str(Path.home()), "~"),
        "git_branch": git_branch,
        "remote_control": bool(n8n_cfg.get("enabled", False)),
        "webhook_url": str(n8n_cfg.get("webhook_url", "")),
        "runner_enabled": bool(cfg.get("runner", {}).get("enabled", True)),
        "refreshed_at": now_dt.strftime("%H:%M:%S"),
        "engines_status": engines_status,
        "context_limit": 1000000,
        "engines": engines_out,
        "agents": agent_rows,
        "completed_tasks": completed_tasks[:60],
        "counts": {
            "skills": len(sk.get("skills", [])),
            "memory": sum(1 for p in memory_files if p.exists()),
            "agents": len(agent_rows),
            "todos": len(state.get("todos", [])),
            "runs": len(runs),
            "completed": len(completed_tasks),
        },
        "lists": {
            "skills": [s.get("name", s.get("id", "")) for s in sk.get("skills", [])],
            "memory": [p.name for p in memory_files if p.exists()],
            "agents": [f"{a['name']} · {a['pct']}% ({a['total_tokens']:,})" for a in agent_rows],
        },
        "previews": {
            "instructions": inst_preview,
            "memory": mem_preview,
        },
    }


def extract_pending_confirmations(md_text: str) -> list[dict[str, Any]]:
    """Extract '需要你確認 / 需要確認 / 待確認' items from an AI output Markdown file."""
    if not md_text:
        return []
    lines = md_text.splitlines()
    heading_re = re.compile(
        r"^\s*(?:#{1,4}\s+|\*\*)(?:[^\n]{0,18}?)(?:需要你確認|需要確認|待你確認|待確認|確認事項|需要你拍板|待拍板|確認的問題)"
    )
    stop_re = re.compile(
        r"^\s*(?:#{1,4}\s+|-{3,}\s*$|\*{3,}\s*$|\*\*(?:Sources?|來源|參考資料|參考來源)[：:*]*|Sources?[：:])",
        re.IGNORECASE,
    )
    item_re = re.compile(r"^\s*(?:\d+[.)、]|[-*•])\s+(.+)$")
    extra_note_re = re.compile(r"^\s*(?:\*\*)?(?:另外|補充|附註|備註)[：:*\s]+(.+)$")

    start_idx = -1
    for idx, line in enumerate(lines):
        if heading_re.match(line):
            start_idx = idx + 1
            break
    if start_idx < 0:
        return []

    raw_items: list[str] = []
    cur = ""
    saw_blank = False
    for line in lines[start_idx:]:
        stripped = line.strip()
        if stop_re.match(stripped):
            break
        if not stripped:
            if cur:
                raw_items.append(cur)
                cur = ""
            saw_blank = True
            continue
        m_item = item_re.match(line)
        if m_item:
            if cur:
                raw_items.append(cur)
            cur = m_item.group(1).strip()
            saw_blank = False
            continue
        m_extra = extra_note_re.match(line)
        if m_extra:
            if cur:
                raw_items.append(cur)
            cur = stripped
            saw_blank = False
            continue
        if cur and not saw_blank:
            cur += " " + stripped
        elif saw_blank and ("？" in stripped or "?" in stripped):
            raw_items.append(stripped)
            saw_blank = False
    if cur:
        raw_items.append(cur)

    cleaned: list[dict[str, Any]] = []
    for i, text in enumerate(raw_items, 1):
        t = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
        t = re.sub(r"`([^`]+)`", r"\1", t).strip()
        if t:
            cleaned.append({"id": f"q{i}", "text": t, "done": False})
    return cleaned


def _hydrate_approvals_confirm_items(approvals: list[dict[str, Any]], cfg: dict[str, Any] | None = None) -> bool:
    """Populate missing confirm_items on existing approval cards from their output Markdown files."""
    changed = False
    for ap in approvals:
        if not isinstance(ap, dict) or "confirm_items" in ap:
            continue
        fp_raw = str(ap.get("file_path") or "").strip()
        if not fp_raw:
            continue
        try:
            rp = Path(fp_raw).expanduser().resolve()
            if rp.exists() and rp.is_file() and is_path_allowed(rp, cfg):
                items = extract_pending_confirmations(rp.read_text(encoding="utf-8", errors="replace"))
                ap["confirm_items"] = items
                changed = True
        except Exception:
            continue
    return changed


def _on_local_run_complete(run_rec: dict[str, Any]) -> None:
    """Callback invoked by runner.py when a real local execution finishes or fails."""
    with _STATE_LOCK:
        office = load_office_state()
        rid = run_rec["id"]
        aid = run_rec["agent_id"]
        aname = run_rec["agent_name"]
        adept = run_rec["agent_dept"]
        status = run_rec["status"]
        now_short = now_tw().strftime("%Y-%m-%d %H:%M")

        # 1. Record real token consumption
        if run_rec.get("tokens_total", 0) > 0:
            record_token_usage(run_rec["engine_actual"], aid, int(run_rec["tokens_total"]))

        # 2. Update running_tasks entry
        for rt in office.setdefault("running_tasks", []):
            if rt.get("id") == rid:
                if status == "done":
                    rt["status"] = "done"
                    rt["pct"] = 100
                elif status == "cancelled":
                    rt["status"] = "paused"
                else:
                    rt["status"] = "paused"
                rt["updated_at"] = now_short
                rt["output_file"] = run_rec.get("output_file", "")
                rt["error"] = run_rec.get("error", "")
                break

        # 3. Update agent_tasks card
        eng_lbl = run_rec.get("engine_label", run_rec.get("engine_actual", ""))
        dur_s = round(run_rec.get("duration_ms", 0) / 1000, 1)
        if status == "done":
            office.setdefault("agent_tasks", {})[aid] = {
                "status": "waiting",
                "engine": eng_lbl.upper(),
                "last_run_id": rid,
                "output_file": run_rec.get("output_file", ""),
                "task": {
                    "title": run_rec["task_text"][:42],
                    "pct": 100,
                    "steps": [
                        {"label": "自動注入品牌大腦與 Skill 規範", "state": "done"},
                        {"label": f"透過 {eng_lbl} 真實執行完成（{dur_s}s · {run_rec.get('tokens_total', 0):,} tok）", "state": "done"},
                        {"label": "已產出 Markdown 並釘上「待你確認」拍板白板", "state": "done"},
                    ],
                    "summary": f"✅ 執行完成！產出已釘在左上角「待你確認」白板（預覽：{run_rec.get('preview', '')[:90]}…）",
                },
            }
            # 4. Auto-pin deliverable onto Approval Whiteboard (with Layer-2 confirmation items)
            sop_meta = run_rec.get("sop_meta") or {}
            sop_id = str(run_rec.get("sop_id") or sop_meta.get("sop_id") or "")
            brand_tag = run_rec.get("brand_name") or ""
            confirm_items: list[dict[str, Any]] = []
            if run_rec.get("output_file"):
                try:
                    out_fp = Path(run_rec["output_file"])
                    if out_fp.exists():
                        confirm_items = extract_pending_confirmations(out_fp.read_text(encoding="utf-8", errors="replace"))
                except Exception:
                    pass
            office.setdefault("approvals", []).insert(0, {
                "id": f"ap_{rid}",
                "run_id": rid,
                "agent_id": aid,
                "sop_id": sop_id,
                "brand_id": run_rec.get("brand_id", ""),
                "brand_name": brand_tag,
                "pillar": str(sop_meta.get("pillar") or ""),
                "platforms": list(sop_meta.get("platforms") or []),
                "dept": f"{adept}・{aname}" + (f" · {brand_tag}" if brand_tag else ""),
                "title": f"[{sop_meta.get('code') or (sop_id.upper() if sop_id else eng_lbl)}] {run_rec['task_text'][:36]}",
                "desc": f"耗時 {dur_s}s · {run_rec.get('tokens_total', 0):,} tokens" + (f" · Skill: {run_rec['skill_id']}" if run_rec.get("skill_id") else ""),
                "file_path": run_rec.get("output_file", ""),
                "confirm_items": confirm_items,
            })
            # 5. If SOP-06 or SOP-08 requested flywheel memory save, automatically feed SOP-04!
            if sop_id in ("sop-06", "sop-08") and sop_meta.get("save_to_flywheel", True) and run_rec.get("output_file"):
                try:
                    out_p = Path(run_rec["output_file"])
                    if out_p.exists():
                        sop_engine.save_review_memory(
                            SOP_MEMORY_DIR,
                            str(run_rec.get("brand_id") or "default"),
                            run_rec["task_text"],
                            out_p.read_text(encoding="utf-8", errors="replace"),
                            source_sop=sop_id.upper(),
                        )
                except Exception:
                    pass
        else:
            err_txt = run_rec.get("error") or "執行未完成"
            office.setdefault("agent_tasks", {})[aid] = {
                "status": "idle",
                "engine": eng_lbl.upper(),
                "last_run_id": rid,
                "task": {
                    "title": run_rec["task_text"][:42],
                    "pct": 0,
                    "steps": [
                        {"label": "組裝品牌大腦與 Skill 脈絡", "state": "done"},
                        {"label": f"{'已手動取消' if status == 'cancelled' else '執行失敗'}：{err_txt[:90]}", "state": "pending"},
                    ],
                    "summary": f"⚠️ {err_txt}",
                },
            }

        # 5. Sync dispatch_queue status
        q = load_dispatch_queue()
        for item in q:
            if item.get("run_id") == rid:
                item["status"] = status
                item["output_file"] = run_rec.get("output_file", "")
                item["tokens_total"] = run_rec.get("tokens_total", 0)
                item["error"] = run_rec.get("error", "")
                break
        save_dispatch_queue(q)
        save_office_state(office)


# ================= ICS / GOOGLE CALENDAR PARSER (delegated to calendar_sync.py) =================

def parse_ics_events(ics_text: str) -> list[dict[str, Any]]:
    return calendar_sync.parse_ics_events(ics_text, now_tw, TW_TZ)


def build_calendar_payload() -> dict[str, Any]:
    return calendar_sync.build_calendar_payload(load_finance_state(), load_calendar_state())


def sync_calendar_ics(ics_url: str | None = None, show_finance_dates: bool | None = None, skip_fetch: bool = False) -> dict[str, Any]:
    return calendar_sync.sync_calendar_ics(
        load_cal_fn=load_calendar_state,
        save_cal_fn=save_calendar_state,
        now_tw_fn=now_tw,
        tw_tz=TW_TZ,
        ics_url=ics_url,
        show_finance_dates=show_finance_dates,
        skip_fetch=skip_fetch,
    )


# ================= SOP SOURCES =================

def collect_sop_sources(payload: dict[str, Any], limit: int, cfg: dict[str, Any], ws_root: Path) -> tuple[str, bool, list[str]]:
    """Read every selected/uploaded file through the path guard. Returns (text, has_upload, warnings)."""
    raw_paths: list[str] = []
    extra = payload.get("source_files")
    for raw in [payload.get("source_file"), payload.get("csv_file"), *(extra if isinstance(extra, list) else [])]:
        s = str(raw or "").strip()
        if s and s not in raw_paths:
            raw_paths.append(s)
    blocks: list[str] = []
    warnings: list[str] = []
    has_upload = False
    remain = limit
    for raw in raw_paths[:7]:
        try:
            rp = resolve_path(raw, ws_root)
            if not is_path_allowed(rp, cfg) or not rp.is_file():
                raise OSError
            text = source_tools.decode_text(rp.read_bytes()).strip()
        except Exception:
            warnings.append(f"無法讀取檔案：{Path(raw).name}")
            continue
        if remain <= 0:
            warnings.append(f"素材總量已達上限，未帶入：{rp.name}")
            continue
        is_upload = rp.is_relative_to(SOP_UPLOAD_DIR.resolve())
        has_upload = has_upload or is_upload
        name = re.sub(r"^\d+_[0-9a-f]{8}_|\.txt$", "", rp.name) if is_upload else rp.name
        piece = text[:remain]
        remain -= len(piece)
        if len(piece) < len(text):
            warnings.append(f"{name} 過長，只帶入前 {len(piece):,} 字（全文 {len(text):,} 字）")
            piece += "\n（以下因長度限制省略，請在待確認事項註明只讀到部分內容）"
        blocks.append(f"### 📄 {name}\n" + (source_tools.wrap_external(name, piece) if is_upload else piece))
    return "\n\n".join(blocks), has_upload, warnings


# ================= HTTP HANDLER =================

class CosmosHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(DASHBOARD_DIR), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:
        sys.stdout.write(f"[{now_tw().strftime('%H:%M:%S')}] {format % args}\n")
        sys.stdout.flush()

    def end_headers(self) -> None:
        # Security headers + prevent browser stale-JS cache on localhost static dashboard files
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "no-referrer")
        req_path = self.path.split("?", 1)[0]
        if req_path == "/" or req_path.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def _is_host_allowed(self) -> bool:
        """Prevent DNS Rebinding attacks against localhost APIs by strictly checking Host header."""
        host = (self.headers.get("Host") or "").strip().lower()
        if not host:
            return False
        allowed_hosts = {
            f"127.0.0.1:{PORT}",
            f"localhost:{PORT}",
            "127.0.0.1",
            "localhost",
        }
        return host in allowed_hosts

    def _is_origin_allowed(self) -> bool:
        """Block cross-site browser POST requests (CSRF protection for local file/runner APIs)."""
        fetch_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if fetch_site == "cross-site":
            return False
        origin = (self.headers.get("Origin") or "").strip()
        if not origin:
            return True  # Allow direct local curl/CLI calls
        allowed_origins = {
            f"http://127.0.0.1:{PORT}",
            f"http://localhost:{PORT}",
        }
        return origin in allowed_origins

    def _is_static_path_allowed(self, req_path: str) -> bool:
        """Strictly allowlist public dashboard static assets; never serve /data/*, /connectors/*, or .py/.json."""
        decoded = urllib.parse.unquote(req_path or "/")
        if decoded in ("/", "/index.html"):
            return True
        if "\\" in decoded or ".." in decoded:
            return False
        parts = [seg for seg in decoded.split("/") if seg]
        if not parts:
            return True
        if parts[0] in ("data", "connectors", "__pycache__"):
            return False
        if any(seg.startswith(".") for seg in parts):
            return False
        ext = Path(parts[-1]).suffix.lower()
        return ext in STATIC_ALLOWED_EXTS

    _held_replies: list[tuple[bytes, int]] | None = None

    def send_json(self, data: dict[str, Any], status: int = HTTPStatus.OK) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        if self._held_replies is not None:
            self._held_replies.append((raw, status))
            return
        self._send_raw_json(raw, status)

    def _send_raw_json(self, raw: bytes, status: int) -> None:
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def read_json_body(self, max_bytes: int = 2_000_000) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > max_bytes:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        if not self._is_host_allowed():
            self.send_json({"ok": False, "error": "Forbidden host header"}, HTTPStatus.FORBIDDEN)
            return
        path = self.path.split("?", 1)[0]
        cfg = load_config()
        ws_root = get_workspace_root(cfg)

        if path == "/api/health":
            self.send_json({
                "ok": True,
                "version": "2.0",
                "mode": "local-server",
                "company_name": cfg.get("company_name", "Cosmos OS"),
                "server_time": now_tw_iso(),
                "workspace": str(ws_root),
                "categories": FINANCE_CATEGORIES,
                "storage": {
                    "office_state": str(OFFICE_STATE_FILE),
                    "finance_state": str(FINANCE_STATE_FILE),
                    "calendar_cache": str(CALENDAR_CACHE_FILE),
                    "runs_dir": str(RUNS_DIR),
                },
            })
            return

        if path == "/api/config":
            self.send_json(build_public_config())
            return

        if path == "/api/crew.js":
            if not self._is_origin_allowed():  # other sites may include scripts, unlike JSON
                self.send_json({"ok": False, "error": "Forbidden cross-origin request"}, HTTPStatus.FORBIDDEN)
                return
            # A script (not JSON) so names are ready before the first render
            originals = {a["id"]: a.get("name", a["id"]) for a in load_config(custom_names=False).get("agents") or []}
            data = {"names": {**originals, **crew.load(CREW_FILE)}, "originals": originals}
            body = ("window.COSMOS_CREW=" + json.dumps(data).replace("<", "\\u003c") + ";").encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path == "/api/brands":
            brands, active_id, active_brand = get_brands_context(cfg)
            self.send_json({
                "ok": True,
                "active_brand_id": active_id,
                "active_brand": active_brand,
                "brands": brands,
            })
            return

        if path == "/api/sops":
            brands, active_id, active_brand = get_brands_context(cfg)
            av_st = av_connector.get_status(cfg, ALLEYVERSE_CACHE_FILE, project_dir=PROJECT_DIR)
            all_runs = runner.list_runs(RUNS_DIR, limit=40)
            sop_runs = [r for r in all_runs if r.get("sop_id")]
            skills_index = scan_skills().get("skills", [])
            sop_agents = {s["id"]: s["agent_id"] for s in sop_engine.SOP_CATALOG}
            own = custom_sops.load(CUSTOM_SOPS_FILE)
            agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            self.send_json({
                "ok": True,
                "sops": custom_sops.catalog(own, agents),
                "starter": own["starter"],
                "starters": [{"id": k, **v} for k, v in custom_sops.STARTERS.items()],
                "agents": [{"id": a["id"], "name": a.get("name", a["id"])} for a in agents],
                "active_brand": active_brand,
                # Unlimited here: the form filters by the options currently ticked
                "skill_mounts": {
                    sid: skill_router.resolve_sop_skills(
                        sid, active_brand, skills_index, agent_id=sop_agents.get(sid, ""), limit=12,
                        hints=sop_engine.build_sop_spec(sid, brand_cfg=active_brand, payload={})["hints"],
                    )
                    for sid in skill_router.SOP_CAPABILITIES
                } | {
                    s["id"]: skill_router.resolve_sop_skills(
                        s["id"], active_brand, skills_index, custom_sops.capabilities(s), agent_id=s["agent_id"]
                    )
                    for s in own["custom"]
                },
                "review_memory": sop_engine.read_review_memory(SOP_MEMORY_DIR, active_id),
                "quick_sources": sop_engine.list_quick_sources(ws_root, PROJECT_DIR, runs_dir=RUNS_DIR, brand_id=active_id),
                "recent_sop_runs": sop_runs[:18],
                "alleyverse_enabled": av_st["unlocked"],
                "alleyverse_mode": av_st["mode"],
                "alleyverse_subscribe_url": av_st["subscribe_url"],
                "sop_doc_path": str(PROJECT_DIR / "MARKETING_SOP.md"),
            })
            return

        if path == "/api/integrations/alleyverse/status":
            self.send_json({"ok": True, **av_connector.get_status(cfg, ALLEYVERSE_CACHE_FILE, project_dir=PROJECT_DIR)})
            return

        if path == "/api/connections":
            self.send_json(connections.get_connections_status(cfg, PROJECT_DIR, ALLEYVERSE_CACHE_FILE))
            return

        if path == "/api/engines":
            self.send_json({
                "ok": True,
                "runner_enabled": bool(cfg.get("runner", {}).get("enabled", True)),
                "engines": runner.detect_engines(cfg, PROJECT_DIR),
            })
            return

        if path == "/api/runs":
            runs = runner.list_runs(RUNS_DIR, limit=30)
            self.send_json({
                "ok": True,
                "active": [r for r in runs if r.get("status") == "running"],
                "runs": runs,
            })
            return

        if path == "/api/state":
            with _STATE_LOCK:
                state = load_state(include_calendar=False)
                if _hydrate_approvals_confirm_items(state.get("approvals") or [], cfg):
                    office = load_office_state()
                    office["approvals"] = state["approvals"]
                    save_office_state(office)
            state["metrics"] = compute_finance_metrics(state)
            state["categories"] = FINANCE_CATEGORIES
            state["week_dates"] = current_week_dates()
            state["dispatch_queue"] = load_dispatch_queue()[:15]
            state["config"] = build_public_config()
            self.send_json(state)
            return

        if path == "/api/handoff":
            self.send_json(parse_handoff())
            return

        if path == "/api/skills":
            self.send_json(scan_skills())
            return

        if path == "/api/env":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            force = (qs.get("force", [""])[0]).strip() in ("1", "true", "yes")
            self.send_json(build_env_telemetry(force_refresh=force))
            return

        if path == "/api/calendar":
            self.send_json(build_calendar_payload())
            return

        if path == "/api/running-tasks":
            office = load_office_state()
            tasks = office.get("running_tasks", [])
            self.send_json({
                "ok": True,
                "running_tasks": tasks,
                "active": [t for t in tasks if t.get("status") == "running"],
            })
            return

        if path == "/api/chat":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            all_agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            agents_by_id = {a["id"]: a for a in all_agents}
            if (qs.get("all", [""])[0]).strip() == "1":
                sessions_out: dict[str, Any] = {}
                for aid_k in agents_by_id.keys():
                    sessions_out[aid_k] = build_chat_payload(aid_k, load_agent_chat(aid_k))
                self.send_json({"ok": True, "sessions": sessions_out, "today": today_tw_str()})
                return
            raw_aid = (qs.get("agent_id", ["cosmo"])[0]).strip() or "cosmo"
            aid = skill_router.resolve_agent_id(raw_aid, set(agents_by_id.keys()))
            chat_data = load_agent_chat(aid)
            self.send_json(build_chat_payload(aid, chat_data))
            return

        if path == "/api/outputs":
            self.send_json(build_outputs_catalog(cfg, ws_root))
            return

        if path == "/api/publish/queue":
            self.send_json({
                "ok": True,
                "items": publisher.load_queue(PUBLISH_QUEUE_FILE),
                "platforms": publisher.get_platform_credentials(PROJECT_DIR),
                "image_host": marketing_tools.get_image_host_status(PROJECT_DIR),
                "now": now_tw().strftime("%Y-%m-%dT%H:%M"),
            })
            return

        if path == "/api/utm/list":
            self.send_json({
                "ok": True,
                "items": marketing_tools.load_utm_links(UTM_LINKS_FILE),
                "presets": marketing_tools.UTM_PRESETS,
            })
            return

        if path == "/api/utm/export.csv":
            raw_csv = marketing_tools.export_utm_csv(UTM_LINKS_FILE)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="cosmos-utm-links.csv"')
            self.send_header("Content-Length", str(len(raw_csv)))
            self.end_headers()
            self.wfile.write(raw_csv)
            return

        if path == "/api/media/list":
            self.send_json({
                "ok": True,
                "items": marketing_tools.load_media_assets(MEDIA_ASSETS_FILE),
                "host": marketing_tools.get_image_host_status(PROJECT_DIR),
            })
            return

        if path == "/api/files/list":
            files_out = []
            out_dir = get_runner_output_dir(cfg)
            roots = [
                ("AI 產出", out_dir),
                ("專案文件", PROJECT_DIR),
                ("Obsidian", ws_root / "Obsidian Vault"),
                ("工作區", ws_root),
            ]
            seen_paths: set[str] = set()
            exts = {".md", ".txt", ".json", ".csv", ".html", ".pdf"}
            for tag, rdir in roots:
                if not rdir.exists():
                    continue
                candidates = list(rdir.glob("*")) if rdir in (ws_root, PROJECT_DIR) else list(rdir.rglob("*"))
                for fp in sorted(candidates, key=lambda x: x.stat().st_mtime if x.exists() else 0, reverse=True):
                    if not fp.is_file() or fp.name.startswith("."):
                        continue
                    if fp.suffix.lower() not in exts:
                        continue
                    if "node_modules" in fp.parts or ".git" in fp.parts or is_sensitive_file(fp):
                        continue
                    s_fp = str(fp.resolve())
                    if s_fp in seen_paths:
                        continue
                    seen_paths.add(s_fp)
                    try:
                        rel = str(fp.resolve().relative_to(ws_root))
                    except Exception:
                        rel = fp.name
                    files_out.append({
                        "tag": tag,
                        "name": fp.name,
                        "rel": rel,
                        "path": s_fp,
                        "size": fp.stat().st_size,
                    })
                    if len(files_out) >= 70:
                        break
                if len(files_out) >= 70:
                    break
            self.send_json({"ok": True, "files": files_out, "workspace": str(ws_root)})
            return

        if path == "/api/file":
            qs = urllib.parse.parse_qs(self.path.split("?", 1)[1] if "?" in self.path else "")
            raw_p = (qs.get("path", [""])[0]).strip()
            if not raw_p:
                self.send_json({"ok": False, "error": "缺少 path 參數"}, HTTPStatus.BAD_REQUEST)
                return
            p = Path(raw_p).expanduser()
            if not p.is_absolute():
                p = ws_root / p
            try:
                rp = p.resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            if not is_path_allowed(rp, cfg):
                self.send_json({"ok": False, "error": "基於安全限制，僅允許讀取工作區、產出目錄或 Downloads 內的檔案"}, HTTPStatus.FORBIDDEN)
                return
            if not rp.exists() or not rp.is_file():
                self.send_json({"ok": False, "error": f"找不到檔案：{rp}"}, HTTPStatus.NOT_FOUND)
                return
            ext = rp.suffix.lower()
            if ext in (".md", ".txt", ".json", ".csv", ".html", ".py", ".js", ".yml", ".yaml", ".log"):
                content = rp.read_text(encoding="utf-8", errors="replace")[:60000]
                is_text = True
            else:
                content = f"（此檔案為二進位格式 {ext or '未知'}，大小 {rp.stat().st_size:,} bytes，請點下方『本機開啟』檢視。）"
                is_text = False
            self.send_json({
                "ok": True,
                "path": str(rp),
                "name": rp.name,
                "ext": ext,
                "size": rp.stat().st_size,
                "is_text": is_text,
                "content": content,
            })
            return

        if path == "/api/home/export.csv":
            csv_bytes = export_finances_csv(load_state())
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Disposition", f'attachment; filename="cosmos_finance_{current_month_prefix()}.csv"')
            self.send_header("Content-Length", str(len(csv_bytes)))
            self.end_headers()
            self.wfile.write(csv_bytes)
            return

        if not self._is_static_path_allowed(path):
            self.send_json({"ok": False, "error": "Forbidden static resource"}, HTTPStatus.FORBIDDEN)
            return
        super().do_GET()

    def do_POST(self) -> None:
        if not self._is_host_allowed() or not self._is_origin_allowed():
            self.send_json({"ok": False, "error": "Forbidden cross-origin or invalid host request"}, HTTPStatus.FORBIDDEN)
            return

        path = self.path.split("?", 1)[0]
        cfg = load_config()
        ws_root = get_workspace_root(cfg)

        try:
            max_len = {
                "/api/media/upload": 12_000_000,
                "/api/sops/upload-source": source_tools.MAX_UPLOAD_BODY_BYTES,
            }.get(path, 2_000_000)
            if path == "/api/sops/upload-source" and int(self.headers.get("Content-Length", "0")) > max_len:
                self.close_connection = True
                self.send_json({"ok": False, "error": "檔案超過 10 MB 上限"}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
                return
            payload = self.read_json_body(max_bytes=max_len)
        except Exception as e:
            self.send_json({"ok": False, "error": f"JSON 解析失敗: {e}"}, HTTPStatus.BAD_REQUEST)
            return

        if path not in LOCKED_POST_PATHS:
            self._route_post(path, payload, cfg, ws_root)
            return
        # Replies are sent after the lock is released: a slow browser must not block other requests.
        self._held_replies = replies = []
        try:
            with _STATE_LOCK:
                self._route_post(path, payload, cfg, ws_root)
        finally:
            self._held_replies = None
        for raw, status in replies:
            self._send_raw_json(raw, status)

    def _route_post(self, path: str, payload: dict[str, Any], cfg: dict[str, Any], ws_root: Path) -> None:
        if path == "/api/state":
            if isinstance(payload.get("patch"), dict):
                apply_state_patch(payload["patch"])
            allowed = OFFICE_KEYS + FINANCE_KEYS
            partial = {k: payload[k] for k in allowed if k in payload}
            if partial:
                save_state(partial)
            st = load_state()
            self.send_json({
                "ok": True,
                "saved_at": now_tw_iso(),
                "metrics": compute_finance_metrics(st),
                "summary_md": str(SUMMARY_MD_FILE),
            })
            return

        if path == "/api/home/command":
            text = str(payload.get("text", "")).strip()
            if not text:
                self.send_json({"ok": False, "error": "指令內容不可為空"}, HTTPStatus.BAD_REQUEST)
                return
            res = handle_home_command(text)
            res["metrics"] = compute_finance_metrics(res["state"])
            self.send_json(res)
            return

        if path == "/api/calendar/sync":
            res = sync_calendar_ics(
                ics_url=payload.get("ics_url"),
                show_finance_dates=payload.get("show_finance_dates"),
                skip_fetch=bool(payload.get("skip_fetch", False)),
            )
            self.send_json(res, HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/token-usage/reset":
            with _STATE_LOCK:
                _atomic_write_json(TOKEN_USAGE_FILE, {"engines": {"gemini": 0, "claude": 0, "codex": 0}, "agents": {}})
            self.send_json({"ok": True, "env": build_env_telemetry(force_refresh=True)})
            return

        if path == "/api/token-usage":
            eng = str(payload.get("engine", "claude"))
            aid = str(payload.get("agent_id", ""))
            toks = int(payload.get("tokens", 0)) or (int(payload.get("input_tokens", 0)) + int(payload.get("output_tokens", 0)))
            updated = record_token_usage(eng, aid, toks)
            self.send_json({"ok": True, "usage": updated})
            return

        if path == "/api/runs/cancel":
            run_id = str(payload.get("run_id", "")).strip()
            if not run_id:
                self.send_json({"ok": False, "error": "缺少 run_id"}, HTTPStatus.BAD_REQUEST)
                return
            ok, msg = runner.cancel_run(run_id, RUNS_DIR)
            if ok:
                office = load_office_state()
                for rt in office.get("running_tasks", []):
                    if rt.get("id") == run_id:
                        rt["status"] = "paused"
                        rt["updated_at"] = now_tw().strftime("%Y-%m-%d %H:%M")
                save_office_state(office)
            self.send_json({"ok": ok, "message": msg}, HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND)
            return

        if path == "/api/running-tasks":
            office = load_office_state()
            tasks = office.setdefault("running_tasks", [])
            action = str(payload.get("action", "start")).lower()
            tid = str(payload.get("id", "")).strip()
            now_str = now_tw().strftime("%Y-%m-%d %H:%M")

            if action in ("start", "add"):
                title = str(payload.get("title", "")).strip()
                if not title:
                    self.send_json({"ok": False, "error": "任務名稱不可為空"}, HTTPStatus.BAD_REQUEST)
                    return
                aid = str(payload.get("agent_id", "cosmo")).strip() or "cosmo"
                aname = str(payload.get("agent_name", "Cosmo 總長")).strip() or aid
                eng = str(payload.get("engine", "CLAUDE CODE")).strip()
                pct = max(0, min(100, int(payload.get("pct", 10))))
                new_t = {
                    "id": tid or f"rt_{int(now_tw().timestamp() * 1000)}",
                    "agent_id": aid,
                    "agent_name": aname,
                    "title": title,
                    "engine": eng,
                    "pct": pct,
                    "status": "running",
                    "started_at": now_str,
                    "updated_at": now_str,
                }
                tasks.insert(0, new_t)
            elif action in ("pause", "resume", "complete", "done", "update_pct"):
                for t in tasks:
                    if t.get("id") == tid or (payload.get("agent_id") and t.get("agent_id") == payload.get("agent_id") and t.get("status") == "running"):
                        if action == "pause":
                            if str(t.get("id", "")).startswith("run_"):
                                runner.cancel_run(str(t["id"]), RUNS_DIR)
                            t["status"] = "paused"
                        elif action == "resume":
                            t["status"] = "running"
                        elif action in ("complete", "done"):
                            t["status"] = "done"
                            t["pct"] = 100
                        if "pct" in payload and action not in ("complete", "done"):
                            t["pct"] = max(0, min(100, int(payload["pct"])))
                        t["updated_at"] = now_str
                        break
            elif action == "delete":
                if tid.startswith("run_"):
                    runner.cancel_run(tid, RUNS_DIR)
                office["running_tasks"] = [t for t in tasks if t.get("id") != tid]
                tasks = office["running_tasks"]

            save_office_state(office)
            self.send_json({
                "ok": True,
                "running_tasks": tasks,
                "active": [t for t in tasks if t.get("status") == "running"],
            })
            return

        if path == "/api/connections/save":
            updates = payload.get("env") or {}
            if not isinstance(updates, dict):
                self.send_json({"ok": False, "error": "env 參數必須為物件"}, HTTPStatus.BAD_REQUEST)
                return
            saved_keys = connections.upsert_env_values(PROJECT_DIR / ".env", updates)
            self.send_json({
                "ok": True,
                "saved_keys": saved_keys,
                "status": connections.get_connections_status(load_config(), PROJECT_DIR, ALLEYVERSE_CACHE_FILE),
            })
            return

        if path == "/api/connections/launch-login":
            provider = str(payload.get("provider", "")).strip().lower()
            res = connections.launch_cli_login(provider)
            self.send_json(res, HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/connections/test":
            provider = str(payload.get("provider", "")).strip().lower()
            res = connections.test_connection(provider, cfg, PROJECT_DIR, ALLEYVERSE_CACHE_FILE)
            self.send_json(res, HTTPStatus.OK if res.get("ok") else HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/skills/assign":
            sid = str(payload.get("skill_id", "")).strip()
            aid = str(payload.get("agent_id", "")).strip().lower()
            if not sid:
                self.send_json({"ok": False, "error": "缺少 skill_id"}, HTTPStatus.BAD_REQUEST)
                return
            office = load_office_state()
            overrides = dict(office.get("skill_overrides") or {})
            if aid in ("", "auto", "reset"):
                overrides.pop(sid, None)
            else:
                valid_ids = {a["id"] for a in (cfg.get("agents") or [])}
                overrides[sid] = skill_router.resolve_agent_id(aid, valid_ids)
            office["skill_overrides"] = overrides
            save_office_state(office)
            self.send_json({"ok": True, **scan_skills()})
            return

        if path == "/api/skills/dirs":
            action = str(payload.get("action", "add")).strip().lower()
            raw_dir = str(payload.get("dir", "")).strip()
            if not raw_dir:
                self.send_json({"ok": False, "error": "請輸入資料夾路徑"}, HTTPStatus.BAD_REQUEST)
                return
            office = load_office_state()
            cdirs = list(office.get("custom_skill_dirs") or [])
            if action == "add":
                p = resolve_path(raw_dir, PROJECT_DIR)
                if not p.exists() or not p.is_dir():
                    self.send_json({"ok": False, "error": f"找不到資料夾：{p}"}, HTTPStatus.BAD_REQUEST)
                    return
                if raw_dir not in cdirs:
                    cdirs.append(raw_dir)
            elif action == "remove":
                cdirs = [d for d in cdirs if d != raw_dir]
            office["custom_skill_dirs"] = cdirs
            save_office_state(office)
            self.send_json({"ok": True, **scan_skills()})
            return

        if path == "/api/brands":
            action = str(payload.get("action", "select")).lower()
            if action == "select":
                bid = str(payload.get("brand_id", "")).strip()
                brands, _, _ = get_brands_context(cfg)
                if not any(b["id"] == bid for b in brands):
                    self.send_json({"ok": False, "error": f"找不到品牌 ID：{bid}"}, HTTPStatus.NOT_FOUND)
                    return
                office = load_office_state()
                office["active_brand_id"] = bid
                save_office_state(office)
                brands, active_id, active_brand = get_brands_context(cfg)
                self.send_json({"ok": True, "active_brand_id": active_id, "active_brand": active_brand, "brands": brands})
                return
            if action == "upsert":
                try:
                    entry = upsert_custom_brand(payload.get("brand") or payload, brief_markdown=payload.get("brief_markdown"))
                except ValueError as ve:
                    self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                    return
                brands, active_id, active_brand = get_brands_context(cfg)
                self.send_json({"ok": True, "brand": entry, "active_brand_id": active_id, "active_brand": active_brand, "brands": brands})
                return
            if action == "delete":
                bid = str(payload.get("brand_id", "")).strip()
                office = load_office_state()
                office["custom_brands"] = [b for b in (office.get("custom_brands") or []) if b.get("id") != bid]
                if office.get("active_brand_id") == bid:
                    office["active_brand_id"] = ""
                save_office_state(office)
                brands, active_id, active_brand = get_brands_context(cfg)
                self.send_json({"ok": True, "active_brand_id": active_id, "active_brand": active_brand, "brands": brands})
                return
            self.send_json({"ok": False, "error": "不支援的 brands action"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/integrations/alleyverse/sync":
            res = av_connector.pull_workspace(cfg, ALLEYVERSE_CACHE_FILE, project_dir=PROJECT_DIR)
            if not res.get("ok"):
                err_code = HTTPStatus.PAYMENT_REQUIRED if res.get("subscription_required") else HTTPStatus.BAD_REQUEST
                self.send_json(res, err_code)
                return
            imported = 0
            if payload.get("sync_brands", True):
                for cl in res.get("clients") or []:
                    cid = f"av-{cl['id']}"
                    upsert_custom_brand(
                        {
                            "id": cid,
                            "name": f"{cl['name']}（AlleyVerse）",
                            "mode": "client",
                            "color": cl.get("color") or "#2D5A3D",
                            "projects": cl.get("projects") or [],
                            "source": "alleyverse",
                            "set_active": False,
                        },
                        brief_markdown=None,
                    )
                    imported += 1
            brands, active_id, active_brand = get_brands_context(cfg)
            res["imported_brands"] = imported
            res["brands"] = brands
            res["active_brand_id"] = active_id
            self.send_json(res)
            return

        if path == "/api/integrations/alleyverse/push-content":
            res = av_connector.push_content_item(
                cfg,
                title=str(payload.get("title", "")),
                body_md=str(payload.get("body_md", "")),
                pillar=str(payload.get("pillar", "")),
                platforms=payload.get("platforms") or ["Threads"],
                status=str(payload.get("status", "draft")),
                publish_date=str(payload.get("publish_date", "")),
                project_dir=PROJECT_DIR,
            )
            err_code = HTTPStatus.PAYMENT_REQUIRED if res.get("subscription_required") else HTTPStatus.BAD_REQUEST
            self.send_json(res, HTTPStatus.OK if res.get("ok") else err_code)
            return

        if path == "/api/sops/run":
            sop_id = str(payload.get("sop_id", "")).strip().lower()
            brands, active_id, active_brand = get_brands_context(cfg)
            req_bid = str(payload.get("brand_id", "")).strip()
            brand_cfg = next((b for b in brands if b["id"] == req_bid), active_brand)
            requested_engine = str(payload.get("engine", "auto")).strip() or "auto"

            own_sop = custom_sops.find(custom_sops.load(CUSTOM_SOPS_FILE), sop_id)
            if not own_sop and sop_id not in sop_engine.SOP_IDS:
                self.send_json({"ok": False, "error": "找不到這條 SOP，可能已被刪除，請重新整理後再試"}, HTTPStatus.BAD_REQUEST)
                return
            own_values: dict[str, str] = {}
            if own_sop:
                try:
                    own_values = custom_sops.field_values(own_sop, payload)
                except ValueError as ve:
                    self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                    return
            if req_bid and brand_cfg.get("id") != req_bid:
                # Never fall back to another brand: that would mix client contexts
                self.send_json({"ok": False, "error": f"找不到品牌：{req_bid}，請重新整理後再試"}, HTTPStatus.BAD_REQUEST)
                return

            source_text, has_upload, warnings = collect_sop_sources(
                payload, sop_engine.SOURCE_CHAR_LIMITS.get(sop_id, sop_engine.DEFAULT_SOURCE_LIMIT), cfg, ws_root
            )
            url_field, url_max = sop_engine.SOP_URL_FIELDS.get(sop_id, ("", 0))
            urls = source_tools.split_urls(payload.get(url_field), url_max) if url_field else []
            if sop_id == "sop-05" and not urls and re.match(r"^https?://\S+$", str(payload.get("page_url_or_copy") or "").strip()):
                urls = [str(payload["page_url_or_copy"]).strip()]
            if own_sop:
                urls = source_tools.split_urls(custom_sops.url_text(own_sop, own_values), 5)
            pages = source_tools.fetch_pages(urls)
            for pg in pages:
                if not pg.get("ok"):
                    warnings.append(f"{pg['url'][:60]}：{pg.get('error')}")
                elif pg.get("thin"):
                    warnings.append(f"{pg['url'][:60]}：可讀文字極少，疑似由 JavaScript 渲染")
            page_chars = 6000 if len(pages) <= 1 else 3500
            web_text = "\n\n".join(source_tools.format_page_block(pg, page_chars) for pg in pages)

            review_memory = ""
            if sop_id == "sop-06" or (sop_id == "sop-04" and payload.get("use_review_memory", True)):
                review_memory = sop_engine.read_review_memory(SOP_MEMORY_DIR, brand_cfg["id"]).get("content", "")

            spec = custom_sops.build_spec(own_sop, brand_cfg, own_values, source_text, web_text) if own_sop else sop_engine.build_sop_spec(
                sop_id,
                brand_cfg=brand_cfg,
                payload=payload,
                source_text=source_text,
                web_text=web_text,
                urls=urls,
                review_memory=review_memory,
            )

            sop_label = spec["sop_meta"].get("code") or sop_id.upper()
            agents_by_id = {a["id"]: a for a in cfg.get("agents", [])}
            agent_cfg = agents_by_id.get(spec["agent_id"]) or (cfg.get("agents") or DEFAULT_CONFIG["agents"])[0]
            skills_index = scan_skills().get("skills", [])
            mounted = skill_router.resolve_sop_skills(
                sop_id, brand_cfg, skills_index, spec["capabilities"], hints=spec["hints"], agent_id=spec["agent_id"]
            )
            spec["sop_meta"]["mounted_skills"] = [m["id"] for m in mounted["mounts"]]

            ok, res = runner.start_local_run(
                task_text=spec["task_text"],
                agent_cfg=agent_cfg,
                requested_engine=requested_engine,
                skill_id=mounted["primary_skill"],
                config=cfg,
                project_dir=PROJECT_DIR,
                workspace_root=ws_root,
                runs_dir=RUNS_DIR,
                skills_index=skills_index,
                on_complete=_on_local_run_complete,
                brand_cfg=brand_cfg,
                extra_skill_ids=mounted["extra_skills"],
                extra_context=spec["extra_context"],
                sop_meta=spec["sop_meta"],
                untrusted_input=bool(pages) or has_upload,
            )
            if not ok or not isinstance(res, dict):
                self.send_json({"ok": False, "error": str(res)}, HTTPStatus.SERVICE_UNAVAILABLE)
                return

            with _STATE_LOCK:
                office = load_office_state()
                now_short = now_tw().strftime("%Y-%m-%d %H:%M")
                office.setdefault("running_tasks", []).insert(0, {
                    "id": res["id"],
                    "agent_id": agent_cfg["id"],
                    "agent_name": agent_cfg["name"],
                    "title": f"[{sop_label} · {brand_cfg['name']}] {res['task_text'][:36]}",
                    "engine": res["engine_label"].upper(),
                    "pct": 15,
                    "status": "running",
                    "is_real_run": True,
                    "started_at": now_short,
                    "updated_at": now_short,
                })
                office.setdefault("agent_tasks", {})[agent_cfg["id"]] = {
                    "status": "running",
                    "engine": res["engine_label"].upper(),
                    "last_run_id": res["id"],
                    "task": {
                        "title": f"[{sop_label}] {res['task_text'][:34]}",
                        "pct": 15,
                        "steps": [
                            {"label": f"已載入品牌大腦（{brand_cfg['name']}）與產線 Skills", "state": "done"},
                            {"label": f"透過本機 {res['engine_label']} 執行 {sop_label} 中...", "state": "running"},
                            {"label": "產出成品並釘上拍板白板（含發布／飛輪出口）", "state": "pending"},
                        ],
                        "summary": f"🚀 {sop_label} 產線真實執行中（品牌：{brand_cfg['name']}）",
                    },
                }
                save_office_state(office)
            self.send_json({"ok": True, "sop_id": sop_id, "brand": brand_cfg, "run": res, "skills": mounted, "warnings": warnings})
            return

        if path == "/api/crew":
            try:
                names = crew.validate(payload.get("names"), load_config(custom_names=False).get("agents") or [])
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            _atomic_write_json(CREW_FILE, {"names": names})
            self.send_json({"ok": True, "names": names})
            return

        if path == "/api/sops/custom":
            try:
                own = custom_sops.load(CUSTOM_SOPS_FILE, strict=True)
                agent_ids = {a["id"] for a in (cfg.get("agents") or DEFAULT_CONFIG["agents"])}
                open_id = custom_sops.apply_action(own, payload, agent_ids)
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            _atomic_write_json(CUSTOM_SOPS_FILE, own)
            self.send_json({"ok": True, "open_id": open_id})
            return

        if path == "/api/sops/upload-source":
            try:
                rec = source_tools.save_upload(SOP_UPLOAD_DIR, str(payload.get("filename") or ""), str(payload.get("data_base64") or ""))
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({"ok": True, **rec})
            return

        if path == "/api/sops/fetch-url":
            urls = source_tools.split_urls(payload.get("url"), 1)
            if not urls:
                self.send_json({"ok": False, "error": "請先輸入網址"}, HTTPStatus.BAD_REQUEST)
                return
            page = source_tools.fetch_page(urls[0])
            self.send_json(page, HTTPStatus.BAD_REQUEST if page.get("blocked") else HTTPStatus.OK)
            return

        if path == "/api/sops/official-metrics":
            brands, _, _ = get_brands_context(cfg)
            bid = str(payload.get("brand_id") or "").strip()
            if not any(b["id"] == bid for b in brands):
                self.send_json({"ok": False, "error": "找不到指定品牌"}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({"ok": True, **publisher.build_brand_metrics_table(PUBLISH_QUEUE_FILE, bid)})
            return

        if path in ("/api/sops/extract-copy", "/api/sops/update-brand-brain"):
            try:
                rp = resolve_path(str(payload.get("file_path") or "").strip() or "-", ws_root)
            except Exception:
                rp = None
            if rp is None or not is_path_allowed(rp, cfg) or not rp.is_file() or rp.suffix.lower() != ".md":
                self.send_json({"ok": False, "error": "找不到產出檔案或超出允許路徑"}, HTTPStatus.FORBIDDEN)
                return
            md_text = rp.read_text(encoding="utf-8", errors="replace")

            if path == "/api/sops/extract-copy":
                text = sop_engine.extract_copy_text(md_text, str(payload.get("marker") or "").strip().upper())
                if not text:
                    self.send_json({"ok": False, "error": "這份產出沒有可複製的標記區段（可能是舊版產出或未勾選該項），請開啟全文手動複製"}, HTTPStatus.NOT_FOUND)
                    return
                self.send_json({"ok": True, "text": text})
                return

            # The file itself says which brand it belongs to; the active brand may have changed since the run
            brands, _, _ = get_brands_context(cfg)
            file_bid = sop_engine.frontmatter_value(md_text, "brand_id")
            brand_cfg = next((b for b in brands if b["id"] == file_bid), None)
            if not brand_cfg:
                self.send_json({"ok": False, "error": "這份產出沒有對應到現有品牌，無法寫回"}, HTTPStatus.BAD_REQUEST)
                return
            try:
                with _STATE_LOCK:
                    dest = sop_engine.update_brand_brain(
                        PROJECT_DIR, brand_cfg, sop_engine.frontmatter_value(md_text, "sop_id").lower(), md_text
                    )
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({
                "ok": True,
                "path": str(dest),
                "brand_name": brand_cfg["name"],
                "message": f"已寫回【{brand_cfg['name']}】品牌大腦（{dest.name}），之後的 SOP 會自動帶入",
            })
            return

        if path == "/api/sops/publish":
            target = str(payload.get("target", "")).strip().lower()
            raw_fp = str(payload.get("file_path", "")).strip()
            if not raw_fp:
                self.send_json({"ok": False, "error": "缺少 file_path"}, HTTPStatus.BAD_REQUEST)
                return
            p = Path(raw_fp).expanduser()
            if not p.is_absolute():
                p = ws_root / p
            try:
                rp = p.resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            if not is_path_allowed(rp, cfg) or not rp.exists() or not rp.is_file():
                self.send_json({"ok": False, "error": "找不到檔案或超出允許路徑"}, HTTPStatus.FORBIDDEN)
                return

            md_text = rp.read_text(encoding="utf-8", errors="replace")
            title_auto, body_clean = sop_engine.extract_title_and_body(md_text, fallback_title=rp.stem)
            title = str(payload.get("title") or title_auto).strip()
            pillar = str(payload.get("pillar") or "").strip()
            platforms = payload.get("platforms") or ["Threads", "IG"]

            if target == "obsidian":
                inbox_dir = ws_root / "Obsidian Vault" / "Inbox"
                dest_dir = inbox_dir if inbox_dir.parent.exists() else (DATA_DIR / "published")
                dest_dir.mkdir(parents=True, exist_ok=True)
                dest = dest_dir / f"{today_tw_str()}_{rp.name}"
                dest.write_text(md_text, encoding="utf-8")
                self.send_json({"ok": True, "target": "obsidian", "path": str(dest), "message": f"已存檔至 {dest.name}"})
                return

            if target == "hub_todos":
                is_sop05 = sop_engine.frontmatter_value(md_text, "sop_id").lower() == "sop-05"
                src_code, src_label = ("SOP-05", "P0 修改項") if is_sop05 else ("SOP-09", "會議待辦")
                extracted = (
                    sop_engine.extract_p0_items(md_text) if is_sop05 else sop_engine.extract_sop09_action_items(md_text, max_items=12)
                )
                if not extracted:
                    need = "P0 修改清單" if is_sop05 else "「② 我方待辦」或條列清單"
                    self.send_json({"ok": False, "error": f"這份檔案中沒有找到可匯入的待辦項目（請確認含{need}）"}, HTTPStatus.BAD_REQUEST)
                    return
                with _STATE_LOCK:
                    office = load_office_state()
                    existing_todos = office.setdefault("todos", [])
                    existing_texts = {str(t.get("text", "")).strip().lower() for t in existing_todos}
                    ts = int(time.time() * 1000)
                    added: list[dict[str, Any]] = []
                    for idx, item in enumerate(extracted):
                        todo_text = f"[{src_code}] {item['text']}"
                        if todo_text.lower() in existing_texts:
                            continue
                        rec = {
                            "id": f"t_{src_code.lower().replace('-', '')}_{ts}_{idx}",
                            "scope": "office",
                            "dept": item.get("dept") or "業務合作部",
                            "text": todo_text,
                            "done": False,
                            "file_path": str(rp),
                        }
                        existing_todos.insert(0, rec)
                        existing_texts.add(todo_text.lower())
                        added.append(rec)
                    save_office_state(office)
                msg = (
                    f"已將 {len(added)} 項{src_label}匯入「總覽 HUB 整合待辦總表」！"
                    if added
                    else f"這份產出的{src_label}都已經在 HUB 待辦總表裡了（未重複匯入）。"
                )
                self.send_json({"ok": True, "target": "hub_todos", "added_count": len(added), "todos": existing_todos, "message": msg})
                return

            if target == "alleyverse":
                res = av_connector.push_content_item(
                    cfg,
                    title=title,
                    body_md=body_clean,
                    pillar=pillar,
                    platforms=platforms,
                    status=str(payload.get("status", "draft")),
                    publish_date=str(payload.get("publish_date", "")),
                    project_dir=PROJECT_DIR,
                )
                err_code = HTTPStatus.PAYMENT_REQUIRED if res.get("subscription_required") else HTTPStatus.BAD_REQUEST
                self.send_json(res, HTTPStatus.OK if res.get("ok") else err_code)
                return

            if target == "direct_publish":
                self.send_json({
                    "ok": False,
                    "reserved": True,
                    "target": "direct_publish",
                    "error": "直發出口已預留（Level 2 審批保護）：請先在連線與金鑰中心設定 Threads／Meta 金鑰。",
                }, HTTPStatus.NOT_IMPLEMENTED)
                return

            self.send_json({"ok": False, "error": f"未知的發布目標：{target}"}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/agent/task-reset":
            all_agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            agents_by_id = {a["id"]: a for a in all_agents}
            raw_aid = str(payload.get("agent_id") or "").strip()
            aid = skill_router.resolve_agent_id(raw_aid, set(agents_by_id.keys())) if raw_aid else ""
            if not aid or aid not in agents_by_id:
                self.send_json({"ok": False, "error": "找不到指定的同事代號"}, HTTPStatus.BAD_REQUEST)
                return
            agent_cfg = agents_by_id[aid]
            office = load_office_state()
            office.setdefault("agent_tasks", {})[aid] = {
                "status": "idle",
                "engine": str(agent_cfg.get("preferred_engine", "AUTO")).upper(),
                "task": {
                    "title": "待命中（隨時可討論或立項）",
                    "pct": 0,
                    "steps": [{"label": "目前待命中，可在下方對話框先討論再立項", "state": "pending"}],
                    "summary": "目前無進行中任務，隨時可在下方對話框開始討論。",
                },
            }
            office["running_tasks"] = [
                t for t in (office.get("running_tasks") or [])
                if not (t.get("agent_id") == aid and t.get("status") != "running")
            ]
            save_office_state(office)
            self.send_json({"ok": True, "agent_id": aid, "agent_task": office["agent_tasks"][aid]})
            return

        if path == "/api/chat":
            text = str(payload.get("text", "")).strip()
            if not text:
                self.send_json({"ok": False, "error": "對話內容不可為空"}, HTTPStatus.BAD_REQUEST)
                return

            office = load_office_state()
            all_agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            agents_by_id = {a["id"]: a for a in all_agents}
            raw_aid = str(payload.get("agent_id") or payload.get("target_id") or "cosmo").strip() or "cosmo"
            aid = skill_router.resolve_agent_id(raw_aid, set(agents_by_id.keys()))
            agent_cfg = agents_by_id.get(aid) or all_agents[0]
            requested_engine = str(payload.get("engine", "auto")).strip() or "auto"
            hint_skill_id = str(payload.get("skill_id", "")).strip()

            brands, _active_id, active_brand = get_brands_context(cfg)
            req_bid = str(payload.get("brand_id", "")).strip()
            brand_cfg = next((b for b in brands if b["id"] == req_bid), active_brand)
            skills_index = scan_skills().get("skills", [])

            chat_data = load_agent_chat(aid)
            active_th = chat_data["active_thread"]
            history = list(active_th.get("messages") or [])

            res = runner.run_quick_chat(
                message=text,
                history=history,
                agent_cfg=agent_cfg,
                all_agents=all_agents,
                current_agent_state=(office.get("agent_tasks") or {}).get(aid),
                requested_engine=requested_engine,
                config=cfg,
                project_dir=PROJECT_DIR,
                workspace_root=ws_root,
                brand_cfg=brand_cfg,
                skills_index=skills_index,
            )
            if not res.get("ok"):
                self.send_json({"ok": False, "error": res.get("error", "對談引擎無法回應")}, HTTPStatus.SERVICE_UNAVAILABLE)
                return

            now_d = today_tw_str()
            now_short = now_tw().strftime("%H:%M")
            now_iso = now_tw_iso()
            with _STATE_LOCK:
                # 等 AI 回覆的這段時間，話題可能已被封存、切換或多了新訊息：重讀最新內容，寫回原本那個話題。
                chat_data = load_agent_chat(aid)
                threads = [chat_data["active_thread"], *(chat_data.get("archived_threads") or [])]
                active_th = next((t for t in threads if t.get("id") == active_th.get("id")), chat_data["active_thread"])
                msgs = list(active_th.get("messages") or [])
                msgs.append({"role": "user", "text": text, "date": now_d, "at": now_short, "ts": now_iso, "engine": ""})
                msgs.append({
                    "role": "assistant",
                    "text": res["reply"],
                    "date": now_d,
                    "at": now_short,
                    "ts": now_iso,
                    "engine": res.get("engine_label", ""),
                })
                active_th["messages"] = msgs[-200:]

                prop = res.get("proposal")
                if isinstance(prop, dict):
                    prop_aid = skill_router.resolve_agent_id(str(prop.get("agent_id") or aid), set(agents_by_id.keys()))
                    prop_agent = agents_by_id.get(prop_aid) or agent_cfg
                    prop["agent_id"] = prop_aid
                    prop["agent_name"] = prop_agent.get("name", prop_aid)
                    if hint_skill_id and not prop.get("skill_id"):
                        prop["skill_id"] = hint_skill_id
                    active_th["proposal"] = prop
                    if prop.get("title"):
                        active_th["title"] = str(prop["title"])[:28]

                if not active_th.get("title") or active_th.get("title") == "目前對話":
                    active_th["title"] = runner.clean_task_title(text, max_len=26) or "目前對話"

                save_agent_chat(aid, chat_data)
            if res.get("tokens_total", 0) > 0:
                record_token_usage(str(res.get("engine_actual", "claude")), aid, int(res.get("tokens_total", 0)))

            out_payload = build_chat_payload(aid, chat_data)
            out_payload.update({
                "agent_name": agent_cfg.get("name", aid),
                "reply": res["reply"],
                "engine_actual": res.get("engine_actual", ""),
                "engine_label": res.get("engine_label", ""),
                "fallback_note": res.get("fallback_note", ""),
                "tokens_total": int(res.get("tokens_total", 0)),
            })
            self.send_json(out_payload)
            return

        if path == "/api/chat/archive":
            all_agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            agents_by_id = {a["id"]: a for a in all_agents}
            raw_aid = str(payload.get("agent_id") or "cosmo").strip() or "cosmo"
            aid = skill_router.resolve_agent_id(raw_aid, set(agents_by_id.keys()))
            custom_title = str(payload.get("title") or "").strip()[:32]

            chat_data = load_agent_chat(aid)
            active_th = chat_data.get("active_thread") or _new_chat_thread()
            if active_th.get("messages"):
                arch = dict(active_th)
                if custom_title:
                    arch["title"] = custom_title
                elif not arch.get("title") or arch.get("title") == "目前對話":
                    first_u = next((m.get("text", "") for m in arch["messages"] if m.get("role") == "user"), "")
                    arch["title"] = runner.clean_task_title(first_u, max_len=26) or f"{today_tw_str()} 對話"
                arch["archived_at"] = now_tw().strftime("%Y-%m-%d %H:%M")
                arch["proposal"] = None
                chat_data.setdefault("archived_threads", []).insert(0, arch)
            chat_data["active_thread"] = _new_chat_thread("目前對話")
            save_agent_chat(aid, chat_data)
            self.send_json(build_chat_payload(aid, chat_data))
            return

        if path == "/api/chat/restore":
            all_agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            agents_by_id = {a["id"]: a for a in all_agents}
            raw_aid = str(payload.get("agent_id") or "cosmo").strip() or "cosmo"
            aid = skill_router.resolve_agent_id(raw_aid, set(agents_by_id.keys()))
            thread_id = str(payload.get("thread_id") or "").strip()

            chat_data = load_agent_chat(aid)
            archived = list(chat_data.get("archived_threads") or [])
            idx = next((i for i, th in enumerate(archived) if th.get("id") == thread_id), -1)
            if idx < 0:
                self.send_json({"ok": False, "error": "找不到指定的過往話題"}, HTTPStatus.NOT_FOUND)
                return

            chosen = archived.pop(idx)
            cur_active = chat_data.get("active_thread") or _new_chat_thread()
            if cur_active.get("messages"):
                cur_active["archived_at"] = now_tw().strftime("%Y-%m-%d %H:%M")
                archived.insert(0, cur_active)
            chat_data["archived_threads"] = archived
            chat_data["active_thread"] = chosen
            save_agent_chat(aid, chat_data)
            self.send_json(build_chat_payload(aid, chat_data))
            return

        if path == "/api/chat/clear":
            all_agents = cfg.get("agents") or DEFAULT_CONFIG["agents"]
            agents_by_id = {a["id"]: a for a in all_agents}
            raw_aid = str(payload.get("agent_id") or "cosmo").strip() or "cosmo"
            aid = skill_router.resolve_agent_id(raw_aid, set(agents_by_id.keys()))
            proposal_only = bool(payload.get("proposal_only", False))
            chat_data = load_agent_chat(aid)
            active_th = chat_data["active_thread"]
            if proposal_only:
                active_th["proposal"] = None
            else:
                chat_data["active_thread"] = _new_chat_thread("目前對話")
            save_agent_chat(aid, chat_data)
            self.send_json(build_chat_payload(aid, chat_data))
            return

        if path == "/api/dispatch":
            text = str(payload.get("text", "")).strip()
            if not text:
                self.send_json({"ok": False, "error": "派工內容不可為空"}, HTTPStatus.BAD_REQUEST)
                return

            target_id = str(payload.get("target_id", "cosmo")).strip() or "cosmo"
            agents_by_id = {a["id"]: a for a in cfg.get("agents", [])}
            resolved_aid = skill_router.resolve_agent_id(target_id, set(agents_by_id.keys()))
            agent_cfg = agents_by_id.get(resolved_aid) or (cfg.get("agents") or DEFAULT_CONFIG["agents"])[0]
            target_name = str(payload.get("target_name") or agent_cfg.get("name", "Cosmo 總長"))
            requested_engine = str(payload.get("engine", "auto")).strip() or "auto"
            skill_id = str(payload.get("skill_id", "")).strip()
            run_local = payload.get("run_local", bool(cfg.get("runner", {}).get("enabled", True)))
            raw_task_title = str(payload.get("task_title") or "").strip()
            clean_title = raw_task_title[:48] if raw_task_title else runner.clean_task_title(text, max_len=36)
            add_todo = bool(payload.get("add_todo", False))
            from_chat_aid = str(payload.get("from_chat_agent_id") or "").strip()

            record: dict[str, Any] = {
                "id": f"dsp_{int(now_tw().timestamp() * 1000)}",
                "run_id": "",
                "created_at": now_tw_iso(),
                "map": payload.get("map", "office"),
                "speaker_id": payload.get("speaker_id", "cosmo"),
                "target_id": agent_cfg["id"],
                "target_name": target_name,
                "engine": requested_engine,
                "skill_id": skill_id,
                "task_title": clean_title,
                "text": text,
                "status": "queued",
                "n8n_detail": "",
            }

            n8n_cfg = load_office_state().get("n8n", {})
            mode = "local_queue"
            run_info: dict[str, Any] | None = None

            if n8n_cfg.get("enabled") and n8n_cfg.get("webhook_url") and not payload.get("force_local"):
                ok, detail = forward_to_n8n(n8n_cfg["webhook_url"], record)
                record["status"] = "sent_to_n8n" if ok else "n8n_failed"
                record["n8n_detail"] = detail
                mode = "n8n" if ok else "n8n_failed"
            elif run_local:
                skills_index = scan_skills().get("skills", [])
                brands, active_id, active_brand = get_brands_context(cfg)
                req_bid = str(payload.get("brand_id", "")).strip()
                brand_cfg = next((b for b in brands if b["id"] == req_bid), active_brand)
                ok, res = runner.start_local_run(
                    task_text=text,
                    agent_cfg=agent_cfg,
                    requested_engine=requested_engine,
                    skill_id=skill_id,
                    config=cfg,
                    project_dir=PROJECT_DIR,
                    workspace_root=ws_root,
                    runs_dir=RUNS_DIR,
                    skills_index=skills_index,
                    on_complete=_on_local_run_complete,
                    brand_cfg=brand_cfg,
                    sop_meta={"title_hint": clean_title},
                )
                if ok and isinstance(res, dict):
                    run_info = res
                    mode = "local_runner"
                    record["run_id"] = res["id"]
                    record["engine"] = res["engine_label"]
                    record["skill_id"] = res.get("skill_id", skill_id)
                    record["status"] = "running"

                    with _STATE_LOCK:
                        now_short = now_tw().strftime("%Y-%m-%d %H:%M")
                        office = load_office_state()
                        office.setdefault("running_tasks", []).insert(0, {
                            "id": res["id"],
                            "agent_id": agent_cfg["id"],
                            "agent_name": agent_cfg["name"],
                            "title": clean_title,
                            "engine": res["engine_label"].upper(),
                            "pct": 15,
                            "status": "running",
                            "is_real_run": True,
                            "started_at": now_short,
                            "updated_at": now_short,
                        })
                        office.setdefault("agent_tasks", {})[agent_cfg["id"]] = {
                            "status": "running",
                            "engine": res["engine_label"].upper(),
                            "last_run_id": res["id"],
                            "task": {
                                "title": clean_title,
                                "pct": 15,
                                "steps": [
                                    {"label": "已載入品牌大腦與 Skill 規範" + (f"（{res['skill_id']}）" if res.get("skill_id") else ""), "state": "done"},
                                    {"label": f"正在呼叫本機 {res['engine_label']} 真實執行中...", "state": "running"},
                                    {"label": "完成後自動產出 Markdown 並釘上拍板白板", "state": "pending"},
                                ],
                                "summary": (f"ℹ️ {res['fallback_note']}｜" if res.get("fallback_note") else "")
                                + f"真實執行中（ID: {res['id']}），完成後會自動把成品放到左上角拍板白板。",
                            },
                        }
                        if add_todo:
                            office.setdefault("todos", []).insert(0, {
                                "id": f"t_{int(now_tw().timestamp() * 1000)}",
                                "scope": "office",
                                "dept": agent_cfg.get("dept", "總長辦公室"),
                                "text": f"[{agent_cfg['name']}] {clean_title}",
                                "done": False,
                            })
                        if from_chat_aid:
                            c_aid = skill_router.resolve_agent_id(from_chat_aid, set(agents_by_id.keys()))
                            c_data = load_agent_chat(c_aid)
                            c_th = c_data["active_thread"]
                            c_th["proposal"] = None
                            c_msgs = list(c_th.get("messages") or [])
                            c_msgs.append({
                                "role": "system",
                                "text": f"🚀 已確認立項並開跑：《{clean_title}》（指派給 {agent_cfg['name']}）",
                                "date": today_tw_str(),
                                "at": now_tw().strftime("%H:%M"),
                                "ts": now_tw_iso(),
                                "engine": "",
                            })
                            c_th["messages"] = c_msgs[-200:]
                            save_agent_chat(c_aid, c_data)
                        save_office_state(office)
                else:
                    mode = "runner_unavailable"
                    record["status"] = "failed"
                    record["error"] = str(res)

            with _STATE_LOCK:
                queue = load_dispatch_queue()
                queue.insert(0, record)
                save_dispatch_queue(queue)
                write_summary_files(load_state(), queue)

            if mode == "runner_unavailable":
                self.send_json({"ok": False, "mode": mode, "error": record.get("error", "執行引擎無法啟動"), "record": record}, HTTPStatus.SERVICE_UNAVAILABLE)
                return

            self.send_json({"ok": True, "mode": mode, "record": record, "run": run_info})
            return

        if path == "/api/outputs/delete":
            raw_p = str(payload.get("path", "")).strip()
            if not raw_p:
                self.send_json({"ok": False, "error": "缺少 path 參數"}, HTTPStatus.BAD_REQUEST)
                return
            try:
                rp = Path(raw_p).expanduser().resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            out_dir = get_runner_output_dir(cfg).resolve()
            pub_dir = (DATA_DIR / "published").resolve()
            deletable_roots = [out_dir, pub_dir, RUNS_DIR.resolve()]
            if not any(rp.is_relative_to(r) for r in deletable_roots):
                self.send_json({"ok": False, "error": "安全限制：僅允許刪除 AI 輸出產出目錄內的檔案"}, HTTPStatus.FORBIDDEN)
                return
            if not rp.exists() or not rp.is_file():
                self.send_json({"ok": False, "error": "找不到指定檔案"}, HTTPStatus.NOT_FOUND)
                return
            try:
                rp.unlink()
            except Exception as exc:
                self.send_json({"ok": False, "error": f"刪除失敗：{exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)
                return
            self.send_json({"ok": True, "deleted": str(rp)})
            return

        if path == "/api/file/open":
            raw_p = str(payload.get("path", "")).strip()
            reveal = bool(payload.get("reveal", False))
            if not raw_p:
                self.send_json({"ok": False, "error": "缺少 path 參數"}, HTTPStatus.BAD_REQUEST)
                return
            p = Path(raw_p).expanduser()
            if not p.is_absolute():
                p = ws_root / p
            try:
                rp = p.resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            if not is_path_allowed(rp, cfg):
                self.send_json({"ok": False, "error": "僅允許開啟工作區、產出目錄或 Downloads 內的檔案"}, HTTPStatus.FORBIDDEN)
                return
            if not rp.exists():
                self.send_json({"ok": False, "error": f"找不到檔案：{rp}"}, HTTPStatus.NOT_FOUND)
                return
            sys_os = __import__("platform").system()
            try:
                if sys_os == "Darwin":
                    cmd = ["open", "-R", str(rp)] if reveal else ["open", str(rp)]
                    subprocess.Popen(cmd)
                elif sys_os == "Windows":
                    if reveal:
                        subprocess.Popen(["explorer", "/select,", str(rp)])
                    else:
                        os.startfile(str(rp))  # type: ignore[attr-defined]
                else:
                    target = str(rp.parent) if reveal else str(rp)
                    subprocess.Popen(["xdg-open", target])
            except Exception as exc:
                self.send_json({"ok": False, "error": f"無法呼叫系統開啟檔案：{exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)
                return
            self.send_json({"ok": True, "opened": str(rp)})
            return

        if path == "/api/onboarding/setup":
            company_name = str(payload.get("company_name", "")).strip()[:60]
            owner_name = str(payload.get("owner_name", "")).strip()[:40]
            brand_name = str(payload.get("brand_name", "")).strip()[:60] or company_name
            brand_summary = str(payload.get("brand_summary", "")).strip()[:1200]
            voice_rule = str(payload.get("voice_rule", "")).strip()[:240]
            raw_pillars = payload.get("pillars")
            pillars = [str(x).strip()[:24] for x in (raw_pillars if isinstance(raw_pillars, list) else []) if str(x).strip()][:6]

            if not company_name or not owner_name:
                self.send_json({"ok": False, "error": "請填寫公司／工作室名稱與你的稱呼"}, HTTPStatus.BAD_REQUEST)
                return

            with _STATE_LOCK:
                if CONFIG_FILE.exists():
                    try:
                        cur_cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
                    except Exception:
                        cur_cfg = load_config(custom_names=False)
                else:
                    cur_cfg = load_config(custom_names=False)

                cur_cfg["company_name"] = company_name
                cur_cfg["owner_name"] = owner_name
                brands = cur_cfg.get("brands") or []
                if brands and isinstance(brands[0], dict):
                    brands[0]["name"] = brand_name or company_name
                    if voice_rule:
                        brands[0]["voice_rule"] = voice_rule
                    if pillars:
                        brands[0]["pillars"] = pillars
                    cur_cfg["active_brand_id"] = brands[0].get("id", "my-brand")
                _atomic_write_json(CONFIG_FILE, cur_cfg)

                bp_path = PROJECT_DIR / "brand-profile.md"
                if brand_summary or not bp_path.exists():
                    md_lines = [
                        f"# {brand_name or company_name} — 品牌大腦（Brand Profile）",
                        "",
                        f"- **創辦人／負責人**：{owner_name}",
                        f"- **品牌／公司名稱**：{brand_name or company_name}",
                        f"- **語氣與風格規範**：{voice_rule or '自然口語、務實直接、避免空洞官腔'}",
                        f"- **核心內容支柱**：{', '.join(pillars) if pillars else '實戰紀錄, 核心觀點, 產品服務, 客戶案例'}",
                        "",
                        "## 品牌定位與目標受眾",
                        brand_summary or "（之後可隨時回來補充你的目標客群、主打服務與成功案例。）",
                        "",
                    ]
                    bp_path.write_text("\n".join(md_lines), encoding="utf-8")

            self.send_json({
                "ok": True,
                "company_name": company_name,
                "owner_name": owner_name,
                "brand_name": brand_name or company_name,
            })
            return

        if path == "/api/file/save":
            raw_p = str(payload.get("path", "")).strip()
            content = payload.get("content")
            approval_id = str(payload.get("approval_id", "")).strip()
            if content is None:
                self.send_json({"ok": False, "error": "缺少 content 內容"}, HTTPStatus.BAD_REQUEST)
                return
            content_str = str(content)

            if approval_id:
                office = load_office_state()
                for ap in office.get("approvals", []):
                    if ap.get("id") == approval_id:
                        ap["draft_content"] = content_str
                        old_done = {it.get("text"): bool(it.get("done")) for it in (ap.get("confirm_items") or []) if isinstance(it, dict)}
                        fresh_items = extract_pending_confirmations(content_str)
                        for it in fresh_items:
                            if it["text"] in old_done:
                                it["done"] = old_done[it["text"]]
                        ap["confirm_items"] = fresh_items
                        save_office_state(office)
                        break

            if not raw_p:
                self.send_json({"ok": True, "saved_to": "draft_state", "saved_at": now_tw().strftime("%H:%M:%S")})
                return

            p = Path(raw_p).expanduser()
            if not p.is_absolute():
                p = ws_root / p
            try:
                rp = p.resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            if not is_save_path_allowed(rp, cfg):
                self.send_json({"ok": False, "error": "基於安全限制，僅允許覆寫 AI 產出、品牌檔、SOP 或 Obsidian 可寫目錄內的純文字檔（禁止覆寫系統設定與唯讀素材庫）"}, HTTPStatus.FORBIDDEN)
                return
            editable_exts = {".md", ".txt", ".csv", ".html", ".yml", ".yaml"}
            if rp.suffix.lower() not in editable_exts:
                self.send_json({"ok": False, "error": f"不支援直接覆寫此格式（{rp.suffix or '無副檔名'}），僅支援純文字／Markdown 檔案"}, HTTPStatus.BAD_REQUEST)
                return
            rp.parent.mkdir(parents=True, exist_ok=True)
            rp.write_text(content_str, encoding="utf-8")
            self.send_json({
                "ok": True,
                "path": str(rp),
                "size": rp.stat().st_size,
                "saved_at": now_tw().strftime("%H:%M:%S"),
            })
            return

        if path == "/api/outputs/rename":
            raw_p = str(payload.get("path", "")).strip()
            new_title = str(payload.get("title", "")).strip()
            if not raw_p or not new_title:
                self.send_json({"ok": False, "error": "缺少檔案路徑或新標題"}, HTTPStatus.BAD_REQUEST)
                return
            p = Path(raw_p).expanduser()
            if not p.is_absolute():
                p = ws_root / p
            try:
                rp = p.resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            if not is_save_path_allowed(rp, cfg) or not rp.exists() or not rp.is_file():
                self.send_json({"ok": False, "error": "找不到檔案或超出允許修改範圍"}, HTTPStatus.FORBIDDEN)
                return
            if rp.suffix.lower() not in {".md", ".txt", ".csv"}:
                self.send_json({"ok": False, "error": f"不支援改寫 {rp.suffix} 檔案標題（僅支援 Markdown / 純文字）"}, HTTPStatus.BAD_REQUEST)
                return
            try:
                clean_title = outputs_catalog.update_output_title(rp, new_title)
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return

            # Sync matching approval card title in office_state if present
            with _STATE_LOCK:
                office = load_office_state()
                changed_ap = False
                for ap in office.get("approvals", []):
                    fp_s = str(ap.get("file_path") or "").strip()
                    if not fp_s:
                        continue
                    try:
                        if Path(fp_s).expanduser().resolve() == rp:
                            prefix_m = re.match(r"^(\[[^\]]+\]\s*)", str(ap.get("title") or ""))
                            ap["title"] = f"{prefix_m.group(1)}{clean_title}" if prefix_m else clean_title
                            changed_ap = True
                    except Exception:
                        continue
                if changed_ap:
                    save_office_state(office)

            self.send_json({"ok": True, "path": str(rp), "title": clean_title})
            return

        if path == "/api/publish/save":
            try:
                item = publisher.upsert_queue_item(
                    queue_file=PUBLISH_QUEUE_FILE,
                    payload=payload,
                    now_tw_fn=now_tw,
                )
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({"ok": True, "item": item, "items": publisher.load_queue(PUBLISH_QUEUE_FILE)})
            return

        if path == "/api/publish/delete":
            iid = str(payload.get("id", "")).strip()
            try:
                ok = publisher.delete_queue_item(PUBLISH_QUEUE_FILE, iid)
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.CONFLICT)
                return
            self.send_json({"ok": ok, "items": publisher.load_queue(PUBLISH_QUEUE_FILE)}, HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND)
            return

        if path == "/api/publish/now":
            iid = str(payload.get("id", "")).strip()
            if not iid and payload.get("text"):
                try:
                    created = publisher.upsert_queue_item(
                        queue_file=PUBLISH_QUEUE_FILE,
                        payload={**payload, "status": "draft"},
                        now_tw_fn=now_tw,
                    )
                    iid = created["id"]
                except ValueError as ve:
                    self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                    return
            ok, result = publisher.execute_publish_item(
                project_dir=PROJECT_DIR,
                queue_file=PUBLISH_QUEUE_FILE,
                item_id=iid,
                now_tw_fn=now_tw,
            )
            if not ok:
                self.send_json({"ok": False, "error": str(result), "items": publisher.load_queue(PUBLISH_QUEUE_FILE)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({"ok": True, "item": result, "items": publisher.load_queue(PUBLISH_QUEUE_FILE)})
            return

        if path == "/api/publish/track":
            iid = str(payload.get("id", "")).strip()
            if payload.get("all"):
                updated_cnt = 0
                errors: list[str] = []
                for it in publisher.load_queue(PUBLISH_QUEUE_FILE):
                    if it.get("status") == "published" and it.get("post_id"):
                        ok, res = publisher.refresh_item_metrics(
                            project_dir=PROJECT_DIR,
                            queue_file=PUBLISH_QUEUE_FILE,
                            item_id=it["id"],
                            now_tw_fn=now_tw,
                        )
                        if ok:
                            updated_cnt += 1
                        else:
                            errors.append(f"{it.get('title', it['id'])[:18]}: {res}")
                self.send_json({
                    "ok": True,
                    "updated": updated_cnt,
                    "errors": errors[:5],
                    "items": publisher.load_queue(PUBLISH_QUEUE_FILE),
                })
                return
            ok, res = publisher.refresh_item_metrics(
                project_dir=PROJECT_DIR,
                queue_file=PUBLISH_QUEUE_FILE,
                item_id=iid,
                now_tw_fn=now_tw,
            )
            if not ok:
                self.send_json({"ok": False, "error": str(res)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({"ok": True, "item": res, "items": publisher.load_queue(PUBLISH_QUEUE_FILE)})
            return

        if path == "/api/publish/export":
            fp, md_content = publisher.export_metrics_report(
                queue_file=PUBLISH_QUEUE_FILE,
                out_dir=SOP_MEMORY_DIR,
                now_tw_fn=now_tw,
            )
            self.send_json({"ok": True, "path": str(fp), "content": md_content})
            return

        if path == "/api/publish/from-file":
            raw_p = str(payload.get("path", "")).strip()
            plat = str(payload.get("platform", "threads")).strip().lower()
            p = Path(raw_p).expanduser()
            if not p.is_absolute():
                p = ws_root / p
            try:
                rp = p.resolve()
            except Exception:
                self.send_json({"ok": False, "error": "路徑無效"}, HTTPStatus.BAD_REQUEST)
                return
            if not is_path_allowed(rp, cfg) or not rp.exists() or not rp.is_file():
                self.send_json({"ok": False, "error": "找不到或無法讀取指定檔案"}, HTTPStatus.FORBIDDEN)
                return
            raw_md = rp.read_text(encoding="utf-8", errors="replace")[:120000]
            try:
                extracted = publisher.extract_social_payload_from_markdown(raw_md, platform=plat, index=max(0, int(payload.get("index") or 0)))
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            fm, _ = _parse_output_frontmatter(rp)
            self.send_json({
                "ok": True,
                "title": fm.get("title") or rp.stem,
                "text": extracted["text"],
                "post_mode": extracted["post_mode"],
                "thread_posts": extracted["thread_posts"],
                "extracted_marker": extracted["extracted_marker"],
                "source_file": str(rp),
            })
            return

        if path == "/api/utm/create":
            try:
                rec = marketing_tools.create_utm_link(
                    utm_file=UTM_LINKS_FILE,
                    payload=payload,
                    now_tw_fn=now_tw,
                )
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({"ok": True, "item": rec, "items": marketing_tools.load_utm_links(UTM_LINKS_FILE)})
            return

        if path == "/api/utm/delete":
            iid = str(payload.get("id", "")).strip()
            ok = marketing_tools.delete_utm_link(UTM_LINKS_FILE, iid)
            self.send_json({"ok": ok, "items": marketing_tools.load_utm_links(UTM_LINKS_FILE)}, HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND)
            return

        if path == "/api/media/upload":
            try:
                rec = marketing_tools.upload_image_base64(
                    project_dir=PROJECT_DIR,
                    assets_file=MEDIA_ASSETS_FILE,
                    filename=str(payload.get("filename") or "cosmos_card.png"),
                    data_base64=str(payload.get("data_base64") or ""),
                    brand_name=str(payload.get("brand_name") or ""),
                    note=str(payload.get("note") or ""),
                    now_tw_fn=now_tw,
                )
            except ValueError as ve:
                self.send_json({"ok": False, "error": str(ve)}, HTTPStatus.BAD_REQUEST)
                return
            except Exception as exc:
                self.send_json({"ok": False, "error": str(exc)}, HTTPStatus.BAD_REQUEST)
                return
            self.send_json({
                "ok": True,
                "item": rec,
                "items": marketing_tools.load_media_assets(MEDIA_ASSETS_FILE),
                "host": marketing_tools.get_image_host_status(PROJECT_DIR),
            })
            return

        if path == "/api/media/delete":
            aid = str(payload.get("id", "")).strip()
            ok = marketing_tools.delete_media_asset(MEDIA_ASSETS_FILE, aid)
            self.send_json({"ok": ok, "items": marketing_tools.load_media_assets(MEDIA_ASSETS_FILE)}, HTTPStatus.OK if ok else HTTPStatus.NOT_FOUND)
            return

        self.send_json({"ok": False, "error": "Unknown API endpoint"}, HTTPStatus.NOT_FOUND)


def _start_publish_scheduler() -> None:
    def _loop() -> None:
        while True:
            try:
                publisher.run_scheduler_tick(
                    project_dir=PROJECT_DIR,
                    queue_file=PUBLISH_QUEUE_FILE,
                    now_tw_fn=now_tw,
                )
            except Exception:
                pass
            time.sleep(30)

    th = threading.Thread(target=_loop, name="cosmos-publish-scheduler", daemon=True)
    th.start()


def main() -> None:
    ensure_data_dir()
    cfg = load_config()
    write_summary_files(load_state(), load_dispatch_queue())
    engines = runner.detect_engines(cfg, PROJECT_DIR)
    ready_names = [e["name"] for e in engines.values() if e["ready"]]
    server = ThreadingHTTPServer((HOST, PORT), CosmosHandler)
    # 佔到連接埠之後才啟動排程：重複開啟第二個伺服器時，不會有兩個排程器搶著發同一篇。
    publisher.recover_interrupted(PUBLISH_QUEUE_FILE, now_tw)
    _start_publish_scheduler()
    print(f"🌌 {cfg.get('company_name', 'Cosmos OS')} 本機伺服器 v2.0 已啟動：http://{HOST}:{PORT}")
    print(f"⚙️  設定檔：{CONFIG_FILE if CONFIG_FILE.exists() else '預設範本 (cosmos.config.example.json)'}")
    print(f"🚀 已就緒執行引擎：{', '.join(ready_names) if ready_names else '尚未偵測到可用引擎'}")
    print(f"📁 拆檔資料目錄：{DATA_DIR}")
    print("按 Ctrl+C 即可停止伺服器。")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n👋 已停止 Cosmos OS 本機伺服器。")
        server.server_close()


if __name__ == "__main__":
    main()
