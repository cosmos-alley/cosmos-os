# Cosmos OS — 一人公司 AI 團隊本機主控台

把散落在各工具的 AI Agents（**Claude Code / Codex / Gemini CLI**）、Skills、品牌大腦與日常審批，收斂成一個**零外部依賴、本機優先、非工程師也能輕鬆掌控**的個人公司作業系統。

> 支援 **macOS / Windows / Linux**，無需 `npm install`、無需 `pip install`、無需 Docker 或資料庫。  
> 📖 **新手完整圖文操作手冊請見：[安裝與使用說明書（USER_GUIDE.md）](./USER_GUIDE.md)**

---

## 核心特色

- **6 部門・9 位宇宙同事（Cosmic Crew）**：
  - 👑 **總長辦公室**：Cosmo（全局統籌與派工）
  - 🧭 **策略情報部**：Polaris（情報轉策略）／ Orion（競品與輿情情報）
  - 🎨 **行銷內容部**：Lyra（多平台文案寫手）／ Vega（數據復盤與品管）
  - 🎬 **媒體製片部**：Aura（主視覺與簡報 Deck）／ Nova（短影音與媒體製片）
  - 🤝 **業務合作部**：Juno（客戶會議、KOL、提案報價與廣告）
  - 💻 **資訊工程部**：Atlas（開發、資安審查與轉換健檢）
- **換成你自己的團隊**：同事的名字可以改，頭像與 3D 場景可以用內建圖或上傳自己的圖。
- **先討論、再立項真執行**：跟任何一位同事獨立跨日對話（附歷史話題歸檔／還原），對焦好範圍與乾淨任務名稱後再一鍵啟動本機 AI 真實執行。
- **BYOS 自動收編 ＋ 內建 6 支 MIT 入門 Skills**：下載即附 6 支跨部門實戰 Skill；如果你本機原本就有放在 `~/.agents/skills`、`~/.claude/skills` 或 `~/.codex/skills` 的 Skills，啟動就會自動掃描並智慧分配部門（絕不改動你的原始檔案）。
- **建立你自己的 SOP**：填名稱、要輸入的資料、步驟與成品規格，存檔後就能重複執行。第一次打開可選起點（行銷接案／內容創作者／從空白開始），用不到的範本可以隱藏。
- **內建 12 條行銷 SOP 範本（SOP-01 ～ SOP-12）**：定位健檢、競品輿情、檔期活動、內容飛輪、銷售頁健檢、數據復盤、簡報 Deck、廣告腳本、會議轉執行、報價 SOW、影音企劃、SEO 與電子報。支援檔案上傳與網址實抓，沒裝任何外部 Skill 也能完整執行。
- **多品牌／客戶軌道隔離**：頂部一鍵切換「自有品牌」與「接案客戶」，自動隔離品牌語氣與產出資料夾。
- **高效率現代操作體驗**：`00 HUB` 早安晨報（待拍板＋最新產出＋快速交辦）、全域 **`Cmd + K` / `Ctrl + K`** 命令面板、互動式**節點拖拉畫布**、輸出文件總表與完工主動通知。

---

## 3 分鐘快速安裝（主推路線 B：本機訂閱制 CLI）

**為什麼推薦路線 B？**  
如果你已經有訂閱 **Claude Pro/Max**、**ChatGPT Plus/Pro** 或 **Google 帳號**，直接接本機 CLI 就能吃原本訂閱額度，**不用另外儲值 API 費用**！

### 步驟 1：確認基礎環境（2 個工具）

