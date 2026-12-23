#!/usr/bin/env python3
"""
Cosmos OS BYOS（Bring Your Own Skills）自動收編與智慧分部門引擎（skill_router.py）
- 自動掃描本機所有設定目錄與使用者自訂資料夾的 SKILL.md（零外部依賴）
- 三層部門判定：
  1. 使用者網頁手動改派（skill_overrides，最高優先、絕不改寫原始 SKILL.md）
  2. 設定檔明確綁定（agents[].skills）
  3. 零 Token 語意關鍵字評分引擎（自動推薦最合適的宇宙部門＋附一句歸類原因）
- 能力標籤（CAPABILITY_RULES）＋ resolve_sop_skills：依 SOP 需要的能力自動掛載本機 Skill，
  沒裝外部 Skill 時降級為 repo 內建免費 Skill 或純內建規範；接案品牌絕不自動掛載口吻類 Skill
- 內建舊角色代號相容（maya→lyra / ada→vega / iris→orion / nora→juno / devin→atlas / leon→aura）
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

LEGACY_AGENT_ALIASES: dict[str, str] = {
    "maya": "lyra",
    "ada": "vega",
    "iris": "orion",
    "nora": "juno",
    "devin": "atlas",
    "leon": "aura",
    "tess": "vega",
    "theo": "lyra",
    "jack": "juno",
}

# Semantic keyword rules for zero-token auto-department classification (BYOS)
DEPT_KEYWORD_RULES: list[tuple[str, str, list[str]]] = [
    (
        "nova",
        "影音／動畫／字幕／YouTube 媒體",
        [
            "video", "reel", "short", "tiktok", "youtube", "subtitle", "caption", "stt", "transcribe",
            "elevenlabs", "remotion", "hyperframes", "seedance", "gsap", "animejs", "lottie", "three",
            "waapi", "keyframes", "motion", "animation", "typewriter", "music", "audio", "podcast",
            "libtv", "影片", "短影音", "字幕", "校稿", "剪輯", "動畫", "逐字稿", "音樂", "腳本分解", "script-breakdown",
        ],
    ),
    (
        "aura",
        "視覺設計／生圖／海報／簡報 Deck",
        [
            "image", "poster", "visual", "design", "canva", "figma", "ppt", "deck", "slide", "kv",
            "midjourney", "flux", "prompt-generator", "social-card", "memorability", "aesthetic",
            "生圖", "海報", "主視覺", "圖卡", "視覺", "簡報", "投影片", "美感", "版式", "品牌套件",
        ],
    ),
    (
        "orion",
        "競品拆解／輿情／受眾調研／SEO",
        [
            "competitor", "sentiment", "customer-research", "persona", "icp", "voc", "jtbd",
            "seo", "keyword", "search", "intel", "teardown", "profiling", "research", "review mining",
            "競品", "輿情", "留言", "受眾", "調研", "關鍵字", "搜尋", "情報", "風向", "評價",
        ],
    ),
    (
        "polaris",
        "品牌策略／定位／目標拆解／情報轉策略",
        [
            "positioning", "strategy", "revenue", "target", "constraint", "rescue", "triage",
            "brand-strategy", "marketing-plan", "marketing-ideas", "pricing", "offer", "roadmap",
            "定位", "策略", "全案", "商業目標", "業績", "山窮水盡", "資源受限", "情報轉", "品牌健檢", "企劃",
        ],
    ),
    (
        "vega",
        "數據復盤／去 AI 味／查證／盲測評分",
        [
            "analytics", "content-analyzer", "benchmark", "median", "funnel", "verify", "fact",
            "humanize", "de-ai", "slop", "cheat-", "score", "retro", "predict", "rubric", "blind",
            "數據", "復盤", "中位數", "健康度", "查證", "去ai", "去 ai", "ai 味", "盲測", "打分", "校對",
        ],
    ),
    (
        "juno",
        "KOL 網紅／廣告投放／營運合作",
        [
            "influencer", "kol", "koc", "ad-creative", "ads", "roas", "capi", "meta 廣告",
            "campaign", "hello-nora", "outreach", "partnership", "sponsor", "crm", "cold-email",
            "網紅", "業配", "合作需求", "廣告", "投放", "營運長", "排程", "活動",
        ],
    ),
    (
        "atlas",
        "程式開發／資安／轉換頁／自動化工具",
        [
            "security", "landing-page", "cro", "audit", "code", "dev", "cli", "mcp", "api", "plugin",
            "workflow", "sync", "harness", "docker", "deploy", "tailwind", "css", "html", "sql",
            "資安", "銷售頁", "首頁", "轉換", "程式", "自動化", "同步", "腳本", "漏洞", "框架",
        ],
    ),
    (
        "lyra",
        "文案寫作／社群貼文／電子報／語氣",
        [
            "copy", "headline", "slogan", "social", "threads", "instagram", "linkedin", "twitter",
            "email", "newsletter", "edm", "voice", "oral", "repurpos", "redbook", "theo", "content-flow",
            "文案", "切角", "標題", "主張", "貼文", "電子報", "口吻", "語氣", "口語", "小紅書", "一魚多吃", "飛輪",
        ],
    ),
]


# ================= CAPABILITY TAGS (BYOS → SOP AUTO-MATCHING) =================
# capability: (label, id/name regex, description regex, exclusion regex on id)
# One id/name hit, or two distinct description hits, tags the skill. No private skill names live here.
CAPABILITY_RULES: dict[str, tuple[str, str, str, str]] = {
    "voice": (
        "品牌口吻",
        r"\bvoice\b|\btone\b|\boral\b|口吻|語氣|口語|文風",
        r"口吻|語氣|口語|文風|brand voice|tone of voice|writing (?:voice|style)|in (?:my|her|his|their|your|our) voice",
        r"\b(?:tts|stt|clone|cloning|speech|over|voiceover|audio|call|agent|positioning|checkup|humanizer)\b",
    ),
    "positioning": (
        "定位策略",
        r"positioning|brand strategy|定位",
        r"品牌定位|定位健檢|品牌全案|brand positioning|value proposition|商業目標",
        r"\bsocial\b",
    ),
    "competitor": (
        "競品拆解",
        r"competitor|competitive|teardown|競品",
        r"競品|競爭對手|competitor profil|competitive intelligence",
        r"\b(?:seo|sentiment)\b",
    ),
    "sentiment": (
        "輿情痛點",
        r"sentiment|social listening|輿情|customer research",
        r"輿情|社群留言|負向|review mining|voice of customer|customer sentiment",
        r"",
    ),
    "campaign": (
        "檔期主張",
        r"campaign|headline|copy angle|切角|主張|檔期",
        r"切角|行銷主張|campaign plan|slogan|檔期活動",
        r"\b(?:email|ads?)\b",
    ),
    "kol": ("KOL 合作", r"\bkol\b|\bkoc\b|influencer|creator partnership|網紅", r"網紅|\bkol\b|influencer|創作者合作", r""),
    "social": (
        "社群內容",
        r"\bsocial\b|\bthreads\b|\bhook\b|貼文",
        r"threads|instagram|貼文|social media|社群貼文|virality",
        r"analy[sz]er|positioning|sentiment|\bcards?\b|influencer|poster|\bvideo\b|\bseo\b|\bads?\b",
    ),
    "cro": ("頁面轉換", r"landing page|\bcro\b|conversion|銷售頁", r"銷售頁|landing page|conversion rate|首頁六項|轉換率優化", r"\b(?:design|copywriting|ads?)\b"),
    "analytics": (
        "數據復盤",
        r"analytics|metrics|content analy[sz]er|復盤",
        r"中位數|benchmark|復盤|漏斗|成效數據|performance data",
        r"\b(?:seo|video|persona|predict|publish)\b",
    ),
    "deck": (
        "簡報 Deck",
        r"\bdecks?\b|\bpptx?\b|\bslides?\b|presentation|簡報",
        r"簡報|投影片|pptx?\b|presentation|slide deck",
        r"\b(?:video|social)\b",
    ),
    "ads": ("廣告投放", r"\bads?\b|roas|廣告", r"meta 廣告|\broas\b|paid advertising|廣告投放|投放手", r"\bdesign\b"),
    "meeting": ("會議轉執行", r"meeting|minutes|會議", r"會議紀要|會議記錄|meeting (?:notes|minutes)|action items", r""),
    "video": (
        "影音企劃",
        r"\bvideo\b|\breels?\b|short form|storyboard|script|影片|短影音|分鏡",
        r"短影音|分鏡|text-to-video|video (?:creation|generation|production)|\breels?\b|影片腳本|動態影片",
        r"\b(?:setup|core|cli|registry|media|keyframes|creative|animation|website|subtitle)\b",
    ),
    "subtitle": ("字幕逐字稿", r"subtitle|caption|\bsrt\b|\bstt\b|transcri|字幕", r"校稿字幕|字幕校稿|word-level subtitles|speech-to-text", r""),
    "seo": ("SEO／AI 搜尋", r"\bseo\b|\bgeo\b|\baeo\b", r"\bseo\b|ai overviews|關鍵字研究|搜尋引擎", r""),
    "email": ("電子報信件", r"\bemails?\b|newsletter|\bedm\b|電子報", r"email sequence|drip campaign|電子報撰寫|培育信", r"\bcold\b"),
    "verify": ("事實查證", r"\bverify\b|fact check|查證", r"事實查證|快速查證|fact-?check", r""),
    "de_ai": ("去 AI 味", r"\bde ai\b|humaniz|\bslop\b|去 ?ai", r"去 ?ai ?(?:味|腔)|remove ai|ai 生成痕跡|ai writing patterns", r"\boral\b|\bvoice\b"),
}

# Free skills shipped with this repo: tagged explicitly because each one covers several stages.
BUILTIN_CAPABILITIES: dict[str, list[str]] = {
    "brand-intel-triage": ["positioning"],
    "competitor-quick-teardown": ["competitor"],
    "content-metrics-retro": ["analytics"],
    "meeting-to-action-sow": ["meeting"],
    "social-hook-writer": ["social"],
    "visual-brief-director": ["video"],
}

# Order matters: first capability with a match becomes the primary Skill.
SOP_CAPABILITIES: dict[str, list[str]] = {
    "sop-01": ["positioning"],
    "sop-02": ["competitor", "sentiment"],
    "sop-03": ["campaign", "kol", "voice"],
    "sop-04": ["voice", "social", "de_ai", "verify"],
    "sop-05": ["cro"],
    "sop-06": ["analytics", "ads"],
    "sop-07": ["deck", "verify"],
    "sop-08": ["ads", "analytics", "voice"],
    "sop-09": ["meeting"],
    "sop-10": ["positioning", "meeting"],
    "sop-11": ["video", "subtitle", "voice"],
    "sop-12": ["voice", "seo", "email", "de_ai", "verify"],
}
MAX_MOUNTED_SKILLS = 5
_CJK_RX = re.compile(r"[\u4e00-\u9fff]")


def _norm_words(text: str) -> str:
    return re.sub(r"[-_/]+", " ", str(text or "").lower())


def detect_capabilities(skill_id: str, name: str = "", desc: str = "", builtin: bool = False) -> dict[str, int]:
    """Return {capability: score} for one SKILL.md using zero-token heuristics."""
    if builtin and skill_id in BUILTIN_CAPABILITIES:
        return {cap: 5 for cap in BUILTIN_CAPABILITIES[skill_id]}
    ident = _norm_words(f"{skill_id} {name}")
    low_desc = str(desc or "").lower()
    scores: dict[str, int] = {}
    for cap, (_label, id_rx, desc_rx, not_rx) in CAPABILITY_RULES.items():
        if not_rx and re.search(not_rx, _norm_words(skill_id)):
            continue
        id_hit = bool(re.search(id_rx, ident))
        desc_hits = len(set(re.findall(desc_rx, low_desc)))
        # Voice errs on the side of tagging: a missed one could leak a personal tone into client work.
        need = 1 if cap == "voice" else 2
        if id_hit or desc_hits >= need:
            scores[cap] = (6 if id_hit else 0) + min(desc_hits, 4)
    return scores


def _mark_voice_linked(skills: list[dict[str, Any]], bodies: dict[str, str]) -> None:
    """Flag Skills whose instructions pull in a personal-voice Skill or voice profile (blocked for client brands)."""
    voice_ids = [s["id"] for s in skills if "voice" in s["capabilities"] and re.search(r"[-_]", s["id"])]
    rx = re.compile("|".join([re.escape(v) for v in voice_ids] + [r"voice[-_ ]profile"]), flags=re.I)
    for s in skills:
        s["voice_linked"] = s["src"] != "builtin" and ("voice" in s["capabilities"] or bool(rx.search(bodies.get(s["id"], ""))))


def _as_id_list(raw: Any) -> list[str]:
    if isinstance(raw, str):
        raw = re.split(r"[,，\s]+", raw)
    return [str(x).strip() for x in raw if str(x).strip()] if isinstance(raw, (list, tuple)) else []


def resolve_sop_skills(
    sop_id: str,
    brand_cfg: dict[str, Any] | None,
    skills_index: list[dict[str, Any]],
    capability_tags: list[str] | None = None,
    *,
    hints: str = "",
    agent_id: str = "",
    limit: int = MAX_MOUNTED_SKILLS,
) -> dict[str, Any]:
    """
    Pick at most one Skill per capability the SOP needs.
    Priority: explicit brand binding (voice_skills / skill_bindings) > installed BYOS Skill > repo built-in > none.
    Client brands never receive voice Skills (or Skills that load one) unless the user bound them on purpose.
    """
    brand = brand_cfg or {}
    is_client = str(brand.get("mode") or "self") != "self"
    caps = list(capability_tags if capability_tags is not None else SOP_CAPABILITIES.get(sop_id, []))
    by_id = {str(s.get("id", "")).lower(): s for s in skills_index}
    bindings = brand.get("skill_bindings") if isinstance(brand.get("skill_bindings"), dict) else {}
    hint_rx = re.compile(hints, flags=re.I) if hints else None

    mounts: list[dict[str, Any]] = []
    missing: list[str] = []
    used: set[str] = set()

    def _mount(sk: dict[str, Any], cap: str, bound: bool) -> None:
        if sk["id"] in used or len(mounts) >= limit:
            return
        used.add(sk["id"])
        mounts.append({
            "id": sk["id"],
            "name": sk.get("name") or sk["id"],
            "capability": cap,
            "label": CAPABILITY_RULES.get(cap, (cap,))[0],
            "external": sk.get("src") != "builtin",
            "bound": bound,
        })

    for cap in caps:
        wanted = _as_id_list(brand.get("voice_skills")) if cap == "voice" else _as_id_list(bindings.get(cap))
        explicit = []
        for sid in wanted:
            sk = by_id.get(sid.lower())
            if sk:
                explicit.append(sk)
            else:
                missing.append(sid)
        if explicit:
            for sk in explicit[:2]:
                _mount(sk, cap, True)
            continue
        if cap == "voice" and is_client:
            continue

        def _rank(sk: dict[str, Any]) -> tuple[int, int]:
            score = int(sk["capabilities"][cap])
            if sk.get("assigned_by") in ("config", "manual"):
                score += 3
                if agent_id and sk.get("agent_id") == agent_id:
                    score += 1
            if hint_rx and hint_rx.search(f"{sk['id']} {sk.get('desc', '')}"):
                score += 5
            if _CJK_RX.search(str(sk.get("desc") or "")):  # deliverables are always zh-TW
                score += 2
            return (0 if sk.get("src") == "builtin" else 1, score)

        pool = [
            s for s in skills_index
            if cap in (s.get("capabilities") or {})
            and s["id"] not in used
            and not (is_client and s.get("voice_linked"))
            # A tone Skill may only enter through the voice slot
            and (cap == "voice" or "voice" not in s["capabilities"])
        ]
        if pool:
            _mount(max(pool, key=_rank), cap, False)

    return {
        "primary_skill": mounts[0]["id"] if mounts else "",
        "extra_skills": [m["id"] for m in mounts[1:]],
        "mounts": mounts,
        "external_count": sum(1 for m in mounts if m["external"]),
        "missing": missing,
    }


def resolve_agent_id(raw_id: str, valid_ids: set[str]) -> str:
    cid = (raw_id or "").strip().lower()
    if cid in valid_ids:
        return cid
    mapped = LEGACY_AGENT_ALIASES.get(cid, "")
    if mapped in valid_ids:
        return mapped
    return "cosmo" if "cosmo" in valid_ids else (next(iter(valid_ids)) if valid_ids else "cosmo")


def parse_skill_frontmatter(raw: str) -> tuple[str, str]:
    name = ""
    desc = ""
    fm = re.match(r"^---\s*\n(.*?)\n---", raw, flags=re.S)
    if not fm:
        return name, desc
    block = fm.group(1)
    nm = re.search(r"^name:\s*(.+)$", block, flags=re.M)
    if nm:
        name = nm.group(1).strip().strip("\"'")
    dm = re.search(r"^description:\s*([|>]?)\s*(.*)$", block, flags=re.M)
    if dm:
        if dm.group(1) in ("|", ">"):
            after = block[dm.end():].splitlines()
            lines = []
            for ln in after:
                if ln.startswith("  ") or ln.startswith("\t"):
                    lines.append(ln.strip())
                elif ln.strip() == "":
                    continue
                else:
                    break
            desc = " ".join(lines).strip()
        else:
            desc = dm.group(2).strip().strip("\"'")
    return name, desc


def classify_skill(
    skill_id: str,
    name: str,
    desc: str,
    folder_hint: str,
    agents_by_id: dict[str, dict[str, Any]],
    config_bindings: dict[str, str],
    manual_overrides: dict[str, str],
) -> tuple[str, str, str]:
    """Return (agent_id, assigned_by, reason)."""
    valid_ids = set(agents_by_id.keys())

    # 1. Manual override from user UI
    if skill_id in manual_overrides:
        aid = resolve_agent_id(manual_overrides[skill_id], valid_ids)
        return aid, "manual", "使用者於介面手動指派"

    # 2. Explicit binding from cosmos.config.json agents[].skills
    if skill_id in config_bindings:
        aid = resolve_agent_id(config_bindings[skill_id], valid_ids)
        return aid, "config", "預設部門編制對應"

    # 3. Folder hint (e.g. _video-motion directory -> Nova)
    if "video" in folder_hint.lower() or "motion" in folder_hint.lower():
        if "nova" in valid_ids:
            return "nova", "auto", "偵測來自影音動畫目錄 → 自動收編至媒體製片部"

    # 4. Zero-token semantic keyword scoring
    haystack = f"{skill_id} {name} {desc}".lower()
    best_agent = ""
    best_score = 0
    best_label = ""
    best_hits: list[str] = []

    for aid, label, keywords in DEPT_KEYWORD_RULES:
        if aid not in valid_ids:
            continue
        hits = [kw for kw in keywords if kw in haystack]
        # Give extra weight if keyword matches skill_id directly
        score = len(hits) + sum(2 for kw in hits if kw in skill_id.lower())
        if score > best_score:
            best_score = score
            best_agent = aid
            best_label = label
            best_hits = hits[:3]

    if best_agent and best_score > 0:
        hit_str = " / ".join(best_hits)
        return best_agent, "auto", f"自動識別關鍵字（{hit_str}）→ {best_label}"

    fallback = "cosmo" if "cosmo" in valid_ids else (next(iter(valid_ids)) if valid_ids else "cosmo")
    return fallback, "auto", "通用跨部門技能 → 預設交由總長室統籌"


def scan_and_route_skills(
    *,
    config: dict[str, Any],
    project_dir: Path,
    custom_dirs: list[str],
    manual_overrides: dict[str, str],
    friendly_names: dict[str, str],
) -> dict[str, Any]:
    agents_list = config.get("agents") or []
    agents_by_id = {a["id"]: a for a in agents_list if isinstance(a, dict) and a.get("id")}
    config_bindings: dict[str, str] = {}
    for ag in agents_list:
        for sid in ag.get("skills") or []:
            config_bindings[sid] = ag["id"]

    raw_dirs: list[str] = []
    for d in list(config.get("skills_dirs") or []) + list(custom_dirs or []):
        s = str(d).strip()
        if s and s not in raw_dirs:
            raw_dirs.append(s)

    skills: list[dict[str, Any]] = []
    bodies: dict[str, str] = {}
    seen_ids: set[str] = set()
    scanned_dirs: list[dict[str, Any]] = []
    agent_skills_map: dict[str, list[str]] = {aid: [] for aid in agents_by_id}
    dept_counts: dict[str, int] = {}

    for raw_d in raw_dirs:
        p = Path(raw_d).expanduser()
        if not p.is_absolute():
            p = (project_dir / p).resolve()
        else:
            try:
                p = p.resolve()
            except Exception:
                pass
        exists = False
        try:
            exists = p.exists() and p.is_dir()
        except Exception:
            exists = False

        dir_found = 0
        if exists:
            is_builtin_repo = p == (project_dir / "skills").resolve()
            try:
                entries = sorted(p.iterdir(), key=lambda x: x.name.lower())
            except Exception:
                entries = []
            for folder in entries:
                if folder.name.startswith(".") or folder.name.startswith("_"):
                    continue
                skill_md = folder / "SKILL.md"
                try:
                    if not folder.is_dir() or not skill_md.exists():
                        continue
                except Exception:
                    continue
                sid = folder.name
                if sid in seen_ids:
                    continue
                seen_ids.add(sid)

                raw = skill_md.read_text(encoding="utf-8", errors="replace")
                fm_name, fm_desc = parse_skill_frontmatter(raw)
                short_desc = (fm_desc[:82] + "…") if len(fm_desc) > 83 else fm_desc
                display_name = friendly_names.get(sid) or fm_name or sid

                agent_id, assigned_by, reason = classify_skill(
                    skill_id=sid,
                    name=display_name,
                    desc=fm_desc,
                    folder_hint=p.name,
                    agents_by_id=agents_by_id,
                    config_bindings=config_bindings,
                    manual_overrides=manual_overrides,
                )
                ag = agents_by_id.get(agent_id) or {"name": agent_id, "dept": "👑 總長辦公室", "preferred_engine": "claude"}
                dept_label = ag.get("dept", "👑 總長辦公室")
                dept_full = f"{dept_label} · {ag.get('name', agent_id)}"
                engine = str(ag.get("preferred_engine", "claude")).upper()
                src = "builtin" if is_builtin_repo else ("pocket" if p.name == "skills" and ".agents" not in str(p) and ".claude" not in str(p) and ".codex" not in str(p) else "byos")

                agent_skills_map.setdefault(agent_id, []).append(sid)
                dept_counts[dept_label] = dept_counts.get(dept_label, 0) + 1
                dir_found += 1

                bodies[sid] = raw
                skills.append({
                    "id": sid,
                    "capabilities": detect_capabilities(sid, fm_name, fm_desc, builtin=is_builtin_repo),
                    "name": display_name,
                    "src": src,
                    "agent_id": agent_id,
                    "agent_name": ag.get("name", agent_id),
                    "dept_group": dept_label,
                    "dept": dept_full,
                    "engine": engine,
                    "assigned_by": assigned_by,
                    "reason": reason,
                    "desc": short_desc or "本機自動偵測之 SKILL.md",
                    "path": str(skill_md.resolve()),
                    "source_dir": str(p),
                    "tokens_est": max(1, int(len(raw) / 2.2)),
                })

        scanned_dirs.append({
            "raw": raw_d,
            "resolved": str(p),
            "exists": exists,
            "count": dir_found,
            "is_custom": raw_d in (custom_dirs or []),
        })

    _mark_voice_linked(skills, bodies)

    return {
        "skills": skills,
        "total_count": len(skills),
        "byos_count": sum(1 for s in skills if s["src"] != "builtin"),
        "builtin_count": sum(1 for s in skills if s["src"] == "builtin"),
        "auto_classified_count": sum(1 for s in skills if s["assigned_by"] == "auto"),
        "dept_counts": dept_counts,
        "agent_skills_map": agent_skills_map,
        "scanned_dirs": scanned_dirs,
    }
