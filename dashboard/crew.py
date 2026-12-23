"""Custom names for the crew. Stored on their own so page saves and config edits never overwrite them."""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

MAX_NAME = 20
HOME_IDS = ("butler",)  # lives in the home view only, not in the agents config
_BAD_CHARS = re.compile(r"[<>&\"'`\\\[\]{}()（）【】]")


def _tidy(value: Any) -> str:
    return " ".join("".join(c if c.isprintable() else " " for c in str(value or "")).split())


def load(path: Path) -> dict[str, str]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))["names"]
        return {str(k): _tidy(v) for k, v in raw.items() if _tidy(v)}
    except Exception:
        return {}


def apply_names(agents: list[dict[str, Any]], names: dict[str, str]) -> None:
    for a in agents:
        if names.get(a.get("id", "")):
            a["name"] = names[a["id"]]


def validate(raw: Any, agents: list[dict[str, Any]]) -> dict[str, str]:
    """`agents` carry their original names. Blank or unchanged entries fall back to the original."""
    if not isinstance(raw, dict):
        raise ValueError("名字資料格式不正確")
    originals = {a["id"]: str(a.get("name", a["id"])) for a in agents}
    unknown = set(raw) - set(originals) - set(HOME_IDS)
    if unknown:
        raise ValueError("找不到指定的同事")
    names: dict[str, str] = {}
    for aid, value in raw.items():
        name = _tidy(value)
        if not name or name == originals.get(aid):
            continue
        if len(name) > MAX_NAME:
            raise ValueError(f"「{name[:MAX_NAME]}…」太長了，名字請在 {MAX_NAME} 個字以內")
        if _BAD_CHARS.search(name):
            raise ValueError(f"「{name}」含有不能使用的符號，請只用文字、數字與空格")
        names[aid] = name
    # The first word is how a colleague is addressed, so it has to tell them apart
    seen: dict[str, str] = {}
    for aid, original in {**originals, **names}.items():
        short = original.split(" ")[0].lower()
        if short in seen and (aid in names or seen[short] in names):
            raise ValueError(f"有兩位同事都叫「{original.split(' ')[0]}」，請換一個名字")
        seen[short] = aid
    return names
