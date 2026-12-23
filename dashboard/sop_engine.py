#!/usr/bin/env python3
"""
Cosmos OS 行銷 SOP 產線引擎（sop_engine.py · v1.1 完整 12 條產線）
- 涵蓋宇宙公司 6 部門 × 9 位同事的完整作業標準流程（SOP-01 ～ SOP-12）：
  - SOP-01 目標與定位健檢（Polaris） / SOP-02 競品與輿情切角（Orion）
  - SOP-03 檔期與 KOL 佈局（Lyra）   / SOP-04 每日／每週內容飛輪含串文直發（Lyra）
  - SOP-05 銷售頁轉換健檢（Atlas）   / SOP-06 社群 × Meta 廣告數據復盤（Vega）
  - SOP-07 比稿簡報 Deck（Aura）     / SOP-08 Meta 廣告投放腳本與診斷（Juno）
  - SOP-09 會議紀要轉執行待辦（Juno） / SOP-10 品牌命名、提案與報價 SOW（Polaris）
  - SOP-11 短影音腳本、分鏡與上架企劃（Nova · 文字企劃包，不輸出影片檔）
  - SOP-12 SEO／AI 搜尋長文與電子報培育（Orion）
- 跨 SOP 接力：任一產線完成後可一鍵轉交下一條 SOP，並自動把近期 SOP 產出納入來源選單
- 每條 Prompt 內建完整方法論，只宣告需要的「能力」（capabilities），由 skill_router 對位本機 Skill；此檔不得寫死任何 Skill 名稱
- 雙向記憶與出口：SOP-06 / SOP-08 自動回寫品牌飛輪記憶、SOP-05／09 匯入 HUB 待辦、SOP-01／02 寫回品牌大腦、SOP-04 抽取純淨 Threads 串文／IG 輪播文案
"""

from __future__ import annotations

import hashlib
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

TW_TZ = timezone(timedelta(hours=8))

SOP_CATALOG: list[dict[str, Any]] = [
    {
        "id": "sop-01",
        "code": "SOP-01",
        "icon": "🧭",
        "name": "新案 Intake、商業目標與定位健檢",
        "short_name": "目標與定位健檢",
        "subtitle": "商業目標拆數字 → 定位 vs 執行診斷 → 資源受限救援 → 1 頁策略共識單",
        "agent_id": "polaris",
        "agent_label": "Polaris 策略",
        "enabled": True,
        "badge": "策略起點",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-02", "sop-03", "sop-07", "sop-10"],
    },
    {
        "id": "sop-02",
        "code": "SOP-02",
        "icon": "🔭",
        "name": "競品拆解、社群輿情與反打切角",
        "short_name": "競品與輿情切角",
        "subtitle": "競品商業算盤拆解 → 社群真實痛點輿情 → 避開紅海的 3 個反打切角",
        "agent_id": "orion",
        "agent_label": "Orion 情報",
        "enabled": True,
        "badge": "市場情報",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-04", "sop-03", "sop-07", "sop-12"],
    },
    {
        "id": "sop-03",
        "code": "SOP-03",
        "icon": "🎪",
        "name": "檔期活動 Campaign 與 KOL 佈局",
        "short_name": "檔期與 KOL 佈局",
        "subtitle": "受眾情感切角 → 十公式主張標題 → 視覺記憶錨點 → KOL 挑人與合作需求書",
        "agent_id": "lyra",
        "agent_label": "Lyra 寫手",
        "enabled": True,
        "badge": "行銷活動",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-04", "sop-08", "sop-11"],
    },
    {
        "id": "sop-04",
        "code": "SOP-04",
        "icon": "✍️",
        "name": "每日／每週內容飛輪（含串文直發）",
        "short_name": "每日每週內容飛輪",
        "subtitle": "找題 → 演算法 Hook → 品牌口吻寫稿 → 去 AI 味查證 → 一魚多吃直發",
        "agent_id": "lyra",
        "agent_label": "Lyra 寫手",
        "enabled": True,
        "badge": "🔥 高頻主線",
        "publish_slots": ["obsidian", "alleyverse", "direct_publish"],
        "next_sops": ["sop-11", "sop-12", "sop-06"],
    },
    {
        "id": "sop-05",
        "code": "SOP-05",
        "icon": "🧪",
        "name": "銷售頁／官網上線前轉換健檢",
        "short_name": "銷售頁轉換健檢",
        "subtitle": "新舊客雙動線診斷 → 首頁六項／銷售頁四項判準 → 記憶錨點與 P0/P1 修改清單",
        "agent_id": "atlas",
        "agent_label": "Atlas 資訊",
        "enabled": True,
        "badge": "轉換 QC",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-08", "sop-04"],
    },
    {
        "id": "sop-06",
        "code": "SOP-06",
        "icon": "📊",
        "name": "社群 × Meta 廣告數據復盤",
        "short_name": "社群廣告數據復盤",
        "subtitle": "漏斗分層 → 平均 vs 中位數防假健康 → Meta 投放診斷 → 回灌 SOP-04 飛輪",
        "agent_id": "vega",
        "agent_label": "Vega 數據",
        "enabled": True,
        "badge": "🔥 飛輪回灌",
        "publish_slots": ["obsidian", "flywheel_memory"],
        "next_sops": ["sop-04", "sop-07", "sop-08"],
    },
    {
        "id": "sop-07",
        "code": "SOP-07",
        "icon": "🎤",
        "name": "比稿／品牌簡報 Deck 產製",
        "short_name": "比稿簡報 Deck",
        "subtitle": "提案六階段脊椎 → 分頁結構化 Brief → 事實查證 → 網頁簡報／PPTX 規格",
        "agent_id": "aura",
        "agent_label": "Aura 視覺",
        "enabled": True,
        "badge": "提案視覺",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-10", "sop-03"],
    },
    {
        "id": "sop-08",
        "code": "SOP-08",
        "icon": "🎯",
        "name": "Meta 廣告投放腳本與數據診斷",
        "short_name": "Meta 廣告投放",
        "subtitle": "冷暖受眾分層 → 多組 Hook 與創意矩陣 → CTR/CPA/ROAS 診斷 → 回灌飛輪",
        "agent_id": "juno",
        "agent_label": "Juno 業務",
        "enabled": True,
        "badge": "付費流量",
        "publish_slots": ["obsidian", "flywheel_memory"],
        "next_sops": ["sop-04", "sop-06", "sop-11"],
    },
    {
        "id": "sop-09",
        "code": "SOP-09",
        "icon": "📝",
        "name": "客戶會議紀要轉執行清單",
        "short_name": "會議紀要轉執行",
        "subtitle": "逐字稿清洗 → 決議／待辦／客戶待提供／Scope Creep → 一鍵匯入 HUB 待辦",
        "agent_id": "juno",
        "agent_label": "Juno 業務",
        "enabled": True,
        "badge": "接案高頻",
        "publish_slots": ["obsidian", "hub_todos", "alleyverse"],
        "next_sops": ["sop-07", "sop-10", "sop-04"],
    },
    {
        "id": "sop-10",
        "code": "SOP-10",
        "icon": "💼",
        "name": "品牌命名、提案骨架與報價單 SOW",
        "short_name": "命名提案與報價",
        "subtitle": "命名六原則 → 交付項目與里程碑 → 基礎／標準／全案三階報價",
        "agent_id": "polaris",
        "agent_label": "Polaris 策略",
        "enabled": True,
        "badge": "商務成交",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-07", "sop-01"],
    },
    {
        "id": "sop-11",
        "code": "SOP-11",
        "icon": "🎬",
        "name": "短影音腳本、分鏡與上架企劃（文字企劃包）",
        "short_name": "影音腳本與分鏡企劃",
        "subtitle": "前 3 秒鉤子 → 秒級分鏡 → 通用生片 Prompt → 字幕切分 → 上架包裝",
        "agent_id": "nova",
        "agent_label": "Nova 製片",
        "enabled": True,
        "badge": "選配・企劃稿",
        "publish_slots": ["obsidian"],
        "next_sops": ["sop-04", "sop-06"],
    },
    {
        "id": "sop-12",
        "code": "SOP-12",
        "icon": "🔎",
        "name": "SEO／AI 搜尋長文與電子報培育",
        "short_name": "SEO 長文與電子報",
        "subtitle": "關鍵字與 AEO/GEO 引用結構 → 官網／方格子長文 → 電子報與自動化培育信",
        "agent_id": "orion",
        "agent_label": "Orion 情報",
        "enabled": True,
        "badge": "📈 長尾名單",
        "publish_slots": ["obsidian", "alleyverse"],
        "next_sops": ["sop-04", "sop-05"],
    },
]


SOP_IDS = {s["id"] for s in SOP_CATALOG}


def _now_iso() -> str:
    return datetime.now(TW_TZ).strftime("%Y-%m-%d %H:%M:%S+08:00")


