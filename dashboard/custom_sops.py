#!/usr/bin/env python3
"""
使用者自己的 SOP（custom_sops.py）
- 自建 SOP：名稱、主責同事、輸入欄位、步驟、成品規格，存檔後走和內建 SOP 相同的執行流程
- 起點與隱藏：第一次開啟先選起點，之後可隨時顯示／隱藏任一條
- 存在獨立的 dashboard/data/custom_sops.json（已列入 .gitignore），不和網頁整包存檔的 office_state 混在一起
"""

from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Any

import sop_engine

CUSTOM_ID_RX = re.compile(r"^my-[0-9a-f]{8}$")
CODE_LABEL = "我的 SOP"
FIELD_TYPES = {"text": 600, "textarea": 12000, "url": 1500}  # type -> max characters per run
MAX_CUSTOM, MAX_FIELDS, MAX_STEPS = 50, 8, 12

STARTERS: dict[str, dict[str, Any]] = {
    "client": {"icon": "🤝", "name": "行銷接案", "desc": "定位健檢、競品拆解、會議紀要、提案報價", "sops": ["sop-01", "sop-02", "sop-09", "sop-10"]},
    "creator": {"icon": "✍️", "name": "內容創作者", "desc": "內容飛輪、數據復盤、影音企劃、長文與電子報", "sops": ["sop-04", "sop-06", "sop-11", "sop-12"]},
    "blank": {"icon": "🌱", "name": "從空白開始", "desc": "先不放範本，直接建立你自己的第一條 SOP", "sops": []},
    "all": {"icon": "🧭", "name": "全部顯示", "desc": "12 條內建範本全部打開，之後再慢慢隱藏", "sops": sorted(sop_engine.SOP_IDS)},
}


def empty_data(starter: str = "") -> dict[str, Any]:
    return {"starter": starter, "hidden": [], "custom": []}


def load(path: Path, *, strict: bool = False) -> dict[str, Any]:
    """strict=True refuses a damaged file, so saving can never replace it with an empty list."""
    if not path.exists():
        return empty_data()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("not an object")
    except (OSError, ValueError) as e:
        if strict:
            raise ValueError(f"自建 SOP 存檔讀取失敗，為避免覆蓋先不儲存。請檢查 {path.name}") from e
        return empty_data("all")
    data = empty_data(str(raw.get("starter") or ""))
    data["hidden"] = [str(x) for x in raw.get("hidden") or []]
    data["custom"] = [s for s in raw.get("custom") or [] if isinstance(s, dict) and CUSTOM_ID_RX.match(str(s.get("id") or ""))]
    return data


def find(data: dict[str, Any], sop_id: str) -> dict[str, Any] | None:
    return next((s for s in data["custom"] if s["id"] == sop_id), None)


def _line(value: Any, limit: int) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def _clean(raw: dict[str, Any], agent_ids: set[str]) -> dict[str, Any]:
    name = _line(raw.get("name"), 40)
    if not name:
        raise ValueError("請填寫 SOP 名稱")
    agent_id = str(raw.get("agent_id") or "")
    if agent_id not in agent_ids:
        raise ValueError("請選擇負責的 AI 同事")
    steps = [s for s in (_line(x, 500) for x in (raw.get("steps") if isinstance(raw.get("steps"), list) else [])) if s]
    if not steps:
        raise ValueError("請至少填寫 1 個步驟")
    if len(steps) > MAX_STEPS:
        raise ValueError(f"步驟最多 {MAX_STEPS} 個")

    rows = [f for f in (raw.get("fields") if isinstance(raw.get("fields"), list) else []) if isinstance(f, dict) and _line(f.get("label"), 40)]
    if len(rows) > MAX_FIELDS:
        raise ValueError(f"輸入欄位最多 {MAX_FIELDS} 個")
    # Keep the key of an existing field, so drafts typed before an edit stay with their field
    used: set[str] = set()
    fields = []
    kept = {str(f.get("key") or "") for f in rows}
    for f in rows:
        key = str(f.get("key") or "")
        if not re.match(r"^f[1-9]\d?$", key) or key in used:
            key = next(k for k in (f"f{i}" for i in range(1, 100)) if k not in used and k not in kept)
        used.add(key)
        kind = str(f.get("type") or "")
        fields.append({
            "key": key, "label": _line(f.get("label"), 40),
            "type": kind if kind in FIELD_TYPES else "text", "required": bool(f.get("required")),
        })
    return {
        "name": name,
        "icon": _line(raw.get("icon"), 8) or "🧩",
        "goal": _line(raw.get("goal"), 160),
        "agent_id": agent_id,
        "fields": fields,
        "steps": steps,
        "output": str(raw.get("output") or "").strip()[:1500],
        "use_voice": bool(raw.get("use_voice", True)),
    }