1. **Python 3.9 以上**（macOS 通常已內建；Windows 請至 [python.org](https://www.python.org/) 安裝並勾選 `Add Python to PATH`）
2. **Node.js 18 以上**（至 [nodejs.org](https://nodejs.org/) 安裝 LTS 版，用來安裝下方任一支 AI CLI）

### 步驟 2：安裝並登入至少 1 支 AI CLI（3 選 1 即可，也可全裝自動備援）

| AI 引擎 | 安裝與登入指令（複製貼到終端機） | 適用帳號 |
|---|---|---|
| **Claude Code CLI**（推薦） | `npm install -g @anthropic-ai/claude-code && claude login` | Claude Pro / Max 訂閱 |
| **Codex CLI** | `npm install -g @openai/codex && codex login` | ChatGPT Plus / Pro 訂閱 |
| **Gemini CLI** | `npm install -g @google/gemini-cli && gemini` | Google 帳號 OAuth（含免費額度） |

> **💡 不想裝 Node.js / CLI？（路線 A 免裝備援）**  
> 跳過步驟 2，直接執行步驟 3 打開網頁後，點右上角 **`⚙️ 工具箱 → 🔑 連線與金鑰中心`** 貼上 Gemini / Anthropic / OpenAI / OpenRouter API Key 一樣可直接派工！

### 步驟 3：下載並一鍵啟動（macOS / Windows / Linux 通用）

```bash
git clone https://github.com/cosmos-alley/cosmos-os.git
cd cosmos-os

# （選用）先做一次環境體檢，確認 Python / Node / CLI 就緒狀態
python3 start.py --doctor

# 一鍵啟動主控台（自動建立設定檔並打開瀏覽器）
python3 start.py
```

> macOS / Linux 使用者也支援直接跑 `./start.sh`；Windows 若指令為 `python`，改跑 `python start.py` 即可。

### 步驟 4：免手改 JSON！在網頁 3 步完成開箱
首次打開 `http://127.0.0.1:8765` 時，首頁會自動跳出 **「🚀 首次開箱設定精靈」**：
1. 直接在網頁填入你的 **公司／品牌名、稱呼與一句話定位**（自動寫入 `cosmos.config.json` 與 `brand-profile.md`）
2. 確認至少 1 個本機 CLI 亮 🟢 綠燈（或點一鍵登入）
3. 點 **「✨ 讓 Cosmo 幫我做第一次品牌定位初檢」** 立刻體驗真執行派工！

---

## 內建 6 支 MIT 開源入門 Skills（開箱即用）

| Skill ID | 對應同事 | 用途 |
|---|---|---|
| `brand-intel-triage` | Polaris 策略 | 情報／文章轉品牌策略三色篩選（立刻可用／觀察／略過） |
| `competitor-quick-teardown` | Orion 情報 | 競品定位、受眾、信任機制與差異化缺口快拆 |
| `social-hook-writer` | Lyra 寫手 | 5 組爆款開場 Hook ＋ Threads／IG／電子報一魚多吃 |
| `content-metrics-retro` | Vega 數據 | 中位數 vs 平均數健康度復盤與下週飛輪指令 |
| `visual-brief-director` | Aura / Nova | 2 秒看懂海報主視覺 Brief、生圖指令與短影音分鏡 |
| `meeting-to-action-sow` | Juno / Atlas | 客戶會議紀要轉執行分工表與防改稿報價 SOW |

---

## 與朋友／團隊「各跑一份、共用大腦」

- **進 Git 共用的**：`dashboard/` 主程式、`skills/` 共用技能、`MARKETING_SOP.md`
- **本機私有的（已由 `.gitignore` 隔離，絕不誤傳）**：`cosmos.config.json`、`brand-profile.md`、`.env`、`dashboard/data/` 所有狀態、財務與對話紀錄
- 公開或推送前可隨時執行 `./pre-publish-check.sh` 進行隱私與金鑰殘留掃描；想多擋自己的姓名或客戶名，就寫進 `scripts/private-terms.txt`（一行一個，不會進 Git）。

---

## 本機資安設計（v3.7+）

- **僅限本機存取**：固定綁定 `127.0.0.1:8765`，全請求驗證 `Host` Header 防止 DNS Rebinding。
- **跨站與靜態檔隔離**：`POST` 全面啟用 `Origin` ＋ `Sec-Fetch-Site` 防護；靜態服務採嚴格白名單，直接封鎖 `/data/*`、`/connectors/*` 與 `.py`/`.json`。
- **檔案寫入邊界與權限硬化**：API 敏感檔黑名單排除 `.env`／金鑰／設定檔，寫入僅限 AI 產出與可寫工作目錄；所有 `.env`、設定與狀態 JSON 強制設為 `chmod 600`（僅本人可讀寫）。
- **前端與外部抓取防護**：內建 `escJs` 防單引號 DOM XSS；日曆 `.ics` 強制 `https://`、封鎖內網 IP（防 SSRF）與 5 MB 讀取上限。

---

## License

[MIT License](./LICENSE)
