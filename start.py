#!/usr/bin/env python3
"""
Cosmos OS 跨平台一鍵啟動與環境體檢腳本（start.py · macOS / Windows / Linux 通用）
用法：
  python3 start.py            # 自動建立首次設定檔、啟動本機主控台並開啟瀏覽器
  python3 start.py --doctor   # 執行路線 B（本機 CLI）與環境體檢，列出安裝／登入指令
  python3 start.py --no-open  # 僅啟動伺服器，不自動開瀏覽器
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent
DASHBOARD_DIR = PROJECT_DIR / "dashboard"


def ensure_first_run_files() -> list[str]:
    notes: list[str] = []
    cfg = PROJECT_DIR / "cosmos.config.json"
    cfg_ex = PROJECT_DIR / "cosmos.config.example.json"
    if not cfg.exists() and cfg_ex.exists():
        shutil.copy2(cfg_ex, cfg)
        try:
            os.chmod(cfg, 0o600)
        except Exception:
            pass
        notes.append("✨ 已首次建立 cosmos.config.json（可在網頁首頁引導卡直接設定，不需手改 JSON）")

    bp = PROJECT_DIR / "brand-profile.md"
    bp_ex = PROJECT_DIR / "brand-profile.example.md"
    if not bp.exists() and bp_ex.exists():
        shutil.copy2(bp_ex, bp)
        notes.append("✨ 已首次建立 brand-profile.md（品牌大腦範本，AI 同事開工時會自動讀取）")
    return notes


def _check_cmd_version(bin_name: str, args: list[str]) -> tuple[bool, str]:
    path = shutil.which(bin_name)
    if not path:
        return False, "未安裝"
    try:
        r = subprocess.run([path, *args], capture_output=True, text=True, timeout=4)
        out = (r.stdout or r.stderr or "").strip().splitlines()
        return True, (out[0][:60] if out else path)
    except Exception:
        return True, path


def _is_port_free(host: str, port: int) -> bool:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.settimeout(0.5)
            return s.connect_ex((host, port)) != 0
    except OSError:
        return True


def run_doctor(port: int) -> int:
    sys.path.insert(0, str(DASHBOARD_DIR))
    import runner  # type: ignore
    import server  # type: ignore

    print(f"🩺 Cosmos OS 環境體檢（{platform.system()} {platform.release()}）")
    print("=" * 56)

    py_ok = sys.version_info >= (3, 9)
    print(f"{'✅' if py_ok else '❌'} Python 版本：{sys.version.split()[0]}（需求 >= 3.9）")

    node_ok, node_ver = _check_cmd_version("node", ["-v"])
    print(f"{'✅' if node_ok else '⚠️ '} Node.js：{node_ver}（路線 B 安裝 AI CLI 需要 >= 18）")

    cfg = server.load_config()
    engines = runner.detect_engines(cfg, PROJECT_DIR)
    ready_list = [e["name"] for e in engines.values() if e.get("ready")]

    print("\n🤖 路線 B（本機訂閱制 CLI）與 API 引擎狀態：")
    install_hints = {
        "claude": "npm install -g @anthropic-ai/claude-code && claude login",
        "codex": "npm install -g @openai/codex && codex login",
        "gemini": "npm install -g @google/gemini-cli && gemini",
    }
    for eid in ("claude", "codex", "gemini", "openrouter"):
        info = engines.get(eid) or {}
        mark = "🟢" if info.get("ready") else "⚪"
        print(f"  {mark} {info.get('name', eid)}: {info.get('status_label', '未就緒')}")
        if not info.get("ready") and eid in install_hints:
            print(f"      ↳ 安裝登入：{install_hints[eid]}")

    port_free = _is_port_free("127.0.0.1", port)
    print(f"\n🔌 本機 Port 127.0.0.1:{port}：{'🟢 可用' if port_free else '⚠️  已被佔用（可能已有 Cosmos OS 正在執行）'}")
    print(f"📄 個人設定檔：{'✅ cosmos.config.json' if (PROJECT_DIR / 'cosmos.config.json').exists() else 'ℹ️  啟動時將自動建立'}")
    print(f"🧠 品牌大腦檔：{'✅ brand-profile.md' if (PROJECT_DIR / 'brand-profile.md').exists() else 'ℹ️  啟動時將自動建立'}")

    print("\n" + "=" * 56)
    if not py_ok:
        print("🚫 請先升級至 Python 3.9 以上再啟動。")
        return 1
    if not ready_list:
        print("⚠️  目前尚未偵測到任何可用 AI 引擎。")
        print("👉 路線 B（推薦・吃原本月費訂閱）：裝上面任一支 CLI 並登入一次。")
        print("👉 路線 A（免裝 Node.js）：啟動網頁後點右上角「⚙️ 工具箱 → 🔑 連線與金鑰中心」貼上 API Key。")
        return 0
    print(f"🎉 一切就緒！已備妥 {len(ready_list)} 個引擎（{', '.join(ready_list)}）。")
    print("👉 執行 `python3 start.py` 即可開啟主控台！")
    return 0


def main() -> int:
    if sys.version_info < (3, 9):
        print("❌ Cosmos OS 需要 Python 3.9 以上，請先更新 Python。")
        return 1

    parser = argparse.ArgumentParser(description="Cosmos OS 跨平台啟動器")
    parser.add_argument("--doctor", action="store_true", help="檢查本機 Python、Node.js 與 AI CLI 引擎狀態")
    parser.add_argument("--no-open", action="store_true", help="僅啟動本機伺服器，不自動開啟瀏覽器")
    parser.add_argument("--port", type=int, default=int(os.environ.get("COSMOS_DASHBOARD_PORT", "8765")), help="指定本機連接埠（預設 8765）")
    args = parser.parse_args()

    os.environ["COSMOS_DASHBOARD_PORT"] = str(args.port)

    if args.doctor:
        return run_doctor(args.port)

    for note in ensure_first_run_files():
        print(note)

    url = f"http://127.0.0.1:{args.port}"
    print(f"🚀 啟動 Cosmos OS 主控台（{url}）...")

    if not args.no_open:
        def _open_later() -> None:
            time.sleep(1.1)
            try:
                webbrowser.open(url)
            except Exception:
                pass
        threading.Thread(target=_open_later, daemon=True).start()

    sys.path.insert(0, str(DASHBOARD_DIR))
    import server  # type: ignore

    server.PORT = args.port
    server.main()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
