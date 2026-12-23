#!/usr/bin/env python3
"""
Cosmos OS 輸出文件總表掃描與中繼資料解析模組（outputs_catalog.py）
- 掃描 AI 產出、復盤記憶與已發布封存目錄（自動跳過內部 run_*.json）
- 解析 YAML frontmatter、預覽摘要並關聯執行紀錄與待確認白板狀態
"""

from __future__ import annotations

import hashlib
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import runner


def parse_output_frontmatter(fp: Path) -> tuple[dict[str, str], str]:
    """Read optional YAML frontmatter & a short plain-text preview from an output file."""
    meta: dict[str, str] = {}
    preview = ""
    if fp.suffix.lower() not in {".md", ".txt", ".csv"}:
        return meta, preview
    try:
        raw = fp.read_text(encoding="utf-8", errors="replace")[:4500]
    except Exception:
        return meta, preview
    body = raw
    m = re.match(r"^---\s*\n([\s\S]*?)\n---\s*\n?", raw)
    if m:
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip().lower()] = v.strip().strip("\"'")
        body = raw[m.end():]
    lines: list[str] = []
    for ln in body.splitlines():
        s = ln.strip()
        if not s or s.startswith("#") or s.startswith(">") or s == "---":
            continue
        lines.append(re.sub(r"[*_`]+", "", s))
        if sum(len(x) for x in lines) >= 130:
            break
    preview = " ".join(lines)[:135]
    return meta, preview


def update_output_title(fp: Path, new_title: str) -> str:
    """Update or insert YAML frontmatter `title:` in a Markdown/text output file safely."""
    clean = re.sub(r"[\r\n]+", " ", str(new_title or "")).strip()[:120]
    if not clean:
        raise ValueError("標題不可為空")
    escaped = clean.replace("\\", "\\\\").replace('"', '\\"')
    title_line = f'title: "{escaped}"'

    raw = fp.read_text(encoding="utf-8", errors="replace")
    m = re.match(r"^(---\s*\n)([\s\S]*?)(\n---\s*\n?)", raw)
    if m:
        fm_body = m.group(2)
        if re.search(r"^\s*title\s*:", fm_body, flags=re.IGNORECASE | re.MULTILINE):
            new_fm = re.sub(
                r"^\s*title\s*:.*$",
                title_line,
                fm_body,
                count=1,
                flags=re.IGNORECASE | re.MULTILINE,
            )
        else:
            new_fm = f"{title_line}\n{fm_body}" if fm_body.strip() else title_line
        updated = m.group(1) + new_fm + m.group(3) + raw[m.end():]
    else:
        updated = f"---\n{title_line}\n---\n\n{raw}"

    fp.write_text(updated, encoding="utf-8")
    return clean


