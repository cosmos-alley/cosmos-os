#!/usr/bin/env python3
"""
Cosmos OS 雙層即時 Token 遙測引擎（token_telemetry.py · 零外部依賴）
每個引擎（Claude Code / Gemini / Codex）拆成兩組完全清楚的即時指標：
1. Cosmos 派工統計（cosmos）：從本機 runs/*.json 按日期實算「今日實耗 / 7 日實耗 / 累計實耗 / 派工次數」
2. 本機 CLI / Agent 執行總計（native_cli）：直接掃描本機原生工具最新會話日誌的數值欄位
   - Claude Code：~/.claude/projects/**/*.jsonl（僅讀 numeric message.usage，不讀對話內容）
   - Codex：~/.codex/sessions/**/*.jsonl（讀最新 token_count 的 total_token_usage 與官方 5h/7d rate_limits）
   - Gemini CLI：~/.gemini/tmp/**/chats/*.json（讀 numeric tokens 欄位，無紀錄則回報 0）
內建 15 秒記憶體快取，確保 /api/env 保持毫秒級回應；傳入 force=True 可強制重掃。
"""

from __future__ import annotations

import json
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

TW_TZ = timezone(timedelta(hours=8))

_CACHE_LOCK = threading.RLock()
_NATIVE_CACHE: dict[str, Any] = {"ts": 0.0, "data": None}
_NATIVE_TTL_SECONDS = 15.0


def _parse_iso_to_tw(raw: str) -> datetime | None:
    s = str(raw or "").strip()
    if not s:
        return None
    try:
        if s.endswith("Z"):
            dt = datetime.fromisoformat(s[:-1] + "+00:00")
        else:
            dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=TW_TZ)
        return dt.astimezone(TW_TZ)
    except Exception:
        pass
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[: len(fmt)], fmt).replace(tzinfo=TW_TZ)
        except Exception:
            continue
    return None


def compute_cosmos_dispatch_stats(
    runs: list[dict[str, Any]],
    legacy_usage: dict[str, Any],
    now_dt: datetime,
) -> dict[str, dict[str, Any]]:
    """Aggregate real Cosmos OS dispatch token usage per engine (today / 7d / total / count)."""
    today_str = now_dt.strftime("%Y-%m-%d")
    cutoff_7d = (now_dt - timedelta(days=7)).replace(hour=0, minute=0, second=0, microsecond=0)

    out: dict[str, dict[str, Any]] = {}
    for eid in ("claude", "gemini", "codex"):
        out[eid] = {
            "today_tokens": 0,
            "week_tokens": 0,
            "total_tokens": 0,
            "today_runs": 0,
            "total_runs": 0,
            "last_run_tokens": 0,
            "last_run_at": "",
        }

    for r in runs:
        ek = str(r.get("engine_actual") or "").strip().lower()
        if ek not in out:
            continue
        tok = int(r.get("tokens_total") or 0)
        if tok <= 0:
            tok = int(r.get("tokens_in") or 0) + int(r.get("tokens_out") or 0)
        dt = _parse_iso_to_tw(str(r.get("finished_at") or r.get("started_at") or ""))
        rec = out[ek]
        rec["total_runs"] += 1
        rec["total_tokens"] += tok
        if not rec["last_run_at"] and dt:
            rec["last_run_at"] = dt.strftime("%m/%d %H:%M")
            rec["last_run_tokens"] = tok
        if dt:
            if dt.strftime("%Y-%m-%d") == today_str:
                rec["today_tokens"] += tok
                rec["today_runs"] += 1
            if dt >= cutoff_7d:
                rec["week_tokens"] += tok

    # Preserve higher baseline from legacy token_usage.json if not reset
    eng_legacy = (legacy_usage or {}).get("engines") or {}
    for eid in ("claude", "gemini", "codex"):
        leg = int(eng_legacy.get(eid) or 0)
        if leg > out[eid]["total_tokens"]:
            out[eid]["total_tokens"] = leg

    return out