def apply_action(data: dict[str, Any], payload: dict[str, Any], agent_ids: set[str]) -> str:
    """Change `data` in place. Returns the SOP id the page should open next ("" when there is none)."""
    action = str(payload.get("action") or "")

    if action == "starter":
        starter = STARTERS.get(str(payload.get("starter") or ""))
        if not starter:
            raise ValueError("找不到這個起點")
        data["starter"] = str(payload["starter"])
        own_hidden = [x for x in data["hidden"] if x not in sop_engine.SOP_IDS]
        data["hidden"] = sorted(sop_engine.SOP_IDS - set(starter["sops"])) + own_hidden
        return starter["sops"][0] if starter["sops"] else ""

    if action == "upsert":
        raw = payload.get("sop") if isinstance(payload.get("sop"), dict) else {}
        clean = _clean(raw, agent_ids)
        sop_id = str(raw.get("id") or "")
        if sop_id:
            current = find(data, sop_id)
            if not current:
                raise ValueError("找不到這條 SOP，可能已在其他分頁刪除")
            current.update(clean)
            return sop_id
        if len(data["custom"]) >= MAX_CUSTOM:
            raise ValueError(f"自建 SOP 最多 {MAX_CUSTOM} 條")
        sop_id = f"my-{uuid.uuid4().hex[:8]}"
        data["custom"].append({"id": sop_id, **clean})
        data["starter"] = data["starter"] or "blank"
        return sop_id

    sop_id = str(payload.get("sop_id") or "")
    if not (sop_id in sop_engine.SOP_IDS or find(data, sop_id)):
        raise ValueError("找不到這條 SOP")
    if action == "hide":
        hidden = [x for x in data["hidden"] if x != sop_id]
        data["hidden"] = hidden + ([sop_id] if payload.get("hidden") else [])
        return "" if payload.get("hidden") else sop_id
    if action == "delete":
        if sop_id in sop_engine.SOP_IDS:
            raise ValueError("內建範本不能刪除，可以改用隱藏")
        data["custom"] = [s for s in data["custom"] if s["id"] != sop_id]
        data["hidden"] = [x for x in data["hidden"] if x != sop_id]
        return ""
    raise ValueError("不支援的操作")


def catalog(data: dict[str, Any], agents: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The user's own SOPs first, then the built-in ones, each flagged with `hidden`."""
    names = {a["id"]: a.get("name", a["id"]) for a in agents}
    hidden = set(data["hidden"])
    own = [{
        **s, "custom": True, "code": CODE_LABEL, "badge": "自建", "short_name": s["name"], "subtitle": s.get("goal", ""),
        "agent_label": names.get(s["agent_id"], s["agent_id"]), "next_sops": [], "hidden": s["id"] in hidden,
    } for s in data["custom"]]
    return own + [{**s, "custom": False, "agent_label": names.get(s["agent_id"], s["agent_label"]), "hidden": s["id"] in hidden} for s in sop_engine.SOP_CATALOG]


def capabilities(sop: dict[str, Any]) -> list[str]:
    return ["voice"] if sop.get("use_voice", True) else []


def field_values(sop: dict[str, Any], payload: dict[str, Any]) -> dict[str, str]:
    raw = payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
    values = {f["key"]: str(raw.get(f["key"]) or "").strip()[:FIELD_TYPES[f["type"]]] for f in sop["fields"]}
    missing = [f["label"] for f in sop["fields"] if f["required"] and not values[f["key"]]]
    if missing:
        raise ValueError(f"請先填寫：{'、'.join(missing)}")
    return values


def url_text(sop: dict[str, Any], values: dict[str, str]) -> str:
    return "\n".join(values[f["key"]] for f in sop["fields"] if f["type"] == "url" and values[f["key"]])


def build_spec(sop: dict[str, Any], brand: dict[str, Any], values: dict[str, str], source_text: str = "", web_text: str = "") -> dict[str, Any]:
    rows = [("這條 SOP 的目的", sop["goal"])] if sop.get("goal") else []
    rows += [(f["label"], values[f["key"]] or "未提供") for f in sop["fields"]]
    prompt = sop_engine._head(f"{CODE_LABEL}｜{sop['name']}", brand, rows)
    prompt += "".join(f"### {i}. {step}\n" for i, step in enumerate(sop["steps"], 1))
    prompt += "- 以上每個步驟各寫成一個章節，依序完成，不要跳過或合併；做不到的步驟要說明原因。\n"
    if sop.get("output"):
        prompt += f"### ✅ 最終成品\n- 依下列規格，整理成可以直接使用的版本：\n{sop['output']}\n"
    prompt += sop_engine._confirm("缺少的資料、需要選擇的方向")
    ctx = {"source_text": source_text, "web_text": web_text}
    return sop_engine._spec(
        sop["id"], sop["agent_id"], capabilities(sop), prompt,
        [sop_engine._web_block(ctx, "參考網址"), sop_engine._source_block(ctx, "上傳檔案／承接素材")],
        f"{brand.get('name')} {sop['name']}", code=CODE_LABEL,
    )