def safe_brand_file_id(brand_id: str) -> str:
    """Filesystem-safe brand key. Non-ASCII ids get a hash so two Chinese-named clients never share files."""
    raw = (brand_id or "").strip() or "default"
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw).strip("_") or "brand"
    return slug if slug == raw else f"{slug.strip('-')}-{hashlib.sha1(raw.encode('utf-8')).hexdigest()[:8]}"


def review_memory_path(memory_dir: Path, brand_id: str) -> Path:
    return memory_dir / f"{safe_brand_file_id(brand_id)}_latest_review.md"


def read_review_memory(memory_dir: Path, brand_id: str, max_chars: int = 5000) -> dict[str, Any]:
    p = review_memory_path(memory_dir, brand_id)
    if not p.exists() or not p.is_file():
        return {"exists": False, "path": str(p), "updated_at": "", "content": ""}
    txt = p.read_text(encoding="utf-8", errors="replace").strip()
    mtime = datetime.fromtimestamp(p.stat().st_mtime, TW_TZ).strftime("%Y-%m-%d %H:%M")
    return {"exists": True, "path": str(p), "updated_at": mtime, "content": txt[:max_chars]}


def save_review_memory(
    memory_dir: Path,
    brand_id: str,
    title: str,
    content_md: str,
    source_sop: str = "SOP-06",
) -> Path:
    memory_dir.mkdir(parents=True, exist_ok=True)
    p = review_memory_path(memory_dir, brand_id)
    # Next-period actions sit near the end of a report: keep them first so trimming never drops the hypothesis
    actions = "\n\n".join(extract_marked_blocks(content_md, "FLYWHEEL"))
    body_md = re.sub(r"<!--.*?-->", "", strip_frontmatter(content_md)).strip()
    trimmed = (f"## 下期行動清單（下次復盤須驗收）\n{actions}\n\n---\n\n{body_md}" if actions else body_md)[:5000]
    body = (
        f"---\n"
        f"brand_id: {brand_id}\n"
        f"updated_at: {_now_iso()}\n"
        f"source_sop: {source_sop}\n"
        f"source: {title}\n"
        f"---\n\n"
        f"# 上期數據復盤飛輪記憶（來自 {source_sop} · 供 SOP-04 選題與 SOP-06 驗收）\n\n"
        f"{trimmed}\n"
    )
    p.write_text(body, encoding="utf-8")
    return p


def list_quick_sources(
    workspace_root: Path,
    project_dir: Path,
    runs_dir: Path | None = None,
    brand_id: str = "",
) -> dict[str, list[dict[str, str]]]:
    """Find recent Cosmos SOP outputs + external intel/inbox markdown notes + CSV reports."""
    intel_files: list[dict[str, str]] = []
    csv_files: list[dict[str, str]] = []
    seen: set[str] = set()

    # 1. Recent Cosmos SOP deliverables first (enables cross-SOP relay!)
    eff_runs_dir = runs_dir or (project_dir / "dashboard" / "data" / "runs")
    if eff_runs_dir.exists() and eff_runs_dir.is_dir():
        try:
            run_mds = sorted(eff_runs_dir.rglob("*.md"), key=lambda x: x.stat().st_mtime, reverse=True)[:24]
        except OSError:
            run_mds = []
        brand_hits: list[dict[str, str]] = []
        other_hits: list[dict[str, str]] = []
        for fp in run_mds:
            try:
                sp = str(fp.resolve())
                head = fp.read_text(encoding="utf-8", errors="replace")[:700]
            except OSError:
                continue
            if sp in seen:
                continue
            seen.add(sp)
            title_m = re.search(r"^title:\s*(.+)$", head, flags=re.M)
            sop_m = re.search(r"^sop_id:\s*(sop-\d+)", head, flags=re.M | re.I)
            brand_m = re.search(r"^brand_id:\s*(.+)$", head, flags=re.M)
            disp_name = (title_m.group(1).strip().strip("\"'") if title_m else fp.stem)[:54]
            tag = sop_m.group(1).upper() if sop_m else "Cosmos 產出"
            rec = {"tag": tag, "name": disp_name, "path": sp}
            if brand_id and brand_m and brand_m.group(1).strip() == brand_id:
                brand_hits.append(rec)
            else:
                other_hits.append(rec)
        intel_files.extend((brand_hits + other_hits)[:12])

    # 2. External workspace intel / Obsidian / Daily notes
    intel_dirs = [
        ("雲端情報", workspace_root / "Artifacts" / "cloud-bot" / "intel"),
        ("Obsidian 收件匣", workspace_root / "Obsidian Vault" / "Inbox"),
        ("日報", workspace_root / "日報"),
    ]
    for tag, d in intel_dirs:
        try:
            if not d.exists() or not d.is_dir():
                continue
            md_files = sorted(d.glob("*.md"), key=lambda x: x.stat().st_mtime, reverse=True)[:8]
        except OSError:
            continue
        for fp in md_files:
            try:
                sp = str(fp.resolve())
            except OSError:
                continue
            if sp in seen:
                continue
            seen.add(sp)
            intel_files.append({"tag": tag, "name": fp.name, "path": sp})

    csv_dirs = [
        ("Downloads", Path.home() / "Downloads"),
        ("工作區", workspace_root),
        ("Cosmos Data", project_dir / "dashboard" / "data"),
    ]
    seen_csv: set[str] = set()
    for tag, d in csv_dirs:
        try:
            if not d.exists() or not d.is_dir():
                continue
            candidates = list(d.glob("*.csv")) + list(d.glob("*.tsv"))
            sorted_cands = sorted(candidates, key=lambda x: x.stat().st_mtime, reverse=True)[:10]
        except OSError:
            continue
        for fp in sorted_cands:
            try:
                sp = str(fp.resolve())
            except OSError:
                continue
            if sp in seen_csv:
                continue
            seen_csv.add(sp)
            csv_files.append({"tag": tag, "name": fp.name, "path": sp})

    return {"intel_files": intel_files[:24], "csv_files": csv_files[:15]}


# ================= SOP SPEC BUILDERS =================
# Every prompt carries its full method and output contract, so a run needs no external Skill.
# Skills are matched later by capability (skill_router.resolve_sop_skills); never name one here.

SELF_VOICE_RULE = "自然台灣口語：像真人跟同行說話，用短句、具體場景與數字；不用「在這個快速變化的時代」式開場、排比口號與翻譯腔"
CLIENT_VOICE_RULE = "接案客戶軌道：完全依客戶品牌檔的調性書寫，嚴禁混用經營者個人口吻、口頭禪或個人品牌標籤"
WEB_FAIL_NOTE = "未能抓到完整頁面，僅依提供資訊推演，已列入待確認事項"

SOURCE_CHAR_LIMITS: dict[str, int] = {"sop-06": 24000, "sop-08": 24000, "sop-09": 45000, "sop-10": 18000, "sop-07": 18000, "sop-12": 18000}
DEFAULT_SOURCE_LIMIT = 14000


def _s(p: dict[str, Any], key: str, limit: int = 1000, default: str = "") -> str:
    v = p.get(key)
    return (str(v).strip()[:limit] if v is not None else "") or default


def _pick(p: dict[str, Any], key: str, options: dict[str, str], default: str) -> tuple[str, str]:
    raw = str(p.get(key) or "").strip()
    k = raw if raw in options else default
    return k, options[k]


def _flag(p: dict[str, Any], key: str, default: bool) -> bool:
    return bool(p.get(key, default))


def _is_self(brand: dict[str, Any]) -> bool:
    return brand.get("mode", "self") == "self"


def _head(title: str, brand: dict[str, Any], rows: list[tuple[str, str]]) -> str:
    lines = [f"請執行【{title}】。", "", f"- **目標品牌**：{brand.get('name', '未命名品牌')}（{'自有品牌' if _is_self(brand) else '接案客戶'}）"]
    for label, value in rows:
        lines.append(f"- **{label}**：{chr(10) + value if chr(10) in value else value}")
    lines += [
        "",
        "執行原則：",
        "- 以下方法與輸出規範已完整，可獨立執行；若系統提示另附 Skill 規範，用它提升方法深度，但章節順序與隱藏標記一律以本任務為準。",
        "- 數字、案例、網友原話只能來自提供的素材或可指明的來源；沒有就寫「資料不足」並列入待確認事項，不得杜撰。",
        f"- {SELF_VOICE_RULE if _is_self(brand) else CLIENT_VOICE_RULE}。",
        "- 一次交付完整成品，不要停下來反問。",
        "- 只寫這份交付物：執行環境的提示（專案交接檔、檔案變動、工具或系統訊息）與客戶無關，不要寫進成品，也不要加開場說明。",
        "",
        "請依序輸出：",
    ]
    return "\n".join(lines) + "\n"


def _confirm(examples: str) -> str:
    return f"## 待確認事項\n用編號條列 2–5 個需要拍板者確認的事項（例如{examples}），每項一句話；素材不足或網頁抓取失敗的缺口也列在這裡。\n"


def _marked(key: str, what: str) -> str:
    return (
        f"將{what}包在 `<!-- {key} -->` 與 `<!-- /{key} -->` 之間（兩個標記各自獨立一行、不要放進程式碼區塊；"
        "標記內只放可直接貼出的內容，不含內部備註）"
    )


