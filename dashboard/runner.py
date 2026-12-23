#!/usr/bin/env python3
"""
Cosmos OS 本機真執行引擎（Local Runner，零外部套件依賴）
- 自動偵測本機可用引擎：Claude Code CLI / Codex CLI / Gemini API
- 自動組裝脈絡：Agent 角色定義 ＋ Brand Profile（品牌大腦）＋ 指定 SKILL.md
- 背景執行子程序／API 呼叫，支援即時狀態回報、真實 Token 統計與中途取消
- 產出標準 Markdown 檔案，供拍板白板（Security Gate）直接閱覽、編修與核准
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

import sop_engine

TW_TZ = timezone(timedelta(hours=8))

_LOCK = threading.Lock()
_ACTIVE_PROCS: dict[str, subprocess.Popen[str]] = {}
_CANCELLED_RUNS: set[str] = set()


def _now_tw() -> datetime:
    return datetime.now(TW_TZ)


def _now_iso() -> str:
    return _now_tw().strftime("%Y-%m-%d %H:%M:%S+08:00")


def _slugify(text: str, max_len: int = 28) -> str:
    clean = re.sub(r"[^\w\u4e00-\u9fff-]+", "-", text.strip()).strip("-")
    if not clean:
        return "task"
    return clean[:max_len]


def _read_env_file_value(env_path: Path, key: str) -> str:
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
                val = v.strip().strip("\"'")
                if val and not val.startswith("<YOUR_") and val != "your_api_key_here":
                    return val
    except Exception:
        pass
    return ""


def get_secret_key(project_dir: Path, key: str) -> str:
    val = _read_env_file_value(project_dir / ".env", key)
    if val:
        return val
    env_val = os.environ.get(key, "").strip()
    if env_val:
        return env_val
    return _read_env_file_value(Path.home() / ".secrets" / "local-tools.env", key)


def get_gemini_api_key(project_dir: Path) -> str:
    return get_secret_key(project_dir, "GEMINI_API_KEY")


def _find_binary(configured: str, fallbacks: list[str]) -> str | None:
    if configured:
        found = shutil.which(configured)
        if found:
            return found
        if Path(configured).exists():
            return configured
    for cand in fallbacks:
        if Path(cand).exists():
            return cand
        found = shutil.which(cand)
        if found:
            return found
    return None


def _has_gemini_oauth() -> bool:
    try:
        return (Path.home() / ".gemini" / "oauth_creds.json").exists()
    except Exception:
        return False


def detect_engines(config: dict[str, Any], project_dir: Path) -> dict[str, dict[str, Any]]:
    runner_cfg = config.get("runner", {})
    claude_path = _find_binary(
        str(runner_cfg.get("claude_bin", "claude")),
        ["/opt/homebrew/bin/claude", "/usr/local/bin/claude", "claude"],
    )
    codex_path = _find_binary(
        str(runner_cfg.get("codex_bin", "codex")),
        ["/opt/homebrew/bin/codex", "/usr/local/bin/codex", "codex"],
    )
    gemini_bin = _find_binary("gemini", ["/opt/homebrew/bin/gemini", "/usr/local/bin/gemini", "gemini"])
    npx_bin = _find_binary("npx", ["/opt/homebrew/bin/npx", "/usr/local/bin/npx", "npx"])
    gemini_oauth = _has_gemini_oauth()
    gemini_key = get_gemini_api_key(project_dir)
    gemini_model = get_secret_key(project_dir, "GEMINI_MODEL_PRO") or str(runner_cfg.get("gemini_model_pro", "gemini-2.5-pro"))
    gemini_cli_ready = bool(gemini_oauth and (gemini_bin or npx_bin))
    gemini_ready = bool(gemini_key or gemini_cli_ready)
    anthropic_key = get_secret_key(project_dir, "ANTHROPIC_API_KEY")
    openai_key = get_secret_key(project_dir, "OPENAI_API_KEY")
    or_key = get_secret_key(project_dir, "OPENROUTER_API_KEY")
    or_url = get_secret_key(project_dir, "OPENROUTER_BASE_URL") or "https://openrouter.ai/api/v1"
    or_model = get_secret_key(project_dir, "OPENROUTER_MODEL") or "google/gemini-2.5-pro"

    return {
        "claude": {
            "id": "claude",
            "name": "Claude Code",
            "mode": "cli" if claude_path else "api",
            "ready": bool(claude_path or anthropic_key),
            "binary": claude_path or "",
            "status_label": "🟢 本機 CLI 就緒" if claude_path else ("🟢 Anthropic API 就緒" if anthropic_key else "⚪ 未安裝 CLI 也未設 Key"),
        },
        "gemini": {
            "id": "gemini",
            "name": "Gemini" if not gemini_key and gemini_cli_ready else "Gemini API",
            "mode": "api" if gemini_key else ("cli" if gemini_cli_ready else "api"),
            "ready": gemini_ready,
            "binary": gemini_bin or "",
            "npx_bin": npx_bin or "",
            "oauth_ready": gemini_oauth,
            "model": gemini_model,
            "status_label": (
                f"🟢 API 就緒 ({gemini_model})"
                if gemini_key
                else ("🟢 OAuth 就緒" if gemini_cli_ready else "🟡 需登入/Key")
            ),
        },
        "codex": {
            "id": "codex",
            "name": "Codex",
            "mode": "cli" if codex_path else "api",
            "ready": bool(codex_path or openai_key),
            "binary": codex_path or "",
            "status_label": "🟢 本機 CLI 就緒" if codex_path else ("🟢 OpenAI API 就緒" if openai_key else "⚪ 未安裝 CLI 也未設 Key"),
        },
        "openrouter": {
            "id": "openrouter",
            "name": "OpenRouter / 9router",
            "mode": "api",
            "ready": bool(or_key),
            "base_url": or_url,
            "model": or_model,
            "status_label": f"🟢 閘道就緒 ({or_model})" if or_key else "⚪ 選配未設定",
        },
    }


def _normalize_engine_name(raw: str) -> str:
    low = (raw or "auto").strip().lower()
    if low in ("", "auto") or "auto" in low or "總長" in low:
        return "auto"
    if "openrouter" in low or "9router" in low:
        return "openrouter"
    if "claude" in low or "opus" in low or "sonnet" in low or "anthropic" in low:
        return "claude"
    if "codex" in low or "openai" in low or "gpt" in low:
        return "codex"
    if "gemini" in low or "neon" in low or "hydrogen" in low or "antigravity" in low:
        return "gemini"
    return "auto"


def resolve_engine(
    requested: str,
    agent_cfg: dict[str, Any],
    engines: dict[str, dict[str, Any]],
    allow_fallback: bool = True,
) -> tuple[str | None, str]:
    norm = _normalize_engine_name(requested)
    order = ("claude", "gemini", "codex", "openrouter")
    if norm == "auto":
        pref = _normalize_engine_name(str(agent_cfg.get("preferred_engine", "claude")))
        if pref != "auto" and engines.get(pref, {}).get("ready"):
            return pref, ""
        for cand in order:
            if engines.get(cand, {}).get("ready"):
                note = f"預設引擎 {pref} 未就緒，自動改由 {engines[cand]['name']} 執行" if pref != "auto" and pref != cand else ""
                return cand, note
        return None, "尚未偵測到可用的本機執行引擎（請點上方「🔑 連線與金鑰」登入或貼上 API Key）"

    if engines.get(norm, {}).get("ready"):
        return norm, ""

    if allow_fallback:
        for cand in order:
            if cand != norm and engines.get(cand, {}).get("ready"):
                return cand, f"{engines[norm]['name']} 尚未就緒（{engines[norm]['status_label']}），已自動降級由 {engines[cand]['name']} 接手執行"

    return None, f"{engines.get(norm, {}).get('name', norm)} 尚未就緒：{engines.get(norm, {}).get('status_label', '未設定')}"


def _read_brand_context(
    config: dict[str, Any],
    project_dir: Path,
    brand_cfg: dict[str, Any] | None = None,
    max_total_chars: int = 9000,
) -> str:
    paths = (brand_cfg or {}).get("profile_paths") or config.get("brand_profile_paths") or []
    chunks: list[str] = []
    if brand_cfg:
        mode_lbl = "自有品牌（自用軌道）" if brand_cfg.get("mode", "self") == "self" else "接案客戶（客戶軌道・嚴禁套用個人創作者口吻）"
        header = [
            f"### 目前鎖定品牌：{brand_cfg.get('name', '未命名')}（{mode_lbl}）",
            f"- **語氣鐵律**：{brand_cfg.get('voice_rule', '依品牌檔案語氣產出')}",
        ]
        if brand_cfg.get("pillars"):
            header.append(f"- **內容支柱**：{', '.join(brand_cfg['pillars'])}")
        chunks.append("\n".join(header))

    # SOP-01／02 write-back lands in brands/<id>.md even when the brand's own profile lives elsewhere
    own_file = f"./brands/{sop_engine.safe_brand_file_id(str(brand_cfg.get('id') or ''))}.md" if brand_cfg else ""
    paths = list(paths) + ([own_file] if own_file else [])
    seen_files: set[Path] = set()
    brain_parts: list[str] = []
    used = 0
    for raw_p in paths:
        p = Path(str(raw_p)).expanduser()
        if not p.is_absolute():
            p = (project_dir / p).resolve()
        if p in seen_files or not p.exists() or not p.is_file():
            continue
        seen_files.add(p)
        try:
            txt = p.read_text(encoding="utf-8", errors="replace").strip()
        except Exception:
            continue
        txt, brain = sop_engine.split_brand_brain(txt)
        if brain:  # injected separately so the per-file cut below never drops it
            brain_parts.append(brain)
        if not txt:
            continue
        remain = max_total_chars - used
        if remain <= 200:
            continue
        piece = txt[: min(3000, remain)]
        chunks.append(f"### 品牌參考：{p.name}\n{piece}")
        used += len(piece)
    if brain_parts:
        chunks.append("### 品牌大腦最新定案（SOP 寫回）\n" + "\n\n".join(brain_parts)[:6000])
    return "\n\n".join(chunks)


def _load_skill_content(skill_id: str, skills_index: list[dict[str, Any]], max_chars: int = 24000) -> tuple[str, str]:
    if not skill_id:
        return "", ""
    target = None
    low_id = skill_id.strip().lower()
    for sk in skills_index:
        if str(sk.get("id", "")).lower() == low_id or str(sk.get("name", "")).lower() == low_id:
            target = sk
            break
    if not target:
        return "", ""
    raw_path = target.get("path")
    if not raw_path:
        return str(target.get("id", "")), ""
    p = Path(str(raw_path))
    if not p.exists() or not p.is_file():
        return str(target.get("id", "")), ""
    try:
        return str(target.get("id", "")), p.read_text(encoding="utf-8", errors="replace")[:max_chars]
    except Exception:
        return str(target.get("id", "")), ""


def infer_skill_from_text(text: str, skills_index: list[dict[str, Any]]) -> str:
    m = re.match(r"^\s*使用\s+([^：:\n]+)[：:]", text)
    if m:
        candidate = m.group(1).strip()
        for sk in skills_index:
            if candidate == sk.get("name") or candidate.lower() == str(sk.get("id", "")).lower():
                return str(sk.get("id", ""))
    slash_m = re.search(r"(?:^|\s)/([a-z0-9][a-z0-9_-]{2,40})", text.lower())
    if slash_m:
        cand = slash_m.group(1)
        for sk in skills_index:
            if str(sk.get("id", "")).lower() == cand:
                return str(sk.get("id", ""))
    return ""


def build_execution_prompts(
    task_text: str,
    agent_cfg: dict[str, Any],
    config: dict[str, Any],
    project_dir: Path,
    skills_index: list[dict[str, Any]],
    skill_id: str = "",
    brand_cfg: dict[str, Any] | None = None,
    extra_skill_ids: list[str] | None = None,
    extra_context: str = "",
    is_sop: bool = False,
) -> tuple[str, str, str]:
    company = config.get("company_name", "Cosmos OS")
    owner = config.get("owner_name", "Founder")
    agent_name = agent_cfg.get("name", "Cosmo 總長")
    agent_dept = agent_cfg.get("dept", "總長辦公室")
    role_prompt = agent_cfg.get("role_prompt", "你是個人公司 AI 夥伴，務實、直接並重視可執行交付。")

    # SOP mounts are decided by resolve_sop_skills; guessing from pasted text could pull a personal voice into client work
    resolved_skill_id = skill_id or ("" if is_sop else infer_skill_from_text(task_text, skills_index))
    matched_skill_id, skill_md = _load_skill_content(resolved_skill_id, skills_index)
    brand_ctx = _read_brand_context(config, project_dir, brand_cfg=brand_cfg)

    sys_parts = [
        f"你是【{company}】的 {agent_name}（{agent_dept}），正在協助 {owner} 執行任務。",
        role_prompt,
        "輸出規範：\n- 一律使用繁體中文（台灣），英文技術／行銷術語保留英文並附簡短中文說明。\n- 直接產出「可審批、可直接使用」的完整結構化 Markdown 文件，結論與行動建議放在前面。\n- 若缺關鍵輸入資料，先給出基於現有資訊的最佳 v1 成品，並在文末列出「需要確認的 2-3 個問題」，不要空白停下。",
    ]
    if brand_ctx:
        sys_parts.append(f"## 品牌大腦背景（自動注入）\n{brand_ctx}")
    if skill_md:
        sys_parts.append(f"## 主 Skill 規範（{matched_skill_id}）\n請嚴格依照以下 Skill 的方法論與結構產出，並預設採一次交付完整診斷與建議的高效模式：\n\n{skill_md}")
    for xid in (extra_skill_ids or []):
        if xid and xid != matched_skill_id:
            mid, xmd = _load_skill_content(xid, skills_index, max_chars=8000)
            if xmd:
                sys_parts.append(f"## 協同 Skill 規範（{mid}）\n{xmd}")
    if extra_context.strip():
        sys_parts.append(f"## 補充素材與脈絡\n{extra_context.strip()[:(80000 if is_sop else 14000)]}")

    system_prompt = "\n\n---\n\n".join(sys_parts)
    user_prompt = f"請處理以下指派任務：\n\n{task_text.strip()}"
    return system_prompt, user_prompt, matched_skill_id


UNTRUSTED_BLOCKED_TOOLS = "Bash,Edit,Write,NotebookEdit,Read,Glob,Grep,WebFetch,Task,Agent,Skill"


def _run_claude_cli(
    binary: str,
    system_prompt: str,
    user_prompt: str,
    cwd: Path,
    timeout_s: int,
    run_id: str,
    untrusted_input: bool = False,
) -> dict[str, Any]:
    env = os.environ.copy()
    # Unset nested-session flags & API-key overrides so Claude Code CLI uses claude.ai OAuth login
    for k in (
        "CLAUDECODE",
        "CLAUDE_CODE_ENTRYPOINT",
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_BASE_URL",
    ):
        env.pop(k, None)
    # Ensure homebrew binaries are visible when launched from GUI / launchd
    if "/opt/homebrew/bin" not in env.get("PATH", ""):
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + env.get("PATH", "")

    cmd = [
        binary,
        "-p",
        user_prompt,
        "--output-format",
        "json",
        "--append-system-prompt",
        system_prompt,
    ]
    if untrusted_input:
        # Prompt carries fetched pages / uploaded files: an injected instruction must find no tool to act with
        cmd += ["--strict-mcp-config", "--disallowedTools", UNTRUSTED_BLOCKED_TOOLS]
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    with _LOCK:
        _ACTIVE_PROCS[run_id] = proc
    try:
        stdout, stderr = proc.communicate(timeout=timeout_s)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.communicate()
        raise RuntimeError(f"Claude Code 執行逾時（超過 {timeout_s} 秒）")
    finally:
        with _LOCK:
            _ACTIVE_PROCS.pop(run_id, None)

    if run_id in _CANCELLED_RUNS:
        raise InterruptedError("使用者已手動取消執行")

    if proc.returncode != 0:
        detail_parts: list[str] = []
        raw_out = (stdout or "").strip()
        if raw_out:
            try:
                err_json = json.loads(raw_out)
                if isinstance(err_json, dict) and err_json.get("result"):
                    detail_parts.append(str(err_json["result"]).strip())
                else:
                    detail_parts.append(raw_out)
            except Exception:
                detail_parts.append(raw_out)
        raw_err = (stderr or "").strip()
        if raw_err:
            detail_parts.append(raw_err)
        err_msg = ("｜".join(detail_parts) or f"exit code {proc.returncode}")[:500]
        raise RuntimeError(f"Claude Code 執行失敗：{err_msg}")

    raw_out = (stdout or "").strip()
    tokens_in = 0
    tokens_out = 0
    cost_usd = 0.0
    text_result = raw_out

    try:
        parsed = json.loads(raw_out)
        if isinstance(parsed, dict):
            text_result = str(parsed.get("result") or parsed.get("text") or raw_out)
            usage = parsed.get("usage") or {}
            tokens_in = int(usage.get("input_tokens", 0)) + int(usage.get("cache_read_input_tokens", 0)) + int(usage.get("cache_creation_input_tokens", 0))
            tokens_out = int(usage.get("output_tokens", 0))
            cost_usd = float(parsed.get("total_cost_usd", 0.0) or 0.0)
    except Exception:
        pass

    if tokens_in == 0 and tokens_out == 0:
        tokens_in = max(1, int((len(system_prompt) + len(user_prompt)) / 2.5))
        tokens_out = max(1, int(len(text_result) / 2.2))

    return {
        "text": text_result.strip(),
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        "cost_usd": cost_usd,
    }


def _run_codex_cli(
    binary: str,
    system_prompt: str,
    user_prompt: str,
    cwd: Path,
    timeout_s: int,
    run_id: str,
) -> dict[str, Any]:
    env = os.environ.copy()
    if "/opt/homebrew/bin" not in env.get("PATH", ""):
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + env.get("PATH", "")

    combined = f"{system_prompt}\n\n===\n\n{user_prompt}"
    with tempfile.NamedTemporaryFile(prefix="cosmos_codex_", suffix=".md", delete=False) as tf:
        out_path = Path(tf.name)

    cmd = [
        binary,
        "exec",
        "-C",
        str(cwd),
        "-s",
        "read-only",
        "-o",
        str(out_path),
        combined,
    ]
    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    with _LOCK:
        _ACTIVE_PROCS[run_id] = proc
    try:
        stdout, stderr = proc.communicate(timeout=timeout_s)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.communicate()
        out_path.unlink(missing_ok=True)
        raise RuntimeError(f"Codex 執行逾時（超過 {timeout_s} 秒）")
    finally:
        with _LOCK:
            _ACTIVE_PROCS.pop(run_id, None)

    if run_id in _CANCELLED_RUNS:
        out_path.unlink(missing_ok=True)
        raise InterruptedError("使用者已手動取消執行")

    text_result = ""
    if out_path.exists():
        text_result = out_path.read_text(encoding="utf-8", errors="replace").strip()
        out_path.unlink(missing_ok=True)
    if not text_result:
        text_result = (stdout or "").strip()

    if proc.returncode != 0 and not text_result:
        err_msg = (stderr or stdout or f"exit code {proc.returncode}").strip()[:500]
        raise RuntimeError(f"Codex 執行失敗：{err_msg}")

    return {
        "text": text_result,
        "tokens_in": max(1, int(len(combined) / 2.5)),
        "tokens_out": max(1, int(len(text_result) / 2.2)),
        "cost_usd": 0.0,
    }


def _run_gemini_cli(
    binary: str,
    npx_bin: str,
    system_prompt: str,
    user_prompt: str,
    workspace_root: Path,
    timeout_s: int,
    run_id: str,
) -> dict[str, Any]:
    combined = f"[系統角色與規範]\n{system_prompt}\n\n[本次指令]\n{user_prompt}"
    if binary:
        cmd = [binary, "-p", combined]
    elif npx_bin:
        cmd = [npx_bin, "-y", "@google/gemini-cli", "-p", combined]
    else:
        raise RuntimeError("找不到 gemini CLI 或 npx，請安裝 @google/gemini-cli 或設定 GEMINI_API_KEY")

    env = dict(os.environ)
    env["PATH"] = f"/opt/homebrew/bin:/usr/local/bin:{env.get('PATH', '')}"
    proc = subprocess.Popen(
        cmd,
        cwd=str(workspace_root),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
    )
    with _LOCK:
        _ACTIVE_PROCS[run_id] = proc
    try:
        stdout, stderr = proc.communicate(timeout=timeout_s)
    except subprocess.TimeoutExpired:
        proc.kill()
        raise TimeoutError(f"Gemini CLI 執行逾時（>{timeout_s}s）")
    finally:
        with _LOCK:
            _ACTIVE_PROCS.pop(run_id, None)

    if run_id in _CANCELLED_RUNS:
        raise InterruptedError("使用者已手動取消執行")

    text_result = (stdout or "").strip()
    if proc.returncode != 0 and not text_result:
        err_msg = (stderr or stdout or f"exit code {proc.returncode}").strip()[:500]
        raise RuntimeError(f"Gemini CLI 執行失敗：{err_msg}")
    return {
        "text": text_result or "（模型回傳空白內容）",
        "tokens_in": max(1, int(len(combined) / 2.5)),
        "tokens_out": max(1, int(len(text_result) / 2.2)),
        "cost_usd": 0.0,
    }


def _run_gemini_api(
    api_key: str,
    model: str,
    system_prompt: str,
    user_prompt: str,
    timeout_s: int,
    run_id: str,
) -> dict[str, Any]:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
            "User-Agent": "CosmosOS-LocalRunner/2.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"Gemini API HTTP {e.code}：{detail or e.reason}")
    except Exception as e:
        raise RuntimeError(f"Gemini API 連線失敗：{e}")

    if run_id in _CANCELLED_RUNS:
        raise InterruptedError("使用者已手動取消執行")

    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
    text_result = "\n".join(str(p.get("text", "")) for p in parts if isinstance(p, dict)).strip()
    meta = data.get("usageMetadata") or {}
    return {
        "text": text_result or "（模型回傳空白內容）",
        "tokens_in": int(meta.get("promptTokenCount", 0)) or max(1, int((len(system_prompt) + len(user_prompt)) / 2.5)),
        "tokens_out": int(meta.get("candidatesTokenCount", 0)) or max(1, int(len(text_result) / 2.2)),
        "cost_usd": 0.0,
    }


def _run_openai_compat_api(
    base_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    user_prompt: str,
    timeout_s: int,
    run_id: str,
) -> dict[str, Any]:
    url = base_url.rstrip("/") + "/chat/completions"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    headers = {"Content-Type": "application/json", "User-Agent": "CosmosOS-LocalRunner/2.1"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    req = urllib.request.Request(url, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"OpenAI/閘道 API HTTP {e.code}：{detail or e.reason}")
    except Exception as e:
        raise RuntimeError(f"OpenAI/閘道 API 連線失敗：{e}")

    if run_id in _CANCELLED_RUNS:
        raise InterruptedError("使用者已手動取消執行")

    choices = data.get("choices") or [{}]
    text_result = str((choices[0].get("message") or {}).get("content") or "").strip()
    usage = data.get("usage") or {}
    return {
        "text": text_result or "（模型回傳空白內容）",
        "tokens_in": int(usage.get("prompt_tokens", 0)) or max(1, int((len(system_prompt) + len(user_prompt)) / 2.5)),
        "tokens_out": int(usage.get("completion_tokens", 0)) or max(1, int(len(text_result) / 2.2)),
        "cost_usd": 0.0,
    }


def _run_anthropic_api(
    api_key: str,
    system_prompt: str,
    user_prompt: str,
    timeout_s: int,
    run_id: str,
) -> dict[str, Any]:
    payload = {
        "model": "claude-sonnet-4-20250514",
        "max_tokens": 4096,
        "system": system_prompt,
        "messages": [{"role": "user", "content": user_prompt}],
    }
    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", errors="replace")[:300]
        except Exception:
            pass
        raise RuntimeError(f"Anthropic API HTTP {e.code}：{detail or e.reason}")
    except Exception as e:
        raise RuntimeError(f"Anthropic API 連線失敗：{e}")

    if run_id in _CANCELLED_RUNS:
        raise InterruptedError("使用者已手動取消執行")

    blocks = data.get("content") or []
    text_result = "\n".join(str(b.get("text", "")) for b in blocks if isinstance(b, dict)).strip()
    usage = data.get("usage") or {}
    return {
        "text": text_result or "（模型回傳空白內容）",
        "tokens_in": int(usage.get("input_tokens", 0)) or max(1, int((len(system_prompt) + len(user_prompt)) / 2.5)),
        "tokens_out": int(usage.get("output_tokens", 0)) or max(1, int(len(text_result) / 2.2)),
        "cost_usd": 0.0,
    }


def clean_task_title(raw_text: str, max_len: int = 32) -> str:
    """Strip conversational filler phrases so marquee & todos never show raw chat sentences."""
    s = re.sub(r"\s+", " ", (raw_text or "").strip())
    # Remove explicit "使用 xxx：" prefix
    s = re.sub(r"^使用\s+[^：:\n]+[：:]\s*", "", s)
    # Iteratively strip polite/conversational Chinese prefixes (longest alternatives first)
    prefix_pat = re.compile(
        r"^(?:"
        r"可不可以幫我找|可不可以幫我做|可不可以幫我|能不能幫我找|能不能幫我做|能不能幫我|"
        r"可以幫我找一下|可以幫我整理一下|可以幫我查一下|可以幫我看一下|可以幫我找|可以幫我做|可以幫我整理|可以幫我|"
        r"請你幫我找|請你幫我做|請你幫我|請幫我找一下|請幫我整理一下|請幫我查一下|請幫我看一下|請幫我做一下|"
        r"請幫我找|請幫我查|請幫我看|請幫我做|請幫我整理|請幫我|"
        r"麻煩幫我看一下|麻煩幫我找一下|麻煩幫我整理一下|麻煩幫我找|麻煩幫我做|麻煩幫我|麻煩你|麻煩|"
        r"幫我看一下|幫我找一下|幫我整理一下|幫我查一下|幫我做一下|幫我查詢|幫我查|幫我找|幫我做|幫我整理|幫我|"
        r"我可以請你|我想請你|我想要你|不好意思|請問|請你|請|給我|我想|"
        r"嗨|哈囉|你好|早安|午安|晚安|找一下|查詢|查一下|看一下|整理一下|做一下"
        r")[，,、\s]*"
    )
    for _ in range(4):
        nxt = prefix_pat.sub("", s).strip()
        if nxt == s:
            break
        s = nxt
    # Strip trailing conversational particles / punctuation
    s = re.sub(r"[？?！!。．\s]+$", "", s)
    s = re.sub(r"(?:好嗎|可以嗎|嗎|喔|哦|吧|一下|謝謝|感謝)$", "", s).strip()
    s = re.sub(r"[？?！!。．\s]+$", "", s)
    if not s:
        s = (raw_text or "未命名任務").strip()
    return s[:max_len]


def _extract_json_object(text: str) -> dict[str, Any] | None:
    raw = (text or "").strip()
    if not raw:
        return None
    # Try direct parse
    try:
        obj = json.loads(raw)
        if isinstance(obj, dict):
            return obj
    except Exception:
        pass
    # Try fenced ```json ... ```
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, flags=re.S)
    if m:
        try:
            obj = json.loads(m.group(1))
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
    # Try outermost braces
    i = raw.find("{")
    j = raw.rfind("}")
    if i >= 0 and j > i:
        try:
            obj = json.loads(raw[i : j + 1])
            if isinstance(obj, dict):
                return obj
        except Exception:
            pass
    return None


def run_quick_chat(
    *,
    message: str,
    history: list[dict[str, Any]],
    agent_cfg: dict[str, Any],
    all_agents: list[dict[str, Any]],
    current_agent_state: dict[str, Any] | None,
    requested_engine: str,
    config: dict[str, Any],
    project_dir: Path,
    workspace_root: Path,
    brand_cfg: dict[str, Any] | None = None,
    skills_index: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """
    Lightweight conversational turn with an AI colleague BEFORE launching a formal task.
    Does NOT touch running_tasks or todos; returns colleague reply + optional clean Task Proposal.
    """
    engines = detect_engines(config, project_dir)
    runner_cfg = config.get("runner", {})
    allow_fallback = bool(runner_cfg.get("allow_fallback", True))
    chosen_engine, fallback_note = resolve_engine(requested_engine, agent_cfg, engines, allow_fallback=allow_fallback)
    if not chosen_engine:
        return {"ok": False, "error": fallback_note}

    company = config.get("company_name", "Cosmos OS")
    owner = config.get("owner_name", "Founder")
    agent_name = agent_cfg.get("name", "Cosmo 總長")
    agent_dept = agent_cfg.get("dept", "👑 總長辦公室")
    role_prompt = agent_cfg.get("role_prompt", "你是個人公司 AI 同事，務實、直接。")

    brand_ctx = _read_brand_context(config, project_dir, brand_cfg=brand_cfg, max_total_chars=2500)
    roster_str = "、".join(f"{a['id']}({a['name']}·{a.get('dept','')})" for a in all_agents)
    agent_skills = ", ".join((agent_cfg.get("skills") or [])[:12])
    cur_status_str = "目前待命中，沒有正在執行的任務。"
    if current_agent_state and current_agent_state.get("status") == "running":
        cur_status_str = f"目前正在執行中：{current_agent_state.get('task', {}).get('title', '')}"
    elif current_agent_state and current_agent_state.get("status") == "waiting":
        cur_status_str = f"剛完成任務等待確認：{current_agent_state.get('task', {}).get('title', '')}"

    system_prompt = (
        f"你是【{company}】的 {agent_name}（{agent_dept}），正在與 {owner} 進行「任務立項前的討論對談」。\n"
        f"{role_prompt}\n"
        f"你目前的實際工作狀態：{cur_status_str}\n"
        f"團隊全部成員代號：{roster_str}\n"
        f"你常使用的 Skills：{agent_skills or '通用'}\n"
        + (f"\n## 目前鎖定品牌脈絡\n{brand_ctx}\n" if brand_ctx else "")
        + """