def _scan_claude_native(now_dt: datetime) -> dict[str, Any]:
    """Scan ~/.claude/projects/**/*.jsonl modified within 7 days for real Claude Code CLI usage."""
    base = Path.home() / ".claude" / "projects"
    today_str = now_dt.strftime("%Y-%m-%d")
    cutoff_7d_ts = (now_dt - timedelta(days=7)).timestamp()

    today_toks = 0
    week_toks = 0
    today_io = 0
    week_io = 0
    sessions_7d = 0
    latest_mtime = 0.0

    if base.exists() and base.is_dir():
        try:
            candidates = []
            for p in base.rglob("*.jsonl"):
                try:
                    st = p.stat()
                    if st.st_mtime >= cutoff_7d_ts:
                        candidates.append((st.st_mtime, p))
                except OSError:
                    continue
            # Cap scan to latest 80 active session files for bounded latency
            candidates.sort(key=lambda x: x[0], reverse=True)
            for mtime, fp in candidates[:80]:
                if mtime > latest_mtime:
                    latest_mtime = mtime
                seen_msg_ids: set[str] = set()
                has_usage = False
                try:
                    with fp.open("r", encoding="utf-8", errors="replace") as fh:
                        for line in fh:
                            if '"usage"' not in line:
                                continue
                            try:
                                obj = json.loads(line)
                            except Exception:
                                continue
                            msg = obj.get("message") if isinstance(obj, dict) else None
                            if not isinstance(msg, dict):
                                continue
                            usage = msg.get("usage")
                            if not isinstance(usage, dict):
                                continue
                            # Deduplicate streamed assistant chunks by message.id
                            mid = str(msg.get("id") or "")
                            if mid:
                                if mid in seen_msg_ids:
                                    continue
                                seen_msg_ids.add(mid)
                            in_t = int(usage.get("input_tokens") or 0)
                            out_t = int(usage.get("output_tokens") or 0)
                            cache_r = int(usage.get("cache_read_input_tokens") or 0)
                            cache_c = int(usage.get("cache_creation_input_tokens") or 0)
                            io_t = in_t + out_t
                            all_t = io_t + cache_r + cache_c
                            if all_t <= 0:
                                continue
                            has_usage = True
                            dt = _parse_iso_to_tw(str(obj.get("timestamp") or ""))
                            if dt is None:
                                dt = datetime.fromtimestamp(mtime, TW_TZ)
                            if dt.timestamp() >= cutoff_7d_ts:
                                week_toks += all_t
                                week_io += io_t
                                if dt.strftime("%Y-%m-%d") == today_str:
                                    today_toks += all_t
                                    today_io += io_t
                except OSError:
                    continue
                if has_usage:
                    sessions_7d += 1
        except OSError:
            pass

    return {
        "available": base.exists(),
        "source": "~/.claude/projects",
        "today_tokens": today_toks,
        "week_tokens": week_toks,
        "today_io_tokens": today_io,
        "week_io_tokens": week_io,
        "sessions_7d": sessions_7d,
        "quota_primary_pct": None,
        "quota_secondary_pct": None,
        "quota_label": "",
        "updated_at": datetime.fromtimestamp(latest_mtime, TW_TZ).strftime("%m/%d %H:%M") if latest_mtime else "",
    }


def _scan_codex_native(now_dt: datetime) -> dict[str, Any]:
    """Scan ~/.codex/sessions/**/*.jsonl modified within 7 days for real Codex usage + official rate_limits."""
    base = Path.home() / ".codex" / "sessions"
    today_str = now_dt.strftime("%Y-%m-%d")
    now_ts = now_dt.timestamp()
    cutoff_7d_ts = (now_dt - timedelta(days=7)).timestamp()

    today_toks = 0
    week_toks = 0
    sessions_7d = 0
    latest_mtime = 0.0
    latest_rl: dict[str, Any] | None = None
    latest_rl_ts = 0.0

    if base.exists() and base.is_dir():
        try:
            all_files = []
            candidates = []
            for p in base.rglob("*.jsonl"):
                try:
                    st = p.stat()
                    all_files.append((st.st_mtime, p))
                    if st.st_mtime >= cutoff_7d_ts:
                        candidates.append((st.st_mtime, p))
                except OSError:
                    continue
            candidates.sort(key=lambda x: x[0], reverse=True)
            # If no Codex session in last 7 days, still inspect the single latest file for rate_limits status
            scan_list = candidates[:60] if candidates else sorted(all_files, key=lambda x: x[0], reverse=True)[:1]
            for mtime, fp in scan_list:
                is_recent_7d = mtime >= cutoff_7d_ts
                if mtime > latest_mtime:
                    latest_mtime = mtime
                session_total = 0
                session_last_dt: datetime | None = None
                try:
                    with fp.open("r", encoding="utf-8", errors="replace") as fh:
                        for line in fh:
                            if '"token_count"' not in line:
                                continue
                            try:
                                obj = json.loads(line)
                            except Exception:
                                continue
                            payload = obj.get("payload") if isinstance(obj, dict) else None
                            if not isinstance(payload, dict):
                                continue
                            info = payload.get("info")
                            if isinstance(info, dict) and is_recent_7d:
                                ttu = info.get("total_token_usage")
                                if isinstance(ttu, dict):
                                    tot = int(ttu.get("total_tokens") or 0)
                                    if tot > session_total:
                                        session_total = tot
                                        session_last_dt = _parse_iso_to_tw(str(obj.get("timestamp") or ""))
                            rl = payload.get("rate_limits")
                            if isinstance(rl, dict) and mtime >= latest_rl_ts:
                                dt_rl = _parse_iso_to_tw(str(obj.get("timestamp") or ""))
                                ts_rl = dt_rl.timestamp() if dt_rl else mtime
                                if ts_rl >= latest_rl_ts:
                                    latest_rl_ts = ts_rl
                                    latest_rl = rl
                except OSError:
                    continue
                if session_total > 0 and is_recent_7d:
                    sessions_7d += 1
                    week_toks += session_total
                    dt_eff = session_last_dt or datetime.fromtimestamp(mtime, TW_TZ)
                    if dt_eff.strftime("%Y-%m-%d") == today_str:
                        today_toks += session_total
        except OSError:
            pass

    prim_pct: float | None = None
    sec_pct: float | None = None
    quota_label = ""
    if isinstance(latest_rl, dict):
        prim = latest_rl.get("primary") or {}
        sec = latest_rl.get("secondary") or {}
        if isinstance(prim, dict) and prim.get("used_percent") is not None:
            resets_at = float(prim.get("resets_at") or 0)
            if resets_at and resets_at <= now_ts:
                prim_pct = 0.0
            else:
                prim_pct = round(float(prim.get("used_percent") or 0), 1)
        if isinstance(sec, dict) and sec.get("used_percent") is not None:
            resets_at_s = float(sec.get("resets_at") or 0)
            if resets_at_s and resets_at_s <= now_ts:
                sec_pct = 0.0
            else:
                sec_pct = round(float(sec.get("used_percent") or 0), 1)
        parts = []
        if prim_pct is not None:
            parts.append(f"5h 額度 {prim_pct:.0f}%")
        if sec_pct is not None:
            parts.append(f"7d 額度 {sec_pct:.0f}%")
        quota_label = " · ".join(parts)

    return {
        "available": base.exists(),
        "source": "~/.codex/sessions",
        "today_tokens": today_toks,
        "week_tokens": week_toks,
        "today_io_tokens": today_toks,
        "week_io_tokens": week_toks,
        "sessions_7d": sessions_7d,
        "quota_primary_pct": prim_pct,
        "quota_secondary_pct": sec_pct,
        "quota_label": quota_label,
        "updated_at": datetime.fromtimestamp(latest_mtime, TW_TZ).strftime("%m/%d %H:%M") if latest_mtime else "",
    }