def build_outputs_catalog(
    *,
    ws_root: Path,
    out_dir: Path,
    data_dir: Path,
    sop_memory_dir: Path,
    runs_dir: Path,
    office_state: dict[str, Any],
    tw_tz: timezone,
) -> dict[str, Any]:
    """Scan all AI output artifact directories and enrich with run / approval metadata."""
    pub_dir = data_dir / "published"
    roots: list[tuple[str, Path]] = [
        ("AI 產出", out_dir),
        ("復盤記憶", sop_memory_dir),
        ("已發布封存", pub_dir),
    ]
    if runs_dir.resolve() != out_dir.resolve():
        roots.append(("本機產出", runs_dir))

    runs_by_path: dict[str, dict[str, Any]] = {}
    for rec in runner.list_runs(runs_dir, limit=250):
        of = str(rec.get("output_file") or "").strip()
        if of:
            try:
                runs_by_path[str(Path(of).expanduser().resolve())] = rec
            except Exception:
                runs_by_path[of] = rec

    approvals_by_path: dict[str, dict[str, Any]] = {}
    for ap in (office_state.get("approvals") or []):
        fp_s = str(ap.get("file_path") or "").strip()
        if fp_s:
            try:
                approvals_by_path[str(Path(fp_s).expanduser().resolve())] = ap
            except Exception:
                approvals_by_path[fp_s] = ap

    exts = {".md", ".txt", ".html", ".pdf", ".csv", ".docx", ".pptx", ".json"}
    seen: set[str] = set()
    items: list[dict[str, Any]] = []

    for group_label, rdir in roots:
        if not rdir.exists():
            continue
        try:
            candidates = list(rdir.rglob("*"))
        except Exception:
            continue
        for fp in candidates:
            if not fp.is_file() or fp.name.startswith("."):
                continue
            if fp.suffix.lower() not in exts:
                continue
            if fp.suffix.lower() == ".json" and fp.name.startswith("run_"):
                continue
            if ".git" in fp.parts or "node_modules" in fp.parts:
                continue
            try:
                rp = fp.resolve()
                s_rp = str(rp)
                st = rp.stat()
            except Exception:
                continue
            if s_rp in seen:
                continue
            seen.add(s_rp)

            fm, preview = parse_output_frontmatter(rp)
            run_rec = runs_by_path.get(s_rp) or {}
            ap_rec = approvals_by_path.get(s_rp) or {}

            try:
                rel = str(rp.relative_to(out_dir))
            except Exception:
                try:
                    rel = str(rp.relative_to(ws_root))
                except Exception:
                    rel = rp.name

            folder_brand = ""
            try:
                rel_parts = rp.relative_to(out_dir).parts
                if len(rel_parts) >= 2:
                    folder_brand = rel_parts[0]
            except Exception:
                pass

            title = (
                fm.get("title")
                or str(run_rec.get("task_text") or "").strip()
                or rp.stem
            )
            agent_name = (
                str(run_rec.get("agent_name") or "").strip()
                or fm.get("agent", "").split(" (")[0].strip()
                or ("復盤系統" if group_label == "復盤記憶" else "未標記")
            )
            agent_id = str(run_rec.get("agent_id") or "").strip()
            brand_name = (
                fm.get("brand_name")
                or str(run_rec.get("brand_name") or "").strip()
                or folder_brand
                or "預設品牌"
            )
            brand_id = fm.get("brand_id") or str(run_rec.get("brand_id") or "").strip() or folder_brand or "default"
            engine = fm.get("engine") or str(run_rec.get("engine_label") or run_rec.get("engine_actual") or "").strip()
            skill = fm.get("skill") or str(run_rec.get("skill_id") or "").strip()
            sop_id = fm.get("sop_id") or str(run_rec.get("sop_id") or "").strip()
            mtime = st.st_mtime
            updated_at = datetime.fromtimestamp(mtime, tw_tz).strftime("%Y-%m-%d %H:%M")
            stable_id = "out_" + hashlib.sha1(s_rp.encode("utf-8")).hexdigest()[:10]

            items.append({
                "id": stable_id,
                "title": title,
                "filename": rp.name,
                "path": s_rp,
                "rel": rel,
                "ext": rp.suffix.lower(),
                "size": st.st_size,
                "mtime": mtime,
                "updated_at": updated_at,
                "group": group_label,
                "brand_id": brand_id,
                "brand_name": brand_name,
                "agent_id": agent_id,
                "agent_name": agent_name,
                "engine": engine,
                "skill": "" if skill == "general" else skill,
                "sop_id": "" if sop_id == "dispatch" else sop_id,
                "approval_id": str(ap_rec.get("id") or ""),
                "pending_confirm_count": len([x for x in (ap_rec.get("confirm_items") or []) if not x.get("done")]),
                "preview": preview,
            })

    items.sort(key=lambda x: x["mtime"], reverse=True)
    brands_seen = sorted({it["brand_name"] for it in items if it["brand_name"]})
    agents_seen = sorted({it["agent_name"] for it in items if it["agent_name"]})
    return {
        "ok": True,
        "output_dir": str(out_dir),
        "total": len(items),
        "pending_count": sum(1 for it in items if it["approval_id"]),
        "brands": brands_seen,
        "agents": agents_seen,
        "outputs": items,
    }