## 本次對談核心規則（極重要）
1. 現在是「討論階段」，你**還沒開始執行長任務**，先用繁體中文（台灣）自然回覆使用者（簡潔務實、**務必善用 `\\n` 分行分段**，列點或「第一／第二／第三」請各佔一行，不要擠成一整塊文字）：
   - 如果使用者只是閒聊、打招呼或問進度（例如「你現在在執行中嗎？」），如實回答並將 `has_task_proposal` 設為 `false`。
   - 如果使用者提出了一個可以執行的工作需求（例如「請幫我找香氛類型產品的競品分析」），先簡短確認方向或提出 1~2 個能讓結果更準的釐清點，**同時**產出一個乾淨正式的任務提案（`has_task_proposal: true`）。
2. `suggested_title` 必須是**精煉、正式的名詞短語任務名稱**（6~22 字），**絕對不要照抄使用者的口語對話**！
   - 反例（禁止）：「請幫我找香氛類型產品的競品分析」
   - 正例（標準）：「香氛類型品項競品分析」
3. `suggested_brief` 要整合目前為止的對話共識，寫成一段具體可執行的任務規格（之後使用者按「確認立項開跑」就會直接照這段執行）。
4. **必須嚴格只回傳單一 JSON 物件**（不要加多餘前言或說明）：
{
  "reply": "給使用者的簡短討論回覆（繁體中文）",
  "has_task_proposal": true 或 false,
  "suggested_title": "精簡名詞短語任務名稱（若 has_task_proposal 為 false 則空字串）",
  "suggested_brief": "整合討論後的完整執行規格（若 has_task_proposal 為 false 則空字串）",
  "suggested_agent_id": "最合適執行的成員 id（預設為你自己的 id）",
  "suggested_skill_id": "建議套用的 skill id，無則空字串"
}
"""
    )

    conv_lines: list[str] = []
    for turn in history[-12:]:
        role_lbl = owner if turn.get("role") == "user" else ("系統通知" if turn.get("role") == "system" else agent_name)
        stamp = " ".join(x for x in (str(turn.get("date") or "").strip(), str(turn.get("at") or "").strip()) if x)
        prefix = f"[{stamp}] " if stamp else ""
        conv_lines.append(f"{prefix}{role_lbl}：{turn.get('text', '')}")
    now_stamp = _now_tw().strftime("%Y-%m-%d %H:%M")
    conv_lines.append(f"[{now_stamp}] {owner}：{message.strip()}")
    user_prompt = "以下是你與使用者的對話紀錄（含日期與時間），請接續上下文並以 JSON 回覆最新這一句：\n\n" + "\n".join(conv_lines)

    chat_run_id = f"chat_{int(_now_tw().timestamp() * 1000)}"
    timeout_s = min(90, max(30, int(runner_cfg.get("timeout_seconds", 90))))
    try:
        if chosen_engine == "claude":
            if engines["claude"].get("binary"):
                res = _run_claude_cli(engines["claude"]["binary"], system_prompt, user_prompt, workspace_root, timeout_s, chat_run_id)
            else:
                res = _run_anthropic_api(get_secret_key(project_dir, "ANTHROPIC_API_KEY"), system_prompt, user_prompt, timeout_s, chat_run_id)
        elif chosen_engine == "codex":
            if engines["codex"].get("binary"):
                res = _run_codex_cli(engines["codex"]["binary"], system_prompt, user_prompt, workspace_root, timeout_s, chat_run_id)
            else:
                res = _run_openai_compat_api("https://api.openai.com/v1", get_secret_key(project_dir, "OPENAI_API_KEY"), "gpt-4.1", system_prompt, user_prompt, timeout_s, chat_run_id)
        elif chosen_engine == "openrouter":
            res = _run_openai_compat_api(engines["openrouter"]["base_url"], get_secret_key(project_dir, "OPENROUTER_API_KEY"), engines["openrouter"]["model"], system_prompt, user_prompt, timeout_s, chat_run_id)
        else:
            gem_key = get_gemini_api_key(project_dir)
            if gem_key:
                res = _run_gemini_api(gem_key, engines["gemini"]["model"], system_prompt, user_prompt, timeout_s, chat_run_id)
            else:
                res = _run_gemini_cli(engines["gemini"].get("binary", ""), engines["gemini"].get("npx_bin", ""), system_prompt, user_prompt, workspace_root, timeout_s, chat_run_id)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    raw_text = res.get("text", "").strip()
    parsed = _extract_json_object(raw_text)
    if parsed:
        reply = str(parsed.get("reply") or raw_text).strip()
        has_prop = bool(parsed.get("has_task_proposal", False))
        sug_title = clean_task_title(str(parsed.get("suggested_title") or ""), max_len=36) if has_prop else ""
        if has_prop and not sug_title:
            sug_title = clean_task_title(message, max_len=32)
        sug_brief = str(parsed.get("suggested_brief") or message).strip() if has_prop else ""
        sug_agent = str(parsed.get("suggested_agent_id") or agent_cfg.get("id", "cosmo")).strip().lower()
        sug_skill = str(parsed.get("suggested_skill_id") or "").strip()
    else:
        reply = raw_text or "我收到了，可以再跟我多說一點細節，我們確認好方向再正式立項執行！"
        has_prop = False
        sug_title, sug_brief, sug_agent, sug_skill = "", "", agent_cfg.get("id", "cosmo"), ""

    if has_prop and not sug_skill and skills_index:
        sug_skill = infer_skill_from_text(message, skills_index)

    proposal = None
    if has_prop:
        proposal = {
            "title": sug_title,
            "brief": sug_brief,
            "agent_id": sug_agent or agent_cfg.get("id", "cosmo"),
            "skill_id": sug_skill,
            "updated_at": _now_iso(),
        }

    return {
        "ok": True,
        "reply": reply,
        "proposal": proposal,
        "engine_actual": chosen_engine,
        "engine_label": engines[chosen_engine]["name"],
        "fallback_note": fallback_note,
        "tokens_total": int(res.get("tokens_in", 0)) + int(res.get("tokens_out", 0)),
    }


def list_runs(runs_dir: Path, limit: int = 30) -> list[dict[str, Any]]:
    if not runs_dir.exists():
        return []
    files = sorted(runs_dir.glob("run_*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    out: list[dict[str, Any]] = []
    for fp in files[:limit]:
        try:
            out.append(json.loads(fp.read_text(encoding="utf-8")))
        except Exception:
            continue
    return out


def save_run_record(runs_dir: Path, record: dict[str, Any]) -> None:
    runs_dir.mkdir(parents=True, exist_ok=True)
    fp = runs_dir / f"{record['id']}.json"
    fp.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def cancel_run(run_id: str, runs_dir: Path) -> tuple[bool, str]:
    with _LOCK:
        _CANCELLED_RUNS.add(run_id)
        proc = _ACTIVE_PROCS.get(run_id)
    if proc is not None:
        try:
            proc.terminate()
        except Exception:
            pass
    fp = runs_dir / f"{run_id}.json"
    if fp.exists():
        try:
            rec = json.loads(fp.read_text(encoding="utf-8"))
            if rec.get("status") == "running":
                rec["status"] = "cancelled"
                rec["finished_at"] = _now_iso()
                rec["error"] = "使用者手動取消執行"
                save_run_record(runs_dir, rec)
                return True, "已送出取消訊號"
        except Exception:
            pass
    return False, "找不到正在執行的任務"


def start_local_run(
    *,
    task_text: str,
    agent_cfg: dict[str, Any],
    requested_engine: str,
    skill_id: str,
    config: dict[str, Any],
    project_dir: Path,
    workspace_root: Path,
    runs_dir: Path,
    skills_index: list[dict[str, Any]],
    on_complete: Callable[[dict[str, Any]], None],
    brand_cfg: dict[str, Any] | None = None,
    extra_skill_ids: list[str] | None = None,
    extra_context: str = "",
    sop_meta: dict[str, Any] | None = None,
    untrusted_input: bool = False,
) -> tuple[bool, dict[str, Any] | str]:
    engines = detect_engines(config, project_dir)
    runner_cfg = config.get("runner", {})
    allow_fallback = bool(runner_cfg.get("allow_fallback", True))
    timeout_s = max(30, int(runner_cfg.get("timeout_seconds", 300)))

    chosen_engine, fallback_note = resolve_engine(requested_engine, agent_cfg, engines, allow_fallback=allow_fallback)
    if not chosen_engine:
        return False, fallback_note

    system_prompt, user_prompt, matched_skill_id = build_execution_prompts(
        task_text=task_text,
        agent_cfg=agent_cfg,
        config=config,
        project_dir=project_dir,
        skills_index=skills_index,
        skill_id=skill_id,
        brand_cfg=brand_cfg,
        extra_skill_ids=extra_skill_ids,
        extra_context=extra_context,
        is_sop=bool((sop_meta or {}).get("sop_id")),
    )

    brand_id = str((brand_cfg or {}).get("id") or "default")
    brand_name = str((brand_cfg or {}).get("name") or config.get("company_name", "Cosmos OS"))
    sop_id = str((sop_meta or {}).get("sop_id") or "")
    title_hint = str((sop_meta or {}).get("title_hint") or task_text[:48])

    run_id = f"run_{int(_now_tw().timestamp() * 1000)}"
    record: dict[str, Any] = {
        "id": run_id,
        "agent_id": agent_cfg.get("id", "cosmo"),
        "agent_name": agent_cfg.get("name", "Cosmo 總長"),
        "agent_dept": agent_cfg.get("dept", "👑 總長辦公室"),
        "brand_id": brand_id,
        "brand_name": brand_name,
        "sop_id": sop_id,
        "sop_meta": sop_meta or {},
        "engine_requested": requested_engine,
        "engine_actual": chosen_engine,
        "engine_label": engines[chosen_engine]["name"],
        "fallback_note": fallback_note,
        "skill_id": matched_skill_id,
        "task_text": title_hint,
        "status": "running",
        "started_at": _now_iso(),
        "finished_at": "",
        "duration_ms": 0,
        "tokens_in": 0,
        "tokens_out": 0,
        "tokens_total": 0,
        "cost_usd": 0.0,
        "output_file": "",
        "preview": "",
        "error": "",
    }
    save_run_record(runs_dir, record)

    raw_out_dir = str(runner_cfg.get("output_dir", "")).strip()
    if raw_out_dir:
        base_out_dir = Path(raw_out_dir).expanduser()
        if not base_out_dir.is_absolute():
            base_out_dir = (project_dir / base_out_dir).resolve()
    else:
        base_out_dir = runs_dir
    brand_folder = sop_engine.safe_brand_file_id(brand_id)
    out_dir = base_out_dir / brand_folder
    out_dir.mkdir(parents=True, exist_ok=True)

    def _worker() -> None:
        t0 = time.monotonic()
        try:
            if chosen_engine == "claude":
                if engines["claude"].get("binary"):
                    res = _run_claude_cli(
                        engines["claude"]["binary"],
                        system_prompt,
                        user_prompt,
                        workspace_root,
                        timeout_s,
                        run_id,
                        untrusted_input=untrusted_input,
                    )
                else:
                    res = _run_anthropic_api(
                        get_secret_key(project_dir, "ANTHROPIC_API_KEY"),
                        system_prompt,
                        user_prompt,
                        timeout_s,
                        run_id,
                    )
            elif chosen_engine == "codex":
                if engines["codex"].get("binary"):
                    res = _run_codex_cli(
                        engines["codex"]["binary"],
                        system_prompt,
                        user_prompt,
                        workspace_root,
                        timeout_s,
                        run_id,
                    )
                else:
                    res = _run_openai_compat_api(
                        "https://api.openai.com/v1",
                        get_secret_key(project_dir, "OPENAI_API_KEY"),
                        "gpt-4.1",
                        system_prompt,
                        user_prompt,
                        timeout_s,
                        run_id,
                    )
            elif chosen_engine == "openrouter":
                res = _run_openai_compat_api(
                    engines["openrouter"]["base_url"],
                    get_secret_key(project_dir, "OPENROUTER_API_KEY"),
                    engines["openrouter"]["model"],
                    system_prompt,
                    user_prompt,
                    timeout_s,
                    run_id,
                )
            else:
                gem_key = get_gemini_api_key(project_dir)
                if gem_key:
                    res = _run_gemini_api(
                        gem_key,
                        engines["gemini"]["model"],
                        system_prompt,
                        user_prompt,
                        timeout_s,
                        run_id,
                    )
                else:
                    res = _run_gemini_cli(
                        engines["gemini"].get("binary", ""),
                        engines["gemini"].get("npx_bin", ""),
                        system_prompt,
                        user_prompt,
                        workspace_root,
                        timeout_s,
                        run_id,
                    )

            elapsed_ms = int((time.monotonic() - t0) * 1000)
            slug = _slugify(title_hint)
            date_tag = _now_tw().strftime("%Y-%m-%d_%H%M")
            prefix = f"{sop_id}_" if sop_id else ""
            md_filename = f"{date_tag}_{prefix}{record['agent_id']}_{slug}_{run_id[-4:]}.md"
            md_path = out_dir / md_filename

            plats_str = ", ".join((sop_meta or {}).get("platforms") or [])
            pillar_str = str((sop_meta or {}).get("pillar") or "")
            frontmatter = [
                "---",
                f"title: {title_hint}",
                f"run_id: {run_id}",
                f"brand_id: {brand_id}",
                f"brand_name: {brand_name}",
                f"sop_id: {sop_id or 'dispatch'}",
                f"pillar: {pillar_str}",
                f"platforms: {plats_str}",
                f"agent: {record['agent_name']} ({record['agent_dept']})",
                f"engine: {record['engine_label']}",
                f"skill: {matched_skill_id or 'general'}",
                f"created_at: {_now_iso()}",
                f"tokens_total: {res['tokens_in'] + res['tokens_out']}",
                "---",
                "",
                f"# {title_hint}",
                "",
                f"> 品牌：`{brand_name}` ｜ 執行：`{record['agent_name']} · {record['engine_label']}` ｜ 耗時：`{round(elapsed_ms / 1000, 1)}s` ｜ Token：`{res['tokens_in'] + res['tokens_out']:,}`"
                + (f" ｜ Skill：`{matched_skill_id}`" if matched_skill_id else ""),
                "",
                res["text"],
                "",
            ]
            md_path.write_text("\n".join(frontmatter), encoding="utf-8")

            record["status"] = "done"
            record["finished_at"] = _now_iso()
            record["duration_ms"] = elapsed_ms
            record["tokens_in"] = res["tokens_in"]
            record["tokens_out"] = res["tokens_out"]
            record["tokens_total"] = res["tokens_in"] + res["tokens_out"]
            record["cost_usd"] = res.get("cost_usd", 0.0)
            record["output_file"] = str(md_path)
            record["preview"] = res["text"][:220].replace("\n", " ")
        except InterruptedError as ie:
            record["status"] = "cancelled"
            record["finished_at"] = _now_iso()
            record["duration_ms"] = int((time.monotonic() - t0) * 1000)
            record["error"] = str(ie)
        except Exception as exc:
            record["status"] = "failed"
            record["finished_at"] = _now_iso()
            record["duration_ms"] = int((time.monotonic() - t0) * 1000)
            record["error"] = str(exc)
        finally:
            with _LOCK:
                _CANCELLED_RUNS.discard(run_id)
            try:
                on_complete(record)
            except Exception:
                pass
            save_run_record(runs_dir, record)

    th = threading.Thread(target=_worker, name=f"cosmos-{run_id}", daemon=True)
    th.start()
    return True, record