BRAIN_RULE = _marked("BRAND:BRAIN", "可長期沿用的定案重點（600 字內條列，只寫結論與依據，不寫過程）")
FLYWHEEL_RULE = _marked("FLYWHEEL", "整段下期行動清單")


def _spec(sop_id: str, agent_id: str, caps: list[str], prompt: str, blocks: list[str], title: str, hints: str = "", **meta: Any) -> dict[str, Any]:
    return {
        "sop_id": sop_id,
        "agent_id": agent_id,
        "capabilities": caps,
        "hints": hints,
        "task_text": prompt,
        "extra_context": "\n\n---\n\n".join(b for b in blocks if b),
        "sop_meta": {"sop_id": sop_id, "title_hint": title, **meta},
    }


def _source_block(ctx: dict[str, Any], label: str) -> str:
    return f"## 📥 {label}\n{ctx['source_text']}" if ctx["source_text"] else ""


def _web_block(ctx: dict[str, Any], label: str) -> str:
    return f"## 🌐 {label}（系統實際抓取）\n{ctx['web_text']}" if ctx["web_text"] else ""


STAGES = {"zero_to_one": "從 0 到 1", "scaling": "成長放量", "rebrand": "品牌轉型"}


def _sop01(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    _, stage = _pick(p, "brand_stage", STAGES, "zero_to_one")
    rescue = _flag(p, "include_rescue", False)
    prompt = _head("SOP-01｜新案 Intake、商業目標與品牌定位健檢", brand, [
        ("健檢重點", _s(p, "focus_mode", 200, "完整目標拆解＋定位健檢")),
        ("品牌階段", stage),
        ("客單價區間", _s(p, "price_band", 80, "未提供")),
        ("月行銷預算級距", _s(p, "budget_band", 80, "未提供")),
        ("商業現況與背景", _s(p, "background", 6000, "（依品牌檔與匯入資料推演，缺口列入待確認事項）")),
        ("業績／成長目標", _s(p, "revenue_goal", 800, "（待協助拆成季度數字）")),
    ])
    prompt += (
        "### 1. 商業目標數字拆解\n"
        "- 用「客數 × 客單價 × 回購頻率」把目標拆成季度數字，依品牌階段與客單價判斷主攻新客、回購或客單，並檢查月預算是否撐得起所需的獲客量。\n"
        "### 2. 三段式品牌定位健檢\n"
        "- 先判斷卡住的是「定位」還是「執行」並給證據；再提出一句話定位主張（對誰、解決什麼、憑什麼相信、不做什麼）；最後列出命名、價格、文案、通路四個貫徹檢查點。\n"
        "- 若有匯入品牌書，逐點指出書面定位與實際現況的落差。\n"
        "### 3. 管道定位建議\n"
        "- 核心客群、主打平台與各平台的內容角色，並說明哪些平台現階段先不做。\n"
        + ("### 4. 資源受限救援方案\n- 用刪去法與「量／價／成本」三變因，找出不加預算就能動的 3 個高槓桿動作。\n" if rescue else "")
        + (
            "### 🗓️ 30-60-90 天優先執行順序\n- 三個階段各列 3 個動作，每個寫明完成標準與每週投入時數；同時標出「先不要做」的事。\n"
            if _is_self(brand) else
            "### 📋 Client Discovery 補問清單\n- 固定 5 題，只問最關鍵的數字與紅線（如毛利、現有轉換率、決策者、法規禁語、不可碰的競品），每題附「為什麼要問、答案會改變什麼」。\n"
        )
        + f"### 🧠 品牌大腦定案摘要\n- {BRAIN_RULE}。內容涵蓋：定位主張、核心客群、價格帶、主打平台、不做清單、季度目標。\n"
        + _confirm("定位方向、目標數字、預算配置")
    )
    return _spec("sop-01", "polaris", ["positioning"], prompt, [_source_block(ctx, "客戶品牌書／參考檔案／前序產出")],
                 f"{brand.get('name')} 目標與定位健檢共識單", hints="checkup|健檢", brand_stage=stage)


def _sop02(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    allowed = ("Threads", "IG", "Dcard", "PTT", "Google 評論", "蝦皮／電商評論")
    plats = [x for x in (p.get("sentiment_platforms") or []) if x in allowed]
    prompt = _head("SOP-02｜競品拆解、社群輿情與反打切角", brand, [
        ("鎖定競品名稱／描述", _s(p, "competitors", 3000, "（依品牌賽道提出 3–4 個直接與替代競品，並標註為推測）")),
        ("競品網址", "、".join(ctx["urls"]) or "未提供"),
        ("想挖掘的輿情／痛點", _s(p, "sentiment_topic", 1200, "受眾對現有產品最常抱怨的缺口與信任疑慮")),
        ("指定台灣輿情來源", "、".join(plats) or "未指定"),
    ])
    prompt += (
        "### 1. 競品策略拆解矩陣\n"
        "- 表格逐一拆解：搶哪群人、核心主張、信任建立手法、價格與獲利邏輯、CTA 路徑、可攻擊的弱點。有實抓網頁時引用頁面實際的標題與 CTA 文字。\n"
        "### 2. 社群輿情與真實痛點\n"
        "- 依指定來源分組，區分讚美、抱怨與未被解決的需求；指出紅海都在講的同質話術。沒有取得某平台的實際留言時，寫「待補查」並給可直接搜尋的關鍵字，不得模擬網友發言。\n"
        "### 3. 3 個可直接反打的差異化切角\n"
        "- 每個寫清楚「對手怎麼講 → 我們怎麼反打 → 憑什麼站得住腳 → 建議落地在哪個內容或提案」。\n"
        "### 🔍 資料來源與可信度分級\n"
        "- 用表格把上述每個關鍵結論分成「一手實抓確證」「匯入素材」「二手推論」「待補查缺口」，附來源網址或檔名。\n"
        f"### 🧠 競品庫摘要\n- {BRAIN_RULE}。內容涵蓋：各競品一句話定位與弱點、3 個反打切角、資料日期。\n"
        + _confirm("競品範圍、優先驗證的反打切角")
    )
    return _spec("sop-02", "orion", ["competitor", "sentiment"], prompt,
                 [_web_block(ctx, "競品頁面實抓內容"), _source_block(ctx, "既有情報／留言素材")],
                 f"{brand.get('name')} 競品拆解與反打切角", hints="teardown|sentiment", sentiment_platforms=plats)


def _sop03(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    mode, mode_label = _pick(p, "campaign_mode", {"kol": "找創作者合作（KOL／KOC）", "owned": "品牌自主造話題（不找網紅）"}, "kol")
    visual = _flag(p, "include_visual", True)
    start, end = _s(p, "date_start", 20), _s(p, "date_end", 20)
    prompt = _head("SOP-03｜檔期活動 Campaign 企劃與 KOL 佈局", brand, [
        ("檔期主題／目標", _s(p, "campaign_brief", 4000, "（依承接素材規劃一檔主推檔期）")),
        ("檔期起迄", f"{start or '未定'} ～ {end or '未定'}"),
        ("總預算", _s(p, "total_budget", 120, "未提供")),
        ("操作模式", mode_label),
        ("目標受眾", _s(p, "audience", 1200, "依品牌檔核心客群")),
    ])
    kol = (
        "### 4. KOL／KOC 合作需求書（台灣實務版）\n"
        "- 挑人標準與分層名單條件（看近期互動中位數與受眾重疊，不只看粉絲數）、交付規格、審稿次數與時程。\n"
        "- 法規紅線：食品不得宣稱醫療效能，化粧品不得誇大或涉及療效（食品安全衛生管理法、化粧品衛生安全管理法）；附「禁用語 → 可用改寫」對照表，並提醒上線前以主管機關最新公告複核。\n"
        "- 揭露：合作內容須清楚標示 `#AD` 或使用平台「品牌合作」標籤，讓消費者一眼看出商業關係。\n"
        "- 二次廣告授權（Whitelisting／合作廣告）：3–12 個月期間、可用素材與平台、加價方式、到期下架。\n"
        "- 雙階梯：消費者優惠階梯，以及創作者分潤階梯（底薪＋分潤或純分潤的級距與結算日）。\n"
        "- 雙軌歸因：每位創作者一組專屬折扣碼，加上小寫底線 UTM（`utm_source=kol&utm_medium=influencer&utm_campaign=檔期代號&utm_content=創作者代號`），並說明兩者數字不一致時以何者為準。\n"
        if mode == "kol" else
        "### 4. 品牌自主話題操作方案（不找網紅）\n"
        "- 從話題商品、聯名、反差企劃、即時回應四種手法中選 2 種最適合的，寫出引爆點、用戶為什麼願意轉發、執行步驟、最低成本版本與翻車預案。\n"
        "- 歸因：各自有渠道使用小寫底線 UTM（如 `utm_source=threads&utm_medium=social&utm_campaign=檔期代號`）。\n"
    )
    prompt += (
        "### 1. 溝通切角\n- 把產品規格翻成 3 組打中人性需求的切角，各寫出受眾心裡的原話與對應場景。\n"
        "### 2. 主張標題\n- 5 句不像廣告詞、以動詞起手的主張，反推邏輯後選出最強 1 句並說明原因。\n"
        + (
            "### 3. 視覺記憶錨點與生圖 Prompt\n"
            "- 設計一個 1–2 秒就看懂的記憶錨點，並給 6 變數生圖 Prompt：主體／場景／光線／風格／技術參數／保留鎖定。避開三紅線：Logo、印刷字、人物正臉（這些留白，後製疊上）。\n"
            "- Canva KV 字數規格：主標 ≤ 12 字、副標 ≤ 20 字、CTA ≤ 6 字，並直接填入文案。\n"
            if visual else ""
        )
        + kol
        + "### 5. 三波段時程表與預算拆比\n"
        "- 表格列出「預熱／爆發／倒數」各波的日期、目標、主內容、渠道與負責人；日期須落在檔期起迄內，未提供則用 D-14 形式。\n"
        f"- 預算拆比：{'KOL／廣告／視覺製作' if mode == 'kol' else '話題製作／廣告／視覺製作'}各占幾 %，附理由與 10% 機動預備；有總預算時換算成金額且加總相符。\n"
        + _confirm("主張方向、預算拆比、檔期節點")
    )
    return _spec("sop-03", "lyra", ["campaign"] + (["kol"] if mode == "kol" else []) + ["voice"], prompt,
                 [_source_block(ctx, "活動 DM／過往檔期／承接素材")], f"{brand.get('name')} 檔期 Campaign 企劃", campaign_mode=mode)


def _sop04(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    weekly = str(p.get("cadence") or "daily") == "weekly"
    plats = [str(x)[:20] for x in (p.get("platforms") or ["Threads", "IG", "電子報"])][:6]
    fmt, _ = _pick(p, "threads_format", {"single": "單篇", "thread": "串文"}, "single")
    _, goal = _pick(p, "post_goal", {
        "engage": "純互動漲粉", "lead": "留言領資源・導電子報", "convert": "導產品或服務頁",
    }, "engage")
    link = _s(p, "cta_url", 600)
    topic = _s(p, "topic_or_source", 5000) or _s(p, "topic", 5000)
    prompt = _head("SOP-04｜每日／每週內容飛輪", brand, [
        ("產出節奏", "每週批次（3 篇）" if weekly else "今日單篇"),
        ("內容支柱", _s(p, "pillar", 60, "自動依品牌支柱挑選")),
        ("可用支柱", "、".join(brand.get("pillars") or []) or "依品牌檔"),
        ("發布平台", "、".join(plats)),
        ("本篇目的／CTA", goal),
        ("導流網址", link or "未提供（不要自行編造網址）"),
        ("主題／靈感", topic or "（依匯入素材與品牌近況主動提出最適合的切入點）"),
    ])
    thread_rule = (
        "3–6 則串文，每則 ≤ 450 字，則與則之間用獨立一行的 `---` 分隔；第 1 則只放 Hook，不放連結"
        if fmt == "thread" else "單篇貼文 ≤ 480 字，不使用 `---`"
    )
    link_rule = "，導流網址與 CTA 只放在最後一則" if fmt == "thread" else "，導流網址與 CTA 放在文末"
    prompt += (
        "### 1. 選題與 Hook\n"
        "- 3 個候選切角與第一句，說明目標受眾為何會停下來、為何會留言或轉傳；推薦最佳案。\n"
        + (
            "- 本週 3 篇必須分屬 3 個不同支柱，排成「週一／週三／週五」節奏表（主題、支柱、目的、建議時段）；可用支柱不足 3 個時改用 3 種不同切入角度並註明。\n"
            if weekly else ""
        )
        + "### 2. 完整母稿\n"
        f"- {'三篇各自' if weekly else ''}依五段結構寫完：Hook／共鳴／觀點／讀者可帶走的做法／CTA。CTA 對準「{goal}」，一篇只要求一個動作。\n"
        "- 去除 AI 腔、翻譯腔與空泛口號；文末附「🔎 事實查證檢查表」，標出每個數字、案例、工具宣稱的來源與風險等級。\n"
        "### 3. 多平台直發版\n"
    )
    if "Threads" in plats:
        prompt += f"- Threads：{thread_rule}{link_rule if link else ''}。{_marked('PUBLISH:THREADS', '純文字成稿')}，不含 Markdown 符號。\n"
    if "IG" in plats:
        prompt += (
            f"- IG 文案：{_marked('PUBLISH:IG', 'IG 貼文內文與標籤')}。\n"
            "- IG 圖卡（放在標記外）：Canva 1080×1350 逐頁表格。P1 封面大標 ≤ 14 字；P2–P6 每頁重點 ≤ 45 字；末頁為 CTA＋品牌底部標籤。每格附實際字數。\n"
        )
    if weekly:
        prompt += "- 每週批次：上述每種標記都要依週一、週三、週五的順序各輸出一組（共 3 組），不可把 3 篇塞進同一組標記。\n"
    others = [x for x in plats if x not in ("Threads", "IG")]
    if others:
        prompt += f"- 另附{'、'.join(others)}版本的濃縮段落。\n"
    prompt += "### 4. 發布前檢核與排程建議\n- 標籤、發布時段、首則留言建議，以及發布後 24 小時該看的 1 個指標。\n" + _confirm("主寫方向、數據來源、導流網址")
    mem = ctx["review_memory"]
    return _spec("sop-04", "lyra", ["voice", "social", "de_ai", "verify"], prompt, [
        f"## 🔁 上期數據復盤記憶（優先呼應高成效角度、避開失效形式）\n{mem[:3500]}" if mem else "",
        _web_block(ctx, "參考文章內文，請評論與延伸，不要改寫搬運"),
        _source_block(ctx, "外部情報／靈感／逐字稿"),
    ], (topic.splitlines()[0][:40] if topic else f"{brand.get('name')} 內容飛輪成品"),
        cadence="weekly" if weekly else "daily", pillar=_s(p, "pillar", 60), platforms=plats, threads_format=fmt)


def _sop05(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    ptype, pt_label = _pick(p, "page_type", {"salespage": "商品／服務銷售頁", "homepage": "品牌首頁"}, "salespage")
    _, traffic = _pick(p, "traffic_source", {
        "meta_cold": "Meta 冷流量廣告", "social_warm": "社群暖流量", "google_search": "Google 搜尋",
    }, "meta_cold")
    criteria = (
        "首頁六項：首屏一句話看懂在賣什麼、新客入口、熟客捷徑、信任證據、分類導覽、主要 CTA"
        if ptype == "homepage" else "銷售頁四項：痛點共鳴、解法與差異、信任證據、價格與行動"
    )
    prompt = _head("SOP-05｜銷售頁／官網上線前轉換健檢", brand, [
        ("頁面類型", pt_label),
        ("待健診網址", "、".join(ctx["urls"]) or "未提供"),
        ("主要進站流量", traffic),
        ("頁面文案／結構", _s(p, "page_url_or_copy", 9000, "（見實抓內容或匯入檔案；都沒有時給出該頁型的標準檢查清單）")),
        ("轉換卡點", _s(p, "goal_note", 1000, "提升新客首屏看懂率與 CTA 點擊")),
    ])
    prompt += (
        "### 1. 新客 vs 舊客動線健檢\n"
        f"- 依判準逐項給「通過／需修改／無法判斷」與證據原文。{criteria}。\n"
        f"### 2. Message Match 檢查\n- 以「{traffic}」進站者的認知與期待，檢查來源承諾、首屏標題與 CTA 是否一致，指出斷點。\n"
        "### 3. 文案與視覺修改示範\n- 挑出最空泛或摩擦最大的段落，用表格寫「修改前 → 修改後 → 原因」。\n"
        "### 4. P0 / P1 / P2 修改清單\n"
        "- 三個層級各自使用獨立小標 `#### P0`、`#### P1`、`#### P2`；每項一行，格式為 `- [ ] 修改內容（負責：設計／工程／文案・預估工時）`。P0 只放不修就不該上線的項目。\n"
        "### 5. 📱 手機版體驗＋追蹤碼上線前檢查清單\n"
        "- 手機：首屏高度、字級、按鈕可點範圍、固定 CTA、表單鍵盤類型、載入速度。\n"
        "- 追蹤：GA4 事件、Meta Pixel、CAPI（含 event_id 去重）、UTM 保留、完成頁觸發、同意聲明。\n"
        "- 每項標「已確認／待人工確認」；僅能從原始碼看到的不可當作已正常觸發。\n"
        + _confirm("價格、信任證據、CTA 導流目標")
    )
    return _spec("sop-05", "atlas", ["cro"], prompt, [_web_block(ctx, "待健診頁面"), _source_block(ctx, "未上線文案／Wireframe")],
                 f"{brand.get('name')} 頁面轉換健檢清單")


def _sop06(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    ads = _flag(p, "include_meta_ads", False)
    aud, _ = _pick(p, "audience_mode", {"internal": "內部", "client": "客戶"}, "internal")
    period = _s(p, "period", 60, "本期")
    mem = ctx["review_memory"]
    raw = _s(p, "raw_data", 14000)
    prompt = _head("SOP-06｜社群 × Meta 廣告數據復盤", brand, [
        ("復盤期間", period),
        ("包含 Meta 廣告診斷", "是" if ads else "否"),
        ("輸出受眾", "客戶月報溝通版" if aud == "client" else "內部實戰診斷版"),
    ])
    n = 3
    prompt += (
        "### 1. 上期實驗驗收\n"
        + (
            "- 對照附帶的上期復盤記憶，用表格逐項回答：上期假設／加碼／停做 → 驗證指標 → 本期實際數字 → 達標、未達標或無法判斷 → 下一步。本期數據沒有對應指標時寫「無法判斷」，不可猜測。\n"
            if mem else "- 本品牌尚無上期復盤記憶：註明「首次復盤，本期作為基準線」，並列出下期要對照的基準數字。\n"
        )
        + "### 2. 帳號真實健康度\n"
        "- 依曝光／互動／記憶／轉換分層；同時算平均與中位數，指出是否被少數爆款撐出假健康。樣本少於 8 篇時標「訊號薄弱」。顯示「—」的欄位代表尚未追蹤，不可當成 0。\n"
        "- 找出真正撐住基本盤的主題與形式，拆解「上次紅、這次失效」的原因。\n"
    )
    if ads:
        prompt += (
            f"### {n}. Meta 廣告投放與素材診斷\n"
            "- 判讀 CTR、CPC／CPA、ROAS、頻率與素材疲乏；列出該關停、該放量的組合與下週 3 組新 Hook。未達足夠轉換數的組合只給觀察，不下結論。\n"
        )
        n += 1
    prompt += f"### {n}. 下期飛輪行動清單\n- 加碼 3 個主題／切角、停做或改版 2 個形式、1 個核心實驗假設（寫明指標、門檻與期限，供下期驗收）。\n- {FLYWHEEL_RULE}。\n"
    prompt += (
        f"### {n + 1}. 客戶月報摘要\n- 全篇改用客戶聽得懂的語言：先講對生意的影響，再講數字與下一步；避免行話，壞消息直說並附對策。最後給一段 150 字內可直接貼進月報的摘要。\n"
        if aud == "client" else
        f"### {n + 1}. 內部一句話結論\n- 直接講最該停、最該加碼的一件事，以及判斷信心（高／中／低）。\n"
    )
    prompt += _confirm("數據缺口、歸因疑點、下期預算")
    return _spec("sop-06", "vega", ["analytics"] + (["ads"] if ads else []), prompt, [
        f"## 🔁 上期復盤記憶（用於驗收）\n{mem}" if mem else "",
        f"## 手動貼上／官方直發成效\n{raw}" if raw else "",
        _source_block(ctx, "匯入報表"),
        "" if (raw or ctx["source_text"]) else "（尚未提供數據：請改為輸出本期應追蹤的指標欄位模板與判讀方式，不得編造數字。）",
    ], f"{brand.get('name')} {period} 數據復盤", period=period, include_meta_ads=ads, audience_mode=aud,
        save_to_flywheel=_flag(p, "save_to_flywheel", True))


DECK_STYLES = {
    "magazine_html": ("雜誌感 HTML", "大圖留白、襯線大標、編輯式不對稱排版", "html|網頁|web|magazine|雜誌"),
    "swiss_grid": ("瑞士極簡網格", "嚴格網格、無襯線、單一強調色、數據大字報", "html|網頁|web|swiss|grid"),
    "cinematic_black": ("電影極簡黑", "純黑底、滿版影像漸暗、一頁一句話", "black|cinematic|黑"),
    "business_pptx": ("可編輯商務 PPTX", "標準母片、可編輯圖表與文字框、列印友善", "pptx"),
}


def _sop07(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    scene_key, scene = _pick(p, "deck_scene", {
        "pitch": "比稿提案 Deck", "report": "客戶月報成效簡報", "strategy": "品牌全案策略簡報", "intro": "產品或課程介紹",
    }, "pitch")
    style_key, _ = _pick(p, "deck_style", {k: v[0] for k, v in DECK_STYLES.items()}, "magazine_html")
    style, style_desc, hints = DECK_STYLES[style_key]
    _, size = _pick(p, "deck_size", {"lean": "精簡 10–12 頁", "standard": "標準 18–22 頁", "deep": "深度 30 頁以上"}, "standard")
    notes, verify = _flag(p, "include_notes", False), _flag(p, "verify", True)
    spine = {
        "pitch": "現況痛點 → 市場洞察 → 核心定位／Big Idea → 執行藍圖 → 時程與預算 → 合作方式",
        "report": "一頁結論 → 目標達成 → 關鍵數據與原因 → 有效／無效的做法 → 下期計畫 → 需要客戶決定的事",
        "strategy": "商業目標 → 市場與競品 → 受眾洞察 → 定位主張 → 品牌行動系統 → 年度路線圖",
        "intro": "受眾處境 → 問題代價 → 解法與差異 → 內容／功能 → 證據 → 價格與行動",
    }[scene_key]
    prompt = _head("SOP-07｜比稿／品牌簡報 Deck 產製", brand, [
        ("簡報情境", scene), ("視覺風格", f"{style}（{style_desc}）"), ("頁數規模", size),
        ("客戶 Brief", _s(p, "brief", 6000, "（依匯入素材先擬假設性 Brief，缺口列入待確認事項）")),
    ])
    prompt += (
        "### 1. 分頁結構化 Brief\n"
        f"- 故事線：{spine}。總頁數須符合「{size}」。\n"
        "- 每頁寫出：頁碼、結論式標題、核心論點、要放的圖表或證據、資料來源。一頁只講一件事；只看標題也能讀懂整個故事。\n"
        "- 有 RFP 時，加一張「RFP 要求 → 對應頁碼」對照表。\n"
        f"### 2. 視覺與轉檔規格\n- 依「{style}」定義色彩、字級、網格與 4–6 種版型，標明每頁使用哪種版型及圖表類型。\n"
        + (
            "### 3. 🎤 每頁口語講稿與防守題\n- 每頁 40–90 秒、可直接唸的 Speaker Notes，含轉場句；另附 3 題客戶最尖銳的 Q&A，每題給 30 秒回答與可引用的頁碼。\n"
            if notes else ""
        )
        + (
            "### 🔎 查證與風險檢查\n- 表格逐項列出引用的數據、案例與來源，標註可信度；無法查證的改寫成保守說法或刪除。\n"
            if verify else "### 🔎 查證提醒\n- 本次未勾選查證，列出拍板前需人工核對的數據與案例。\n"
        )
        + _confirm("案例授權、報價區間、提案時程")
    )
    return _spec("sop-07", "aura", ["deck"] + (["verify"] if verify else []), prompt, [_source_block(ctx, "客戶 RFP／舊簡報／策略素材")],
                 f"{brand.get('name')} {scene}", hints=hints, output_format="pptx" if style_key == "business_pptx" else "web",
                 deck_scene=scene_key, deck_style=style_key, verify=verify)


def _sop08(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    _, goal = _pick(p, "ad_goal", {
        "leads": "名單收集（主看 CPL）", "sales": "電商轉換（主看 ROAS／CPA）", "traffic": "流量曝光（主看 CTR／CPC）",
    }, "sales")
    diag = _flag(p, "include_diagnosis", True)
    raw = _s(p, "raw_data", 14000)
    has_data = bool(raw or ctx["source_text"])
    prompt = _head("SOP-08｜Meta 廣告投放腳本與數據診斷", brand, [
        ("投放目標", goal), ("預算", _s(p, "budget", 200, "未提供")),
        ("落地頁", "、".join(ctx["urls"]) or "未提供"),
        ("產品賣點與受眾", _s(p, "brief", 4000, "（依品牌檔與落地頁擬定，標註為假設）")),
    ])
    prompt += (
        "### 1. 冷暖受眾分層與測試矩陣\n"
        f"- 冷／溫／熱三層各寫受眾定義、溝通切角、素材形式與判斷門檻，指標對準「{goal}」。預算分配需說明每組最低測試量。\n"
        "- 有落地頁實抓內容時，賣點、價格、優惠必須與頁面一致；不一致處列出，不要自行圓過去。\n"
        "### 2. Meta 廣告管理員可貼文案\n"
        "- 至少 4 組，每組用固定欄位：主要文字（前 2 行／125 字元內就要有完整 Hook，之後才展開）、標題、說明、CTA 按鈕、對應受眾、素材畫面。避免直指個人特徵與誇大療效等常見退件原因。\n"
        "- 每組附網址參數：`utm_source=meta&utm_medium=paid_social&utm_campaign=活動代號&utm_content=廣告代號`，一律小寫底線。\n"
        + (
            "### 3. 投放數據診斷\n- 判讀 CTR、CPA、ROAS、頻率與疲乏，列出該關停、該放量的組合與下週 3 組新 Hook；曾有效但疲乏的素材，換時間、場景、心理狀態延伸新版。\n"
            if diag and has_data else
            "### 3. 投放後判讀準備\n- 本次沒有可診斷的投放數據：列出投放後第 3／7／14 天要看的指標與關停、放量門檻，不得編造診斷結果。\n"
        )
        + f"### 4. 回灌內容飛輪的結論\n- 值得寫成自然流量內容的切角、該停做的形式、下一輪優先測試的假設。{FLYWHEEL_RULE}。\n"
        + _confirm("預算分配、受眾設定、素材授權")
    )
    return _spec("sop-08", "juno", ["ads"] + (["analytics"] if diag else []) + ["voice"], prompt, [
        _web_block(ctx, "落地頁／商品頁"),
        f"## 手動貼上的投放數據\n{raw}" if raw else "",
        _source_block(ctx, "匯入投放報表"),
    ], f"{brand.get('name')} Meta 廣告投放腳本", include_diagnosis=diag, save_to_flywheel=_flag(p, "save_to_flywheel", True))


def _sop09(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    mkey, mtype = _pick(p, "meeting_type", {
        "discovery": "初次需求會", "proposal": "提案討論會", "weekly": "週會進度會", "closing": "結案續約會",
    }, "weekly")
    focus = {
        "discovery": "目標、預算、決策者、時程與紅線", "proposal": "客戶對每個方案的反應、反對理由與拍板條件",
        "weekly": "進度落差、卡點與下週承諾", "closing": "成果確認、尾款、素材交接與續約意願",
    }[mkey]
    follow = _flag(p, "include_followup", True)
    client = _s(p, "client_name", 100)
    prompt = _head("SOP-09｜客戶會議紀要轉執行清單", brand, [
        ("客戶名稱", client or "未提供"), ("會議類型", f"{mtype}（特別留意：{focus}）"),
        ("會議逐字稿／筆記", _s(p, "transcript", 45000, "（見匯入檔案；若也沒有，列出需補齊的會議資訊）")),
    ])
    prompt += (
        "### 1. 會議紀要四段拆解\n"
        "- 只寫會議中真的說過的內容；語意模糊或同音聽錯的地方標「待確認」，不要替任何人承諾。\n"
        "#### ① 已拍板決議\n"
        "#### ② 我方待辦\n- 每項一行：`- [ ] 任務內容（負責角色・建議死線）`，供系統匯入待辦。會議沒講死線時寫「死線待定」。\n"
        "#### ③ 客戶待提供素材／確認項\n"
        "#### ④ 潛在風險與範疇膨脹（Scope Creep）提醒\n- 指出哪句話超出原範圍，並給一句可直接回覆客戶的說法。\n"
        + (
            "### 2. 會後確認信\n- 第一行寫「主旨：…」，空一行後是正文：覆述決議、我方待辦、客戶待提供項與期限，結尾請對方回覆確認。用純文字條列，不用 Markdown 表格；內部風險與 Scope Creep 不可寫進信裡。\n"
            f"- {_marked('COPY:FOLLOWUP_EMAIL', '主旨與正文')}。\n"
            if follow else ""
        )
        + _confirm("死線、負責角色、客戶待提供項")
    )
    return _spec("sop-09", "juno", ["meeting"], prompt, [_source_block(ctx, "會議逐字稿檔案")],
                 f"{client[:40] or brand.get('name')} 會議紀要轉執行清單", client_name=client, meeting_type=mkey, include_followup=follow)


def _sop10(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    naming = _flag(p, "include_naming", True)
    model_key, model = _pick(p, "coop_model", {"project": "單次專案", "retainer": "月費顧問", "performance": "成效分潤"}, "project")
    model_rule = {
        "project": "依交付項目計價，寫明驗收標準",
        "retainer": "寫明每月固定時數或產出、未用完是否遞延、最短合約期與終止通知期",
        "performance": "寫明底薪、分潤基準與歸因方式、數據稽核權、退貨扣除與結算日",
    }[model_key]
    prompt = _head("SOP-10｜品牌命名、提案骨架與報價單（SOW）", brand, [
        ("定位方向／詢價需求", _s(p, "brief", 6000, "（依承接素材擬定假設性需求）")),
        ("客戶預算區間", _s(p, "budget_band", 120, "未提供")), ("合作模式", f"{model}（{model_rule}）"),
        ("請款里程碑", _s(p, "milestones", 120, "50% / 50%")), ("備註", _s(p, "note", 1000, "無")),
    ])
    prompt += (
        ("### ✨ 品牌命名\n- 明喻／隱喻／抽象 3 組方向，每組 3 個備選，評估好唸、好記、好搜、可延伸、無負面諧音、可註冊；提醒定案前須做商標與網域檢索，不可宣稱已可註冊。\n" if naming else "")
        + "### 1. 提案骨架與交付項目\n- 交付項目、各項修改次數上限、時程里程碑、需要客戶配合的事項與逾期處理。\n"
        "### 2. 三階報價方案\n- 基礎／標準／全案三階，用表格對照交付項目、修改次數、時程與金額；至少一階落在客戶預算區間內。金額標註為「建議報價，待人工確認」，並寫出估算依據。\n"
        "- 列出各期請款比例、觸發條件與付款期限，比例加總須為 100%。\n"
        "### 3. 🛡️ 防範無限改稿條款\n"
        "- Out-of-Scope 清單、一次「修改」的定義、超次加價規則、急件加成與時限、需求變更流程、暫停與終止條件。用一般人看得懂的句子，並提醒正式簽約前由專業人士審閱。\n"
        "### 4. 對外報價摘要\n"
        "- 寫給客戶看的版本：合作內容、方案與金額、時程、請款方式、修改與加價規則、報價有效期。純文字條列，不用 Markdown 表格；不得出現毛利、底價、估算依據或內部備註。\n"
        f"- {_marked('COPY:CLIENT_QUOTE', '這份摘要')}。\n"
        "### 5. 內部備註（不對外）\n- 議價底線建議、風險與可讓步項目。\n"
        + _confirm("報價金額、交付範圍、請款比例")
    )
    return _spec("sop-10", "polaris", ["positioning", "meeting"], prompt, [_source_block(ctx, "客戶詢價信／RFP／承接素材")],
                 f"{brand.get('name')} {'命名與' if naming else ''}報價 SOW", hints="checkup|健檢|sow", include_naming=naming, coop_model=model_key)


def _sop11(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    types = {
        "reel_short": ("短影音（Reels／Shorts／TikTok）", "short|reel|短影音"),
        "ai_music_mv": ("AI 音樂影片／情境 MV", "music|\\bmv\\b|音樂"),
        "code_typewriter": ("程式碼／工具操作打字機解說片", "typewriter|打字機|code"),
        "promo_explainer": ("品牌／產品動態介紹片", "motion|explainer|動態"),
    }
    vkey, _ = _pick(p, "video_type", {k: v[0] for k, v in types.items()}, "reel_short")
    _, ratio = _pick(p, "aspect_ratio", {"9:16": "9:16 直式", "16:9": "16:9 橫式", "1:1": "1:1 方形"}, "9:16")
    prompts, subs = _flag(p, "include_prompts", True), _flag(p, "include_subtitles", True)
    prompt = _head("SOP-11｜短影音腳本、分鏡與上架企劃（文字企劃包）", brand, [
        ("影片型態", types[vkey][0]), ("畫面比例", ratio), ("目標長度", _s(p, "duration_sec", 60, "30–60 秒")),
        ("主題構想／對標／音樂情緒", _s(p, "concept_or_script", 6000, "（依承接內容與品牌方向企劃）")),
    ])
    prompt += (
        "（交付物是可開拍或可拿去生片的文字企劃，不是影片檔；不要宣稱已產出影片。）\n"
        "### 1. 前 3 秒鉤子與節奏\n- 3 個開場方案（畫面＋第一句話），標註 0–3 秒／中段轉折／結尾 CTA 的留人理由，推薦 1 案。\n"
        f"### 2. 秒級分鏡表\n- 表格：時間碼｜畫面與構圖（{ratio}）｜口播／音效｜字幕重點｜拍攝或生成方式。時間碼連續且總長符合目標。\n"
        + (
            "### 3. AI 生片指令\n"
            "- 最前面先給「全局風格鎖定詞（Style Lock）」：色調／質感／畫風／禁止元素，之後每鏡都沿用。\n"
            "- 逐鏡提供任何 AI 影片工具都能貼的通用 Prompt（主體、動作、鏡頭運動、光線、時長、比例，附英文版），避免要求畫面內生成文字。只有系統提示確實附上特定影音工具的 Skill 規範時，才另加該工具的專屬語法版。\n"
            "- 「AI 音樂／素材商用授權與 YouTube 營利提醒」：確認方案是否含商用權、保存授權證明、留意 Content ID、重複內容政策與 AI 合成內容揭露；以各平台最新條款為準。\n"
            if prompts else ""
        )
        + ("### 4. 繁中字幕切分稿\n- 每行 ≤ 18 字、依語意斷句、行末不放標點，附時間碼。\n" if subs else "")
        + "### 5. 📦 上架發布包裝區\n- 標題 3 組、封面大字 ≤ 8 字、說明欄（前兩行先講重點）、標籤，以及從 00:00 起算的時間戳章節（60 秒以下改給 3 個關鍵時間點）。\n"
        + _confirm("畫面風格、配樂授權、出鏡人物")
    )
    return _spec("sop-11", "nova", ["video"] + (["subtitle"] if subs else []) + ["voice"], prompt, [_source_block(ctx, "參考腳本／字幕／歌詞")],
                 f"{brand.get('name')} 影音腳本分鏡企劃", hints=types[vkey][1], video_type=vkey, aspect_ratio=ratio)


def _sop12(brand: dict[str, Any], p: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    mode, label = _pick(p, "content_mode", {
        "seo_geo_article": "官網／部落格長文（SEO＋AI 搜尋可引用架構）", "newsletter_issue": "品牌電子報單期",
        "email_sequence": "自動化培育／銷售信序列（3–5 封）", "seo_audit": "既有頁面 SEO＋AI 搜尋能見度健診",
    }, "seo_geo_article")
    is_email = mode in ("newsletter_issue", "email_sequence")
    ai_seo, verify = _flag(p, "include_ai_seo", True), _flag(p, "include_verify", True)
    prompt = _head("SOP-12｜SEO／AI 搜尋長文與電子報培育", brand, [
        ("產出類型", label), ("關鍵字／轉換目標", _s(p, "keyword_or_goal", 600, "（依核心服務與受眾痛點建議）")),
        ("待健診網址", "、".join(ctx["urls"]) or "未提供"), ("主題重點／素材", _s(p, "topic_brief", 6000, "（依承接檔案產出）")),
    ])
    if is_email:
        seq = mode == "email_sequence"
        prompt += (
            "### 1. 信件架構與主旨\n- 3 組 A/B 主旨與預覽文字，說明各自測試什麼。" + ("附整個序列的寄送間隔、每封任務與退出條件。\n" if seq else "\n")
            + "### 2. 可寄出內文\n- 單一明確 CTA，導流連結位標 `utm_source=newsletter&utm_medium=email&utm_campaign=期數代號`；沒有提供網址時寫「【請填入連結】」。\n"
            f"- 每封第一行寫「主旨：…」，空一行後是正文，純文字格式。{'各封之間用獨立一行的 `---` 分隔。' if seq else ''}{_marked('COPY:NEWSLETTER', '全部可寄出信件')}。\n"
            "### 3. 發信與追蹤\n- 分眾、寄送時段、開信與點擊的判讀方式，以及退訂連結提醒。\n"
        )
    elif mode == "seo_audit":
        prompt += (
            "### 1. 頁面現況診斷\n- 依實抓資料逐項檢查 Title、Meta description、H1–H3 層級、圖片 alt 缺漏、內文字數、Schema：現況 → 問題 → 改寫後可直接貼上的版本。沒抓到的項目標「待人工確認」。\n"
            "### 2. 搜尋意圖與內容缺口\n- 主／次關鍵字、使用者真正想問的問題、現有內容沒回答的部分。\n"
            + ("### 3. AI 搜尋引用優化\n- 40–60 字直答段、實體定義句、比較表與可引用數據的補法。\n" if ai_seo else "")
            + "### 4. 優先修改清單\n- 依影響力與工時排序。\n"
        )
    else:
        prompt += (
            "### 1. 搜尋意圖與標題組合\n- 主／次關鍵字、意圖判斷、3 組 Title（≤ 30 個中文字）與 Meta description（≤ 80 個中文字）。未查證的搜尋量不得寫數字。\n"
            + ("### 2. AI 搜尋引用優化\n- 40–60 字直答摘要、實體定義句、比較表，讓 AI 搜尋容易正確引用。\n" if ai_seo else "")
            + "### 3. 完整長文\n- 清楚 H2／H3，每節先給答案再展開；有第一手經驗與例子，去除 AI 腔。\n"
            "### 4. 內部連結與 CTA 佈局\n"
        )
    if not is_email:
        prompt += (
            "### ❓ 直答式 FAQ 與技術建議\n- 3–5 題 FAQ，每題 40–80 字直接回答；推薦 Schema 類型與理由（頁面看得到的內容才標記）；導流 UTM 建議，"
            "只用於外部渠道連回本站（如 `utm_source=threads&utm_medium=social`），站內連結不要加 UTM。\n"
        )
    if verify:
        prompt += "### 🔎 事實查證檢查表\n- 列出所有外部數據、價格與案例的來源、查證狀態與風險等級。\n"
    prompt += _confirm("關鍵字優先度、導流網址、個案引用")
    caps = ["voice", "email" if is_email else "seo", "de_ai"] + (["verify"] if verify else [])
    suffix = {"seo_geo_article": "SEO／AI 搜尋長文", "seo_audit": "SEO 健診", "newsletter_issue": "電子報", "email_sequence": "培育信序列"}[mode]
    return _spec("sop-12", "orion", caps, prompt, [_web_block(ctx, "待健診頁面"), _source_block(ctx, "筆記／情報／貼文素材")],
                 f"{brand.get('name')} {suffix}", hints="audit|健診" if mode == "seo_audit" else "", content_mode=mode)


_BUILDERS = {
    "sop-01": _sop01, "sop-02": _sop02, "sop-03": _sop03, "sop-04": _sop04, "sop-05": _sop05, "sop-06": _sop06,
    "sop-07": _sop07, "sop-08": _sop08, "sop-09": _sop09, "sop-10": _sop10, "sop-11": _sop11, "sop-12": _sop12,
}

# Payload field holding public URLs the server should fetch before the run, with its max count
SOP_URL_FIELDS: dict[str, tuple[str, int]] = {
    "sop-02": ("competitor_urls", 5), "sop-04": ("reference_url", 1), "sop-05": ("page_url", 1),
    "sop-08": ("landing_url", 1), "sop-12": ("audit_url", 1),
}


def build_sop_spec(
    sop_id: str,
    *,
    brand_cfg: dict[str, Any],
    payload: dict[str, Any] | None = None,
    source_text: str = "",
    web_text: str = "",
    urls: list[str] | None = None,
    review_memory: str = "",
) -> dict[str, Any] | None:
    builder = _BUILDERS.get(sop_id)
    if not builder:
        return None
    ctx = {"source_text": source_text, "web_text": web_text, "urls": list(urls or []), "review_memory": review_memory}
    return builder(brand_cfg, dict(payload or {}), ctx)


# ================= DELIVERABLE EXTRACTORS =================

COPY_MARKERS = ("COPY:FOLLOWUP_EMAIL", "COPY:CLIENT_QUOTE", "COPY:NEWSLETTER")


def strip_frontmatter(md_text: str) -> str:
    return re.sub(r"^---\s*\n[\s\S]*?\n---\s*\n?", "", str(md_text or "").replace("\r\n", "\n"), count=1)


def frontmatter_value(md_text: str, key: str) -> str:
    fm = re.match(r"^---\s*\n([\s\S]*?)\n---", str(md_text or "").replace("\r\n", "\n"))
    m = re.search(rf"^{re.escape(key)}:[ \t]*(.*)$", fm.group(1), flags=re.M) if fm else None
    return m.group(1).strip().strip("\"'") if m else ""


def extract_marked_blocks(md_text: str, marker: str) -> list[str]:
    key = re.escape(marker)
    found = re.findall(rf"<!--\s*{key}\s*-->([\s\S]*?)<!--\s*/{key}\s*-->", str(md_text or "").replace("\r\n", "\n"), flags=re.I)
    blocks = [re.sub(r"^\s*`{3,}\w*\s*$", "", b, flags=re.M).strip("`\n ") for b in found]
    return [b for b in blocks if b]


def markdown_to_plain(text: str) -> str:
    """Flatten Markdown into text that pastes cleanly into Gmail / LINE."""
    out: list[str] = []
    for raw in str(text or "").replace("\r\n", "\n").split("\n"):
        line = raw.rstrip()
        if re.match(r"^\s*\|[\s:\-|]+\|\s*$", line):
            continue
        if re.match(r"^\s*\|.*\|\s*$", line):
            line = "｜".join(c.strip() for c in line.strip().strip("|").split("|"))
        elif re.match(r"^\s*(?:-{3,}|\*{3,})\s*$", line):
            line = "────────────"
        line = re.sub(r"^\s*#{1,6}\s+", "", line)
        line = re.sub(r"^\s*>\s?", "", line)
        line = re.sub(r"^(\s*)[-*+]\s+(?:\[[ xX]\]\s*)?", r"\1・", line)
        line = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", lambda m: m.group(2) if m.group(1) == m.group(2) else f"{m.group(1)}：{m.group(2)}", line)
        line = re.sub(r"(\*\*|__)(.+?)\1", r"\2", line)
        line = re.sub(r"`([^`]+)`", r"\1", line)
        line = re.sub(r"<!--.*?-->", "", line)
        out.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def extract_copy_text(md_text: str, marker: str) -> str:
    if marker not in COPY_MARKERS:
        return ""
    return "\n\n────────────\n\n".join(markdown_to_plain(b) for b in extract_marked_blocks(md_text, marker))


def _clean_item(text: str) -> str:
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    return re.sub(r"`([^`]+)`", r"\1", text).strip()


def extract_p0_items(md_text: str, max_items: int = 15) -> list[dict[str, str]]:
    """Parse only the P0 fixes from an SOP-05 deliverable (headed section, or rows/bullets labelled P0)."""
    lines = strip_frontmatter(md_text).split("\n")
    heading = re.compile(r"^\s*(?:#{1,6}\s+|\*\*\s*)(.+)$")
    bullet = re.compile(r"^\s*(?:[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.、)）]\s*)(.+)$")
    candidates: list[str] = []
    in_p0 = False
    for raw in lines:
        line = raw.strip()
        b = bullet.match(line)
        h = None if b else heading.match(line)
        if h:
            # "P0 / P1 / P2 清單" is the parent title, not the P0 section itself
            in_p0 = "P0" in h.group(1).upper() and not re.search(r"P[12]", h.group(1).upper())
            continue
        if line.startswith("|") and line.endswith("|"):
            cols = [_clean_item(c) for c in line.strip("|").split("|")]
            if re.match(r"^\|[\s:\-|]+\|$", line):
                continue
            tag = next((i for i, c in enumerate(cols) if re.match(r"^\W*P0\b", c, flags=re.I)), -1)
            rest = [c for i, c in enumerate(cols) if c and i != tag]
            if tag >= 0 and rest:
                candidates.append(" · ".join(rest[:3]))
            continue
        if not b:
            continue
        text = _clean_item(b.group(1))
        labelled = re.match(r"^\W*P0\b[\W_]*(.+)$", text, flags=re.I)
        if labelled:
            candidates.append(labelled.group(1).strip())
        elif in_p0 and not re.match(r"^\W*P[12]\b", text, flags=re.I) and not re.match(r"^\s{2,}", raw):
            candidates.append(text)
    items: list[dict[str, str]] = []
    seen: set[str] = set()
    for c in candidates:
        key = c.lower()
        if len(c) < 4 or key in seen or re.match(r"^（?(?:無|沒有|目前無)", c):
            continue
        seen.add(key)
        items.append({"text": c[:180], "dept": "資訊工程部"})
    return items[:max_items]


# ================= BRAND BRAIN WRITE-BACK =================

BRAIN_SECTIONS = {"sop-01": "定位與商業目標（SOP-01 定案）", "sop-02": "競品庫與反打切角（SOP-02）"}


def _brain_rx(sop_id: str) -> str:
    return rf"<!-- COSMOS:BRAIN:{sop_id} -->[\s\S]*?<!-- /COSMOS:BRAIN:{sop_id} -->"


def split_brand_brain(text: str) -> tuple[str, str]:
    """Return (hand-written brand text, managed brain sections)."""
    managed: list[str] = []
    base = text
    for sid in BRAIN_SECTIONS:
        for m in re.findall(_brain_rx(sid), base):
            managed.append(re.sub(r"<!--.*?-->", "", m).strip())
        base = re.sub(_brain_rx(sid), "", base)
    return base.strip(), "\n\n".join(managed)


def brand_brain_target(project_dir: Path, brand_cfg: dict[str, Any]) -> Path:
    """Pick the only file write-back may touch: brands/<id>.md, or brand-profile.md when a self brand uses it."""
    root = project_dir.resolve()
    brands_dir = root / "brands"
    main_profile = root / "brand-profile.md"
    for raw in brand_cfg.get("profile_paths") or []:
        p = Path(str(raw)).expanduser()
        rp = (p if p.is_absolute() else root / p).resolve()
        if rp.name.endswith(".example.md"):  # tracked by git: client data must never land here
            continue
        if (rp.parent == brands_dir and rp.suffix == ".md") or (rp == main_profile and _is_self(brand_cfg)):
            return rp
    return brands_dir / f"{safe_brand_file_id(str(brand_cfg.get('id') or ''))}.md"


def update_brand_brain(project_dir: Path, brand_cfg: dict[str, Any], sop_id: str, md_text: str) -> Path:
    if sop_id not in BRAIN_SECTIONS:
        raise ValueError("只有 SOP-01／SOP-02 的產出可以寫回品牌大腦")
    blocks = extract_marked_blocks(md_text, "BRAND:BRAIN")
    if not blocks:
        raise ValueError("這份產出沒有「品牌大腦摘要」區段（可能是舊版產出），請重跑一次再寫回")
    root = project_dir.resolve()
    target = brand_brain_target(project_dir, brand_cfg)
    # resolve() again so a symlink inside brands/ cannot lead the write elsewhere
    real = target.resolve()
    if real != target or not (real.parent == root / "brands" or real == root / "brand-profile.md") or real.suffix != ".md":
        raise ValueError("品牌檔路徑不在允許範圍內")
    summary = re.sub(r"<!--|-->", "", "\n\n".join(blocks)).strip()[:2400]
    section = (
        f"<!-- COSMOS:BRAIN:{sop_id} -->\n## 🧠 {BRAIN_SECTIONS[sop_id]}\n> 由 Cosmos {sop_id.upper()} 寫回 · {_now_iso()[:16]}\n\n"
        f"{summary}\n<!-- /COSMOS:BRAIN:{sop_id} -->"
    )
    current = target.read_text(encoding="utf-8") if target.exists() else f"# {brand_cfg.get('name', '品牌')} — 品牌大腦\n"
    if re.search(_brain_rx(sop_id), current):
        updated = re.sub(_brain_rx(sop_id), lambda _m: section, current, count=1)
    else:
        updated = current.rstrip() + "\n\n" + section + "\n"
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".md.tmp")
    tmp.write_text(updated, encoding="utf-8")
    os.replace(tmp, target)
    return target


def extract_sop09_action_items(md_text: str, max_items: int = 12) -> list[dict[str, str]]:
    """Parse actionable '② 我方待辦' / task list items from an SOP-09 deliverable for HUB todo import."""
    text = str(md_text or "").replace("\r\n", "\n")
    # Remove frontmatter
    text = re.sub(r"^---\s*\n[\s\S]*?\n---\s*\n?", "", text, count=1)

    # Prefer section under ② 我方待辦 or 待同步專案任務清單
    section = ""
    m = re.search(
        r"(?:②\s*我方待辦|#{2,4}\s*[^\n]*(?:我方待辦|待同步專案任務清單|待推入\s*AlleyVerse)[^\n]*)\n([\s\S]*?)(?=\n(?:#{2,4}\s|[-*]\s*[③④]|③|④)|$)",
        text,
    )
    if m:
        section = m.group(1)
    else:
        section = text

    items: list[dict[str, str]] = []
    seen: set[str] = set()
    for raw in section.splitlines():
        line = raw.strip()
        if not line:
            continue
        # Match markdown checkbox, bullet, or numbered list item (skip table divider / headers)
        bm = re.match(r"^(?:[-*+]\s*(?:\[[ xX]\]\s*)?|\d+[\.、\)）]\s+)(.+)$", line)
        if not bm:
            # Also support markdown table rows (| 標題 | 角色 | 死線 |)
            if line.startswith("|") and line.endswith("|") and not re.match(r"^\|[\s:\-|]+\|$", line):
                cols = [c.strip() for c in line.strip("|").split("|")]
                if len(cols) >= 2 and cols[0] and not any(h in cols[0] for h in ("標題", "任務", "項目", "待辦")):
                    cand = " · ".join(c for c in cols[:3] if c)
                else:
                    continue
            else:
                continue
        else:
            cand = bm.group(1).strip()

        cand = re.sub(r"\*\*([^*]+)\*\*", r"\1", cand)
        cand = re.sub(r"`([^`]+)`", r"\1", cand).strip()
        if len(cand) < 4 or cand.startswith(("①", "③", "④")):
            continue
        key = cand.lower()
        if key in seen:
            continue
        seen.add(key)
        items.append({"text": cand[:180], "dept": "業務合作部"})
        if len(items) >= max_items:
            break
    return items


def extract_title_and_body(md_text: str, fallback_title: str = "Cosmos OS 產出") -> tuple[str, str]:
    body = md_text
    title = fallback_title
    fm = re.match(r"^---\s*\n(.*?)\n---\s*\n?", md_text, flags=re.S)
    if fm:
        body = md_text[fm.end():]
        tm = re.search(r"^title:\s*(.+)$", fm.group(1), flags=re.M)
        if tm:
            title = tm.group(1).strip().strip("\"'")
    h1 = re.search(r"^#\s+(.+)$", body, flags=re.M)
    if h1 and (not title or title == fallback_title):
        title = h1.group(1).strip()
    return title[:100], body.strip()