def _scan_gemini_native(now_dt: datetime) -> dict[str, Any]:
    """Scan ~/.gemini/tmp/**/chats/*.json modified within 7 days for Gemini CLI token stats."""
    base = Path.home() / ".gemini" / "tmp"
    today_str = now_dt.strftime("%Y-%m-%d")
    cutoff_7d_ts = (now_dt - timedelta(days=7)).timestamp()

    today_toks = 0
    week_toks = 0
    sessions_7d = 0
    latest_mtime = 0.0

    if base.exists() and base.is_dir():
        try:
            for fp in base.rglob("*.json"):
                try:
                    st = fp.stat()
                    if st.st_mtime < cutoff_7d_ts or st.st_size > 10_000_000:
                        continue
                except OSError:
                    continue
                try:
                    data = json.loads(fp.read_text(encoding="utf-8", errors="replace"))
                except Exception:
                    continue
                if not isinstance(data, dict) or not isinstance(data.get("messages"), list):
                    continue
                file_toks = 0
                for m in data["messages"]:
                    if not isinstance(m, dict) or not isinstance(m.get("tokens"), dict):
                        continue
                    tk = m["tokens"]
                    t_sum = int(tk.get("total") or 0)
                    if t_sum <= 0:
                        t_sum = int(tk.get("input") or 0) + int(tk.get("output") or 0) + int(tk.get("cached") or 0)
                    if t_sum <= 0:
                        continue
                    file_toks += t_sum
                    dt = _parse_iso_to_tw(str(m.get("timestamp") or "")) or datetime.fromtimestamp(st.st_mtime, TW_TZ)
                    week_toks += t_sum
                    if dt.strftime("%Y-%m-%d") == today_str:
                        today_toks += t_sum
                if file_toks > 0:
                    sessions_7d += 1
                    if st.st_mtime > latest_mtime:
                        latest_mtime = st.st_mtime
        except OSError:
            pass

    return {
        "available": base.exists(),
        "source": "~/.gemini/tmp",
        "today_tokens": today_toks,
        "week_tokens": week_toks,
        "today_io_tokens": today_toks,
        "week_io_tokens": week_toks,
        "sessions_7d": sessions_7d,
        "quota_primary_pct": None,
        "quota_secondary_pct": None,
        "quota_label": "",
        "updated_at": datetime.fromtimestamp(latest_mtime, TW_TZ).strftime("%m/%d %H:%M") if latest_mtime else "",
    }


def scan_native_cli_usage(now_dt: datetime, *, force: bool = False) -> dict[str, dict[str, Any]]:
    """Return cached (15s TTL) native CLI token stats across claude, gemini, and codex."""
    now_mono = time.monotonic()
    with _CACHE_LOCK:
        if not force and _NATIVE_CACHE["data"] is not None and (now_mono - _NATIVE_CACHE["ts"] < _NATIVE_TTL_SECONDS):
            return _NATIVE_CACHE["data"]

    result = {
        "claude": _scan_claude_native(now_dt),
        "gemini": _scan_gemini_native(now_dt),
        "codex": _scan_codex_native(now_dt),
    }
    with _CACHE_LOCK:
        _NATIVE_CACHE["ts"] = time.monotonic()
        _NATIVE_CACHE["data"] = result
    return result
