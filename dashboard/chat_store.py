#!/usr/bin/env python3
"""
Cosmos OS 每位同事獨立對話檔案管理模組（chat_store.py）
- 儲存路徑：dashboard/data/chats/<agent_id>.json
- 支援：舊版 office_state["chat_sessions"] 無痛自動遷移、完整日期時間標記、話題歸檔與還原
"""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

import runner


def agent_chat_path(chats_dir: Path, agent_id: str) -> Path:
    safe_id = re.sub(r"[^a-zA-Z0-9_-]+", "_", (agent_id or "cosmo").strip().lower()).strip("_") or "cosmo"
    return chats_dir / f"{safe_id}.json"


def new_chat_thread(now_tw_fn: Callable[[], datetime], title: str = "目前對話") -> dict[str, Any]:
    now = now_tw_fn()
    return {
        "id": f"th_{int(now.timestamp() * 1000)}",
        "title": title,
        "created_at": now.strftime("%Y-%m-%d"),
        "messages": [],
        "proposal": None,
    }


def normalize_chat_msg(m: dict[str, Any], fallback_date: str) -> dict[str, Any]:
    return {
        "role": str(m.get("role") or "assistant"),
        "text": str(m.get("text") or ""),
        "date": str(m.get("date") or fallback_date),
        "at": str(m.get("at") or ""),
        "ts": str(m.get("ts") or ""),
        "engine": str(m.get("engine") or ""),
    }


def load_agent_chat(
    *,
    chats_dir: Path,
    agent_id: str,
    lock: Any,
    now_tw_fn: Callable[[], datetime],
    load_office_fn: Callable[[], dict[str, Any]],
    atomic_write_fn: Callable[[Path, Any], None],
) -> dict[str, Any]:
    """Load an individual colleague's persistent chat archive (auto-migrates legacy office_state chat_sessions)."""
    with lock:
        chats_dir.mkdir(parents=True, exist_ok=True)
        fp = agent_chat_path(chats_dir, agent_id)
        now = now_tw_fn()
        today_s = now.strftime("%Y-%m-%d")
        now_iso = now.strftime("%Y-%m-%d %H:%M:%S+08:00")

        if fp.exists():
            try:
                data = json.loads(fp.read_text(encoding="utf-8"))
            except Exception:
                data = {}
            if isinstance(data, dict) and isinstance(data.get("active_thread"), dict):
                active = data["active_thread"]
                active.setdefault("id", f"th_{int(now.timestamp() * 1000)}")
                active.setdefault("title", "目前對話")
                active.setdefault("created_at", today_s)
                active["messages"] = [
                    normalize_chat_msg(m, active["created_at"])
                    for m in (active.get("messages") or [])
                    if isinstance(m, dict)
                ]
                active.setdefault("proposal", None)
                data.setdefault("archived_threads", [])
                return data

        office = load_office_fn()
        legacy_sess = (office.get("chat_sessions") or {}).get(agent_id)
        active = new_chat_thread(now_tw_fn, "目前對話")
        if isinstance(legacy_sess, dict):
            raw_msgs = legacy_sess.get("messages") or []
            active["messages"] = [normalize_chat_msg(m, today_s) for m in raw_msgs if isinstance(m, dict)]
            active["proposal"] = legacy_sess.get("proposal")
            if active["messages"]:
                first_u = next((m["text"] for m in active["messages"] if m.get("role") == "user"), "")
                if first_u:
                    active["title"] = runner.clean_task_title(first_u, max_len=26) or "目前對話"

        fresh = {
            "agent_id": agent_id,
            "updated_at": now_iso,
            "active_thread": active,
            "archived_threads": [],
        }
        if active["messages"] or active["proposal"]:
            atomic_write_fn(fp, fresh)
        return fresh


def save_agent_chat(
    *,
    chats_dir: Path,
    agent_id: str,
    data: dict[str, Any],
    lock: Any,
    now_tw_fn: Callable[[], datetime],
    atomic_write_fn: Callable[[Path, Any], None],
) -> None:
    with lock:
        chats_dir.mkdir(parents=True, exist_ok=True)
        now = now_tw_fn()
        data["agent_id"] = agent_id
        data["updated_at"] = now.strftime("%Y-%m-%d %H:%M:%S+08:00")
        active = data.get("active_thread") or new_chat_thread(now_tw_fn)
        active["messages"] = (active.get("messages") or [])[-200:]
        data["active_thread"] = active
        data["archived_threads"] = (data.get("archived_threads") or [])[:30]
        atomic_write_fn(agent_chat_path(chats_dir, agent_id), data)


def build_chat_payload(
    agent_id: str,
    data: dict[str, Any],
    now_tw_fn: Callable[[], datetime],
) -> dict[str, Any]:
    today_s = now_tw_fn().strftime("%Y-%m-%d")
    active = data.get("active_thread") or new_chat_thread(now_tw_fn)
    msgs = active.get("messages") or []
    archived_summary = []
    for th in (data.get("archived_threads") or []):
        t_msgs = th.get("messages") or []
        last_txt = t_msgs[-1].get("text", "")[:70] if t_msgs else ""
        archived_summary.append({
            "id": th.get("id", ""),
            "title": th.get("title", "過往話題"),
            "created_at": th.get("created_at", ""),
            "archived_at": th.get("archived_at", ""),
            "message_count": len(t_msgs),
            "preview": last_txt,
        })
    last_m = msgs[-1] if msgs else {}
    return {
        "ok": True,
        "agent_id": agent_id,
        "thread_id": active.get("id", ""),
        "thread_title": active.get("title", "目前對話"),
        "created_at": active.get("created_at", today_s),
        "messages": msgs,
        "proposal": active.get("proposal"),
        "archived_threads": archived_summary,
        "last_date": last_m.get("date", ""),
        "last_at": last_m.get("at", ""),
        "today": today_s,
    }
