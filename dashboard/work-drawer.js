/*
 * Cosmos OS 同事工作頁抽屜模組（work-drawer.js）
 * - 從 ui-polish.js 獨立拆分，專責 01 OFFICE 的單一同事深度工作區（#officeFocusShell / #officeCrewRail / #officeWorkDrawer）
 * - 內建 3 頁內分頁：⚡ 工作概況（含失敗任務白話診斷與重試／清除）｜📄 閱覽／編輯文件（Markdown 排版預覽＋Cmd+S 存檔）｜📋 待確認（單題點擊帶入下方回覆）
 * - 依賴 cosmos-core.js（CosmosCore / CosmosBus / CosmosPoller）
 */
(function () {
  const esc = (s) => window.CosmosCore ? window.CosmosCore.esc(s) : String(s || "");
  const escJs = (s) => window.CosmosCore && window.CosmosCore.escJs ? window.CosmosCore.escJs(s) : esc(s);
  const renderMd = (s) => window.CosmosCore ? window.CosmosCore.renderMarkdown(s) : esc(s);
  const DEPT_META = (window.CosmosCore && window.CosmosCore.DEPT_META) || [];

  let activeDrawerAgentId = null;
  let drawerTab = "overview"; // "overview" | "doc" | "pending"
  let drawerPendingScope = "auto"; // "auto" | "agent" | "all"
  let drawerHighlightApprovalId = null;
  let drawerFromTodoText = "";
  let drawerFiles = [];
  let cachedAgentRuns = [];
  let origOpenMemberProgressFn = null;
  let drawerDoc = {
    loading: false,
    approvalId: null,
    name: "",
    path: "",
    content: "",
    size: 0,
    dirty: false,
    saveStatus: "✏️ 可直接編輯（Cmd+S 儲存）",
    saveColor: "#52525b",
    viewMode: "edit" // "edit" | "preview"
  };

  function injectStyles() {
    if (document.getElementById("cosmosWorkDrawerStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosWorkDrawerStyle";
    style.textContent = `
      .spatial-stage.drawer-open #dioramaBox,
      .spatial-stage.drawer-open .office-toolbar,
      .spatial-stage.drawer-open .office-focus-bar,
      .spatial-stage.drawer-open #officeBoardOverlay,
      .spatial-stage.drawer-open #approvalWhiteboard {
        opacity: 0 !important;
        pointer-events: none !important;
        transform: scale(0.96);
      }
      #dioramaBox, #officeBoardOverlay {
        transition: opacity 0.24s ease, transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);
      }

      .office-focus-shell {
        position: absolute;
        inset: 0;
        z-index: 32;
        background: var(--canvas-bg, #f5f4f0);
        display: flex;
        align-items: stretch;
        gap: 14px;
        padding: 12px 16px;
        overflow: hidden;
        opacity: 0;
        pointer-events: none;
        transform: translateX(22px);
        transition: opacity 0.24s ease, transform 0.32s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .office-focus-shell.open {
        opacity: 1;
        pointer-events: auto;
        transform: translateX(0);
      }

      /* Far-left slim vertical rail with all 9 colleagues (fixed item height + smooth scroll) */
      .office-crew-rail {
        width: 90px;
        height: 100%;
        max-height: 100%;
        align-self: stretch;
        flex-shrink: 0;
        background: #fff;
        border: 1.5px solid #e4e2da;
        border-radius: 18px;
        padding: 8px 6px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        overflow-y: auto;
        scrollbar-width: thin;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.04);
      }
      .office-crew-rail::-webkit-scrollbar { width: 4px; }
      .office-crew-rail::-webkit-scrollbar-thumb { background: #d4d1c7; border-radius: 999px; }
      .rail-back-btn {
        cursor: pointer;
        width: 100%;
        height: 30px;
        flex-shrink: 0;
        border: 1px solid #d4d1c7;
        background: #f8f7f3;
        color: #18181b;
        border-radius: 10px;
        padding: 4px;
        font-size: 10.5px;
        font-weight: 800;
        margin-bottom: 2px;
        transition: all 0.14s;
      }
      .rail-back-btn:hover { background: #18181b; color: #fff; border-color: #18181b; }

      .rail-item {
        cursor: pointer;
        width: 100%;
        height: 64px;
        flex-shrink: 0;
        border: 1.5px solid transparent;
        background: transparent;
        border-radius: 12px;
        padding: 4px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 3px;
        position: relative;
        transition: all 0.15s ease;
      }
      .rail-item:hover { background: #f5f4f0; }
      .rail-item.active {
        background: #18181b;
        color: #fff;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16);
      }
      .rail-avatar {
        width: 40px;
        height: 40px;
        flex-shrink: 0;
        border-radius: 11px;
        overflow: hidden;
        border: 1.5px solid #e4e2da;
        background: #fff;
        position: relative;
      }
      .rail-item.active .rail-avatar { border-color: #fff; }
      .rail-avatar img, .rail-avatar svg { width: 100%; height: 100%; object-fit: cover; display: block; }
      .rail-dot {
        position: absolute;
        top: 4px;
        right: 12px;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        border: 1.5px solid #fff;
        background: #d4d4d8;
      }
      .rail-dot.running { background: #22c55e; }
      .rail-dot.waiting { background: #eab308; }
      .rail-dot.failed  { background: #ef4444; }
      .rail-name {
        font-size: 10px;
        font-weight: 800;
        line-height: 1.15;
        text-align: center;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 74px;
      }

      /* Spacious Main Workspace for the selected colleague */
      .office-work-drawer {
        flex: 1;
        min-width: 0;
        background: #ffffff;
        border: 1.5px solid #18181b;
        border-radius: 20px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.06);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .owd-head {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 12px 18px;
        border-bottom: 1px solid #eceae2;
        background: #fbfaf7;
        flex-shrink: 0;
        flex-wrap: wrap;
      }
      .owd-avatar {
        width: 56px;
        height: 56px;
        border-radius: 14px;
        overflow: hidden;
        border: 2px solid #18181b;
        background: #fff;
        flex-shrink: 0;
      }
      .owd-avatar img, .owd-avatar svg { width: 100%; height: 100%; object-fit: cover; display: block; }
      .owd-head-acts {
        margin-left: auto;
        display: flex;
        gap: 7px;
        flex-wrap: wrap;
        align-items: center;
      }
      .owd-body {
        flex: 1;
        overflow-y: auto;
        padding: 18px 22px;
        display: grid;
        grid-template-columns: 1.15fr 1fr;
        gap: 18px;
        align-items: start;
      }
      @media (max-width: 960px) { .owd-body { grid-template-columns: 1fr; } }
      .owd-col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
      .owd-task-card {
        background: #fefce8;
        border: 1.5px solid #ca8a04;
        border-left: 5px solid #ca8a04;
        border-radius: 14px;
        padding: 14px 16px;
      }
      .owd-task-card.failed {
        background: #fef2f2;
        border-color: #fca5a5;
        border-left-color: #dc2626;
      }
      .owd-err-hint {
        margin-top: 8px;
        padding: 7px 10px;
        border-radius: 9px;
        background: #fff;
        border: 1px solid #fecaca;
        font-size: 12px;
        color: #7f1d1d;
        line-height: 1.5;
      }
      .owd-task-acts {
        margin-top: 10px;
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .owd-panel-box {
        background: #fbfaf7;
        border: 1px solid #e4e2da;
        border-radius: 14px;
        padding: 14px 16px;
      }
      .owd-sec-title {
        font-size: 11.5px;
        font-weight: 800;
        color: #52525b;
        letter-spacing: 0.04em;
        margin-bottom: 8px;
      }
      .owd-step {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 8px 11px;
        border-radius: 10px;
        border: 1px solid #e4e2da;
        background: #fff;
        font-size: 12.5px;
        font-weight: 600;
        margin-bottom: 6px;
        line-height: 1.45;
      }
      .owd-step.done { background: #ecfdf5; border-color: #86efac; color: #166534; }
      .owd-step.running { background: #fefce8; border-color: #fde047; color: #854d0e; }
      .owd-skill-pill {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 999px;
        padding: 4px 11px;
        font-size: 11.5px;
        font-weight: 700;
        transition: all 0.14s;
      }
      .owd-skill-pill:hover { background: #18181b; color: #fff; border-color: #18181b; }
      .owd-run-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 10px;
        background: #fff;
        border: 1px solid #e4e2da;
        margin-bottom: 6px;
        font-size: 12px;
      }
      .owd-tabs-seg {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #e7e5dc;
        padding: 3px;
        border-radius: 999px;
      }
      .owd-tab-btn {
        cursor: pointer;
        border: none;
        background: transparent;
        color: #52525b;
        font-size: 12px;
        font-weight: 800;
        padding: 5px 13px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: all 0.14s ease;
        white-space: nowrap;
      }
      .owd-tab-btn:hover { color: #18181b; }
      .owd-tab-btn.active {
        background: #18181b;
        color: #fff;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.14);
      }
      .owd-tab-cnt {
        font-size: 10px;
        font-weight: 800;
        padding: 1px 6px;
        border-radius: 999px;
        background: #ef4444;
        color: #fff;
      }
      .owd-tab-cnt.zero { background: #a1a1aa; }
      .owd-body.owd-single { grid-template-columns: 1fr; gap: 12px; }
      .owd-doc-toolbar {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        padding: 10px 12px;
        background: #fbfaf7;
        border: 1px solid #e4e2da;
        border-radius: 12px;
      }
      .owd-doc-sel {
        flex: 1 1 260px;
        min-width: 200px;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        border-radius: 8px;
        padding: 6px 10px;
        font-size: 12px;
        font-weight: 700;
        color: #18181b;
      }
      .owd-doc-path-inp {
        flex: 1 1 200px;
        min-width: 160px;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        border-radius: 8px;
        padding: 5px 10px;
        font-size: 11.5px;
      }
      .owd-doc-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 9px 13px;
        background: #fefce8;
        border: 1px solid #fde047;
        border-radius: 10px;
        font-size: 12px;
      }
      .owd-doc-editor {
        width: 100%;
        min-height: 360px;
        height: 46vh;
        resize: vertical;
        border: 1.5px solid #18181b;
        border-radius: 12px;
        padding: 14px 16px;
        background: #fff;
        color: #18181b;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, "PingFang TC", "Noto Sans TC", monospace;
        font-size: 12.5px;
        line-height: 1.7;
        outline: none;
      }
      .owd-doc-editor:focus {
        background: #fffef7;
        box-shadow: 0 0 0 3px rgba(202, 138, 4, 0.18);
      }
      .owd-doc-preview {
        width: 100%;
        min-height: 360px;
        max-height: 54vh;
        overflow-y: auto;
        border: 1.5px solid #d4d1c7;
        border-radius: 12px;
        padding: 18px 22px;
        background: #fff;
        color: #18181b;
        font-size: 13.5px;
        line-height: 1.75;
      }
      .owd-doc-preview h1 { font-size: 20px; font-weight: 800; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 1.5px solid #eceae2; }
      .owd-doc-preview h2 { font-size: 16px; font-weight: 800; margin: 18px 0 8px; color: #18181b; }
      .owd-doc-preview h3 { font-size: 14px; font-weight: 800; margin: 14px 0 6px; color: #3f3f46; }
      .owd-doc-preview p { margin: 0 0 9px; }
      .owd-doc-preview ul, .owd-doc-preview ol { margin: 0 0 10px; padding-left: 20px; }
      .owd-doc-preview li { margin-bottom: 4px; }
      .owd-doc-preview blockquote { margin: 8px 0 12px; padding: 8px 12px; border-left: 3px solid #ca8a04; background: #fefce8; border-radius: 0 8px 8px 0; color: #422006; font-size: 12.5px; }
      .owd-doc-preview code { background: #f4f3ee; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
      .owd-doc-preview table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 12.5px; }
      .owd-doc-preview th, .owd-doc-preview td { border: 1px solid #e4e2da; padding: 6px 9px; text-align: left; }
      .owd-doc-preview th { background: #f5f4f0; font-weight: 800; }
      .owd-pending-card {
        background: #fff;
        border: 1.5px solid #e4e2da;
        border-left: 4px solid #ef4444;
        border-radius: 13px;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .owd-pending-card.highlighted {
        border-color: #eab308;
        border-left-color: #ca8a04;
        background: #fefce8;
        box-shadow: 0 0 0 3px rgba(234, 179, 8, 0.24);
      }
      .owd-todo-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 9px 13px;
        border-radius: 11px;
        background: #eff6ff;
        border: 1px solid #bfdbfe;
        font-size: 12px;
        color: #1e3a8a;
      }
      .owd-confirm-list {
        background: #fffbeb;
        border: 1px solid #fde68a;
        border-radius: 10px;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .owd-confirm-item {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 6px 8px;
        border-radius: 8px;
        border: 1px solid transparent;
        font-size: 12.5px;
        line-height: 1.5;
        color: #18181b;
        transition: background 0.12s ease, border-color 0.12s ease;
      }
      .owd-confirm-item:hover { background: #fef9c3; border-color: #eab308; }
      .owd-confirm-item.done { color: #71717a; text-decoration: line-through; }
      .owd-confirm-text { flex: 1; min-width: 0; cursor: pointer; }
      .owd-confirm-pick-btn {
        cursor: pointer;
        flex-shrink: 0;
        border: 1px solid #d4c47a;
        background: #fff;
        color: #854d0e;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 10.5px;
        font-weight: 800;
        white-space: nowrap;
        transition: all 0.12s ease;
      }
      .owd-confirm-item:hover .owd-confirm-pick-btn,
      .owd-confirm-pick-btn:hover { background: #18181b; color: #fef08a; border-color: #18181b; }
    `;
    document.head.appendChild(style);
  }

  function ensureDrawerShell() {
    const stage = document.getElementById("spatialStage");
    if (!stage) return;
    if (!document.getElementById("officeFocusShell")) {
      const sh = document.createElement("div");
      sh.id = "officeFocusShell";
      sh.className = "office-focus-shell";
      sh.innerHTML = `<nav id="officeCrewRail" class="office-crew-rail" aria-label="宇宙同事快速切換列"></nav><section id="officeWorkDrawer" class="office-work-drawer"></section>`;
      stage.appendChild(sh);
    }
    if (!stage.__drawerKeyBound) {
      stage.__drawerKeyBound = true;
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && activeDrawerAgentId) window.closeOfficeWorkDrawer();
      });
    }
  }

  function agentKeywordMatch(ap, agentId) {
    if (!ap || !agentId) return false;
    const a = typeof OFFICE_AGENTS !== "undefined" ? OFFICE_AGENTS[agentId] : null;
    const firstWord = a ? String(a.name || "").split(/\s+/)[0].toLowerCase() : String(agentId).toLowerCase();
    const hay = `${ap.dept || ""} ${ap.title || ""} ${ap.file_path || ""}`.toLowerCase();
    return hay.includes(String(agentId).toLowerCase()) || (firstWord && hay.includes(firstWord));
  }

  async function ensureDrawerFilesLoaded() {
    try {
      const r = await fetch("/api/files/list", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        drawerFiles = Array.isArray(d.files) ? d.files : [];
      }
    } catch (e) {}
  }

  function flashRpgInput(inp) {
    if (!inp) return;
    inp.focus();
    const len = inp.value.length;
    if (typeof inp.setSelectionRange === "function") inp.setSelectionRange(len, len);
    inp.scrollTop = inp.scrollHeight;
    inp.classList.add("flash-filled");
    setTimeout(() => inp.classList.remove("flash-filled"), 700);
  }

  async function loadDrawerDocFile(customPath, approvalId) {
    const list = typeof approvals !== "undefined" ? approvals : [];
    const ap = approvalId ? list.find(x => x.id === approvalId) : list.find(x => customPath && x.file_path === customPath);
    const targetPath = customPath || (ap && ap.file_path) || "";

    drawerDoc.loading = true;
    drawerDoc.approvalId = ap ? ap.id : (approvalId || null);
    drawerDoc.dirty = false;
    drawerDoc.saveStatus = "⏳ 讀取檔案中...";
    drawerDoc.saveColor = "#52525b";
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);

    if (targetPath) {
      try {
        const r = await fetch(`/api/file?path=${encodeURIComponent(targetPath)}`, { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          drawerDoc.loading = false;
          drawerDoc.name = d.name || "文件預覽";
          drawerDoc.path = d.path || targetPath;
          drawerDoc.content = d.content || "";
          drawerDoc.size = d.size || 0;
          drawerDoc.saveStatus = "✏️ 可直接編輯（Cmd+S 儲存）";
          drawerDoc.saveColor = "#52525b";
          if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
          return;
        }
      } catch (e) {}
    }

    drawerDoc.loading = false;
    drawerDoc.name = ap ? ap.title : "工作區文件";
    drawerDoc.path = targetPath;
    drawerDoc.content = ap ? `${ap.title}\n\n${ap.desc || ""}` : "請從上方下拉選單選擇要在此頁閱覽／編輯的工作區或 AI 產出檔案。";
    drawerDoc.size = 0;
    drawerDoc.saveStatus = "✏️ 可直接編輯（Cmd+S 儲存）";
    drawerDoc.saveColor = "#52525b";
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
  }

  function diagnoseTaskFailure(summaryText) {
    const s = String(summaryText || "");
    if (/ANTHROPIC_API_KEY|connectors are disabled/i.test(s)) {
      return "💡 診斷：這是先前 Claude 環境變數衝突留下的舊錯誤（系統已修好隔離設定）。若這句只是普通提問，直接按「🧹 清除回到待命」即可；若要重跑點「🔄 重新執行」。";
    }
    if (/429|quota|rate limit|額度/i.test(s)) {
      return "💡 診斷：目前引擎額度暫滿或觸發限流，建議直接在下方選另一顆引擎按「🔀 換引擎重試」。";
    }
    if (/timeout|逾時/i.test(s)) {
      return "💡 診斷：任務範圍較大導致執行逾時，可重試，或點「💬 轉回對話框修改」把範圍切小一點再派工。";
    }
    if (/找不到|未設定|API_KEY|login|登入/i.test(s)) {
      return "💡 診斷：對應引擎尚未登入或缺少 API Key，可先到右上角「⚙️ 工具箱 → 🔑 連線與金鑰中心」檢查，或直接換另一顆就緒引擎重試。";
    }
    return "💡 診斷：執行過程發生中斷。你可以直接重試、換一顆引擎重跑、轉回對話框修改指令，或直接清除這筆錯誤回到待命狀態。";
  }

  function renderConfirmListHTML(ap, headingLabel) {
    const items = Array.isArray(ap?.confirm_items) ? ap.confirm_items : [];
    if (!items.length) return "";
    const openCnt = items.filter(it => !it.done).length;
    return `
      <div class="owd-confirm-list">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:12px;color:#854d0e;">❓ ${esc(headingLabel)}（尚有 ${openCnt}/${items.length} 項 · 點任一題直接帶入下方回覆）</strong>
          <button type="button" class="ghost-btn" style="padding:3px 9px;font-size:11px;" onclick="replyConfirmItemsInChat('${esc(ap.id)}')">💬 全部帶入</button>
        </div>
        ${items.map((it, idx) => `
          <div class="owd-confirm-item ${it.done ? "done" : ""}">
            <input type="checkbox" ${it.done ? "checked" : ""} onclick="event.stopPropagation();" onchange="toggleDrawerConfirmItem('${esc(ap.id)}', ${idx})" style="margin-top:4px;cursor:pointer;" title="勾選標記已完成" />
            <div class="owd-confirm-text" onclick="replySingleConfirmItem('${esc(ap.id)}', ${idx})" title="點擊直接把這題帶入下方輸入框回覆">
              <strong>#${idx + 1}</strong> ${esc(it.text)}
            </div>
            <button type="button" class="owd-confirm-pick-btn" onclick="replySingleConfirmItem('${esc(ap.id)}', ${idx})">💬 帶入這題</button>
          </div>
        `).join("")}
      </div>
    `;
  }

  function renderAgentRunsBox(agentId) {
    const box = document.getElementById("owdRecentRunsBox");
    if (!box) return;
    const allRuns = (window.CosmosPoller && window.CosmosPoller.getRecentRuns().length)
      ? window.CosmosPoller.getRecentRuns()
      : cachedAgentRuns;
    const mine = allRuns.filter(r => r.agent_id === agentId).slice(0, 5);
    if (mine.length === 0) {
      box.innerHTML = `<div style="font-size:12px;color:#71717a;">尚無交件紀錄，直接從下方對話框討論並立項即可開始！</div>`;
      return;
    }
    box.innerHTML = mine.map(r => {
      const st = r.status === "done" ? "✅" : (r.status === "running" ? "🟢" : (r.status === "cancelled" ? "⏸" : "❌"));
      const dur = r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : "執行中";
      const openBtn = r.output_file
        ? `<button type="button" class="ghost-btn" style="padding:3px 9px;font-size:11px;" onclick="openDrawerDocFile('${escJs(agentId)}','${escJs(r.output_file)}')">📄 閱覽成品</button>`
        : "";
      return `
        <div class="owd-run-row">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${st} ${esc((r.task_text || "").slice(0, 46))}</div>
            <div style="font-size:10.5px;color:#71717a;">${esc(r.engine_label || r.engine_actual || "")} · ${dur}</div>
          </div>
          ${openBtn}
        </div>
      `;
    }).join("");
  }

  function renderCrewRail(selectedId) {
    const rail = document.getElementById("officeCrewRail");
    if (!rail || typeof OFFICE_AGENTS === "undefined") return;
    const allAgents = DEPT_META.flatMap(d => d.agents).map(id => OFFICE_AGENTS[id]).filter(Boolean);
    const itemsHTML = allAgents.map(a => {
      const avatarHTML = typeof getSpriteHTML === "function" ? getSpriteHTML(a) : (a.svg || "");
      const isFailed = a.status !== "running" && Number(a.task?.pct || 0) === 0 && /失敗|failed|error|disabled|⚠️|❌/i.test(`${a.task?.summary || ""} ${(a.task?.steps || []).map(s => s.label || "").join(" ")}`);
      const dotCls = a.status === "running" ? "running" : (a.status === "waiting" ? "waiting" : (isFailed ? "failed" : ""));
      const shortName = a.name.split(" ")[0];
      return `
        <button type="button" class="rail-item ${a.id === selectedId ? "active" : ""}" onclick="openMemberProgress('${esc(a.id)}')" title="${esc(a.dept)} · ${esc(a.name)}">
          <span class="rail-avatar">${avatarHTML}</span>
          <span class="rail-dot ${dotCls}"></span>
          <span class="rail-name">${esc(shortName)}</span>
        </button>
      `;
    }).join("");
    rail.innerHTML = `<button type="button" class="rail-back-btn" onclick="closeOfficeWorkDrawer()" title="返回全覽（Esc）">← 全覽</button>${itemsHTML}`;
  }

  function renderDrawerDocBody() {
    const fileOpts = drawerFiles.map(f =>
      `<option value="${esc(f.path)}" ${f.path === drawerDoc.path ? "selected" : ""}>[${esc(f.tag)}] ${esc(f.rel)}</option>`
    ).join("");
    const ap = drawerDoc.approvalId && typeof approvals !== "undefined"
      ? approvals.find(x => x.id === drawerDoc.approvalId)
      : null;

    const confirmHTML = ap ? renderConfirmListHTML(ap, "此文件待確認細項") : "";
    const editorOrPreview = drawerDoc.viewMode === "preview"
      ? `<div id="owdDocPreview" class="owd-doc-preview">${renderMd(drawerDoc.content)}</div>`
      : `<textarea id="owdDocEditor" class="owd-doc-editor" oninput="markDrawerDocDirty()" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();saveDrawerDoc();}">${esc(drawerDoc.content)}</textarea>`;

    return `
      <div class="owd-body owd-single">
        <div class="owd-doc-toolbar">
          <span style="font-size:12px;font-weight:800;color:#18181b;white-space:nowrap;">📂 切換檔案</span>
          <select id="owdDocFileSel" class="owd-doc-sel" onchange="pickDrawerWorkspaceFile()">
            <option value="">-- 選擇 AI 產出 / 工作區 / Obsidian 檔案 --</option>
            ${fileOpts}
          </select>
          <input id="owdDocPathInp" class="owd-doc-path-inp" type="text" placeholder="或貼上路徑（如 HANDOFF.md）" onkeydown="if(event.key==='Enter'){event.preventDefault();pickDrawerWorkspaceFile();}" />
          <button type="button" class="ghost-btn" style="padding:5px 10px;font-size:11.5px;" onclick="pickDrawerWorkspaceFile()">讀取</button>
          ${drawerDoc.path ? `<button type="button" class="ghost-btn" style="padding:5px 9px;font-size:11.5px;" onclick="openNativeFileApp('${escJs(drawerDoc.path)}', false)" title="用 macOS 預設 App 開啟">🖥️ 本機開啟</button>` : ""}
          ${drawerDoc.path ? `<button type="button" class="ghost-btn" style="padding:5px 9px;font-size:11.5px;" onclick="openNativeFileApp('${escJs(drawerDoc.path)}', true)" title="在 Finder 中顯示">📁 Finder</button>` : ""}
        </div>

        <div class="owd-doc-meta">
          <div style="min-width:0;">
            <strong style="color:#18181b;">${esc(drawerDoc.name || "文件預覽")}</strong>
            ${drawerDoc.path ? `<div style="font-size:10.5px;color:#713f12;word-break:break-all;margin-top:2px;">${esc(drawerDoc.path)}</div>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span id="owdDocSaveStatus" style="font-size:11.5px;font-weight:700;color:${esc(drawerDoc.saveColor)};">${esc(drawerDoc.saveStatus)}</span>
            <div class="owd-tabs-seg" style="padding:2px;">
              <button type="button" class="owd-tab-btn ${drawerDoc.viewMode === "edit" ? "active" : ""}" style="padding:3px 9px;font-size:11px;" onclick="setDrawerDocViewMode('edit')">✏️ 編輯</button>
              <button type="button" class="owd-tab-btn ${drawerDoc.viewMode === "preview" ? "active" : ""}" style="padding:3px 9px;font-size:11px;" onclick="setDrawerDocViewMode('preview')">👁️ 排版預覽</button>
            </div>
            <button type="button" class="btn-dark" style="padding:5px 12px;font-size:11.5px;border-radius:999px;" onclick="saveDrawerDoc()">💾 儲存修改</button>
            ${ap ? `<button type="button" class="btn-dark" style="padding:5px 11px;font-size:11.5px;border-radius:999px;background:#15803d;" onclick="decideApprovalInDrawer('${esc(ap.id)}', true)">✅ 核准放行</button>` : ""}
            ${ap ? `<button type="button" class="ghost-btn" style="padding:5px 10px;font-size:11.5px;" onclick="decideApprovalInDrawer('${esc(ap.id)}', false)">❌ 退回</button>` : ""}
          </div>
        </div>

        ${confirmHTML}
        ${editorOrPreview}
      </div>
    `;
  }

  function renderDrawerPendingBody(a) {
    const allList = typeof approvals !== "undefined" ? approvals : [];
    const mineList = allList.filter(ap => agentKeywordMatch(ap, a.id));
    const effectiveScope = drawerPendingScope === "auto"
      ? (mineList.length > 0 ? "agent" : "all")
      : drawerPendingScope;
    const shown = effectiveScope === "agent" ? mineList : allList;

    const orderedShown = drawerHighlightApprovalId
      ? [...shown].sort((x, y) => (y.id === drawerHighlightApprovalId ? 1 : 0) - (x.id === drawerHighlightApprovalId ? 1 : 0))
      : shown;

    const todoBannerHTML = drawerFromTodoText
      ? `<div class="owd-todo-banner">
           <span style="min-width:0;flex:1;">📌 從待辦清單進入：<strong>${esc(drawerFromTodoText)}</strong></span>
           <div style="display:flex;gap:6px;flex-shrink:0;">
             <button type="button" class="ghost-btn" style="padding:3px 9px;font-size:11px;background:#fff;" onclick="sendTodoTextToChat()">💬 帶入對話框跟同事確認</button>
             <button type="button" class="ghost-btn" style="padding:3px 7px;font-size:11px;background:#fff;" onclick="clearDrawerTodoBanner()" title="隱藏提示">✕</button>
           </div>
         </div>`
      : "";

    const cardsHTML = orderedShown.length === 0
      ? `<div class="owd-panel-box" style="text-align:center;padding:28px 16px;color:#71717a;">
           <div style="font-size:15px;font-weight:800;color:#18181b;margin-bottom:6px;">✅ 目前沒有待你確認的事項</div>
           <div style="font-size:12.5px;">你可以切換到「📄 閱覽／編輯文件」直接查看工作區與 Obsidian 檔案，或回「⚡ 工作概況」跟 ${esc(a.name)} 討論新任務。</div>
         </div>`
      : orderedShown.map(ap => {
          const checklistHTML = renderConfirmListHTML(ap, "待確認細項");
          const isHl = drawerHighlightApprovalId && ap.id === drawerHighlightApprovalId;
          return `
            <div class="owd-pending-card ${isHl ? "highlighted" : ""}" data-ap-id="${esc(ap.id)}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
                <div style="min-width:0;flex:1;">
                  <div style="font-size:11px;font-weight:800;color:${isHl ? "#854d0e" : "#991b1b"};margin-bottom:3px;">${isHl ? "🎯 對應此待辦 · " : "📌 "}${esc(ap.dept)}</div>
                  <div style="font-size:15px;font-weight:800;color:#18181b;line-height:1.4;">${esc(ap.title)}</div>
                  ${ap.desc ? `<div style="font-size:12px;color:#52525b;margin-top:3px;">${esc(ap.desc)}</div>` : ""}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;">
                  <button type="button" class="ghost-btn" style="padding:5px 11px;font-size:12px;" onclick="openDrawerDocFile('${escJs(a.id)}','${escJs(ap.file_path || "")}','${escJs(ap.id)}')">📄 在此頁閱覽／編輯</button>
                  <button type="button" class="btn-dark" style="padding:5px 12px;font-size:12px;border-radius:999px;" onclick="decideApprovalInDrawer('${esc(ap.id)}', true)">✅ 核准並放行</button>
                  <button type="button" class="ghost-btn" style="padding:5px 10px;font-size:12px;" onclick="decideApprovalInDrawer('${esc(ap.id)}', false)">❌ 退回</button>
                </div>
              </div>
              ${checklistHTML}
            </div>
          `;
        }).join("");

    return `
      <div class="owd-body owd-single">
        ${todoBannerHTML}
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div class="owd-tabs-seg" style="padding:2px;">
            <button type="button" class="owd-tab-btn ${effectiveScope === "agent" ? "active" : ""}" style="padding:4px 11px;font-size:11.5px;" onclick="setDrawerPendingScope('agent')">只看 ${esc(a.name)} (${mineList.length})</button>
            <button type="button" class="owd-tab-btn ${effectiveScope === "all" ? "active" : ""}" style="padding:4px 11px;font-size:11.5px;" onclick="setDrawerPendingScope('all')">全部待確認 (${allList.length})</button>
          </div>
          <button type="button" class="ghost-btn" style="padding:5px 11px;font-size:11.5px;" onclick="if(typeof addQuickApprovalFromBoard==='function'){addQuickApprovalFromBoard(); setTimeout(()=>openMemberProgress('${esc(a.id)}'),80);}">＋ 釘選待確認事項</button>
        </div>
        ${cardsHTML}
      </div>
    `;
  }

  function renderOfficeWorkDrawer(agentId) {
    ensureDrawerShell();
    const stage = document.getElementById("spatialStage");
    const sh = document.getElementById("officeFocusShell");
    const dr = document.getElementById("officeWorkDrawer");
    if (!stage || !sh || !dr || typeof OFFICE_AGENTS === "undefined") return;
    const a = OFFICE_AGENTS[agentId];
    if (!a) return;

    const switchedAgent = activeDrawerAgentId && activeDrawerAgentId !== agentId;
    activeDrawerAgentId = agentId;
    if (switchedAgent) {
      drawerPendingScope = "auto";
      drawerDoc.path = "";
      drawerDoc.content = "";
      drawerDoc.approvalId = null;
      if (drawerTab === "doc") drawerTab = "overview";
    }
    if (typeof window.switchSpeaker === "function" && typeof activeSpeakerId !== "undefined" && activeSpeakerId !== agentId) {
      window.switchSpeaker(agentId);
    }
    renderCrewRail(agentId);

    const statusCls = a.status === "running" ? "running" : (a.status === "waiting" ? "waiting" : "");
    const statusLabel = a.status === "running" ? "🟢 執行中" : (a.status === "waiting" ? "🟡 待你確認" : "⚪ 待命");
    const avatarHTML = typeof getSpriteHTML === "function" ? getSpriteHTML(a) : (a.svg || "");
    const pct = a.task && typeof a.task.pct === "number" ? a.task.pct : 0;
    const steps = (a.task && Array.isArray(a.task.steps)) ? a.task.steps : [];
    const stepsHTML = steps.map(s => `
      <div class="owd-step ${esc(s.state || "pending")}">
        <span>${s.state === "done" ? "✅" : (s.state === "running" ? "⚡" : "⬜")}</span>
        <span>${esc(s.label)}</span>
      </div>
    `).join("") || `<div class="owd-step">目前尚無排程步驟</div>`;

    const skillsHTML = (Array.isArray(a.skills) ? a.skills : []).map(sk =>
      `<button type="button" class="owd-skill-pill" onclick="pickSkillFromDrawer('${escJs(a.id)}','${escJs(sk)}')" title="點擊帶入底部對話框派工">${esc(sk)}</button>`
    ).join("") || `<span style="font-size:12px;color:#71717a;">尚未掛載 Skill</span>`;

    const pendingCnt = typeof approvals !== "undefined" ? approvals.length : 0;

    let bodySectionHTML = "";
    if (drawerTab === "doc") {
      bodySectionHTML = renderDrawerDocBody();
    } else if (drawerTab === "pending") {
      bodySectionHTML = renderDrawerPendingBody(a);
    } else {
      const summaryStr = String(a.task?.summary || "");
      const stepsErrStr = steps.map(s => String(s.label || "")).join(" ");
      const isFailedTask = a.status === "failed" || /失敗|error|逾時/i.test(`${summaryStr} ${stepsErrStr}`);
      const isFinishedIdle = !isFailedTask && a.status !== "running" && a.task?.title && !String(a.task.title).startsWith("待命中");

      const taskRecoveryHTML = isFailedTask
        ? `
          <div class="owd-err-hint">${esc(diagnoseTaskFailure(`${summaryStr} ${stepsErrStr}`))}</div>
          <div class="owd-task-acts">
            <button type="button" class="btn-dark" style="padding:5px 11px;font-size:11.5px;border-radius:999px;" onclick="retryAgentFailedTask('${esc(a.id)}')">🔄 重新執行</button>
            <select id="owdRetryEngineSel" style="border:1.5px solid #d4d1c7;border-radius:999px;padding:4px 9px;font-size:11px;font-weight:700;background:#fff;">
              <option value="auto">引擎：AUTO</option>
              <option value="claude">換用 Claude Code</option>
              <option value="codex">換用 Codex</option>
              <option value="gemini">換用 Gemini</option>
            </select>
            <button type="button" class="ghost-btn" style="padding:4px 10px;font-size:11.5px;" onclick="sendFailedTaskToChat('${esc(a.id)}')">💬 轉回對話框修改</button>
            <button type="button" class="ghost-btn" style="padding:4px 10px;font-size:11.5px;color:#b91c1c;" onclick="resetAgentTaskToIdle('${esc(a.id)}')">🧹 清除回到待命</button>
          </div>
        `
        : (isFinishedIdle
            ? `<div class="owd-task-acts"><button type="button" class="ghost-btn" style="padding:3px 9px;font-size:11px;" onclick="resetAgentTaskToIdle('${esc(a.id)}')">🧹 歸零回到待命</button></div>`
            : "");

      bodySectionHTML = `
        <div class="owd-body">
          <div class="owd-col">
            <div class="owd-task-card ${isFailedTask ? "failed" : ""}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
                <span style="font-size:11px;font-weight:800;letter-spacing:0.05em;color:${isFailedTask ? "#b91c1c" : "#854d0e"};">${isFailedTask ? "⚠️ 上次執行失敗（可重試或清除）" : "⚡ 目前工作項目"}</span>
                <span style="background:${isFailedTask ? "#dc2626" : "#18181b"};color:${isFailedTask ? "#fff" : "#fef08a"};padding:2px 9px;border-radius:999px;font-size:11px;font-weight:800;">${isFailedTask ? "失敗" : `${pct}%`}</span>
              </div>
              <div style="font-size:15px;font-weight:800;color:#18181b;line-height:1.45;margin-bottom:8px;">${esc(a.task?.title || "待命中")}</div>
              ${isFailedTask ? "" : `
                <div style="height:7px;background:#fde68a;border-radius:999px;overflow:hidden;margin-bottom:8px;">
                  <div style="height:100%;width:${pct}%;background:#18181b;transition:width 0.3s;"></div>
                </div>
              `}
              <div style="font-size:12.5px;color:${isFailedTask ? "#7f1d1d" : "#422006"};line-height:1.55;word-break:break-word;">${esc(summaryStr)}</div>
              ${taskRecoveryHTML}
            </div>

            <div class="owd-panel-box">
              <div class="owd-sec-title">📋 執行步驟進度</div>
              ${stepsHTML}
            </div>
          </div>

          <div class="owd-col">
            <div class="owd-panel-box">
              <div class="owd-sec-title">📦 最近交件與成品紀錄</div>
              <div id="owdRecentRunsBox"><div style="font-size:12px;color:#71717a;">讀取紀錄中...</div></div>
            </div>

            <div class="owd-panel-box">
              <div class="owd-sec-title">📚 掛載的 Skills（點擊直接帶入下方對話框）</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;">${skillsHTML}</div>
            </div>
          </div>
        </div>
      `;
    }

    dr.innerHTML = `
      <div class="owd-head">
        <div class="owd-avatar">${avatarHTML}</div>
        <div style="min-width:0;">
          <div style="font-size:11.5px;font-weight:700;color:#71717a;">${esc(a.dept)}</div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:2px;">
            <strong style="font-size:18px;color:#18181b;">${esc(a.name)}</strong>
            <span class="crew-status ${statusCls}">${statusLabel}</span>
            <span style="font-size:11px;font-weight:800;color:#52525b;background:#eceae2;padding:2px 8px;border-radius:999px;">⚙️ ${esc(a.engine || "AUTO")}</span>
          </div>
        </div>
        <div class="owd-head-acts">
          ${a.status === "running" ? `<button type="button" class="ghost-btn" onclick="completeMemberTask('${esc(a.id)}'); closeOfficeWorkDrawer();">✅ 標記完成</button>` : ""}
          <button type="button" class="btn-dark" style="padding:6px 13px;font-size:12px;border-radius:999px;" onclick="document.getElementById('rpgInput')?.focus();">💬 討論／派工</button>
          <div class="owd-tabs-seg" role="tablist" aria-label="同事工作頁分頁">
            <button type="button" class="owd-tab-btn ${drawerTab === "overview" ? "active" : ""}" onclick="setOfficeDrawerTab('overview')">⚡ 工作概況</button>
            <button type="button" class="owd-tab-btn ${drawerTab === "doc" ? "active" : ""}" onclick="setOfficeDrawerTab('doc')">📄 閱覽／編輯文件</button>
            <button type="button" class="owd-tab-btn ${drawerTab === "pending" ? "active" : ""}" onclick="setOfficeDrawerTab('pending')">
              <span>📋 待確認</span>
              <span class="owd-tab-cnt ${pendingCnt === 0 ? "zero" : ""}">${pendingCnt}</span>
            </button>
          </div>
          <button type="button" class="ghost-btn" onclick="closeOfficeWorkDrawer()" title="返回原本全覽畫面">返回全覽 ✕</button>
        </div>
      </div>
      ${bodySectionHTML}
    `;

    stage.classList.add("drawer-open");
    sh.classList.add("open");
    if (window.CosmosBus) window.CosmosBus.emit("drawer:open", { agentId });

    if (drawerTab === "overview") {
      renderAgentRunsBox(agentId);
      if (typeof window.refreshDrawerDiscussPanel === "function") {
        window.refreshDrawerDiscussPanel(agentId);
      }
    }
  }

  // ================= PUBLIC DRAWER ACTIONS =================
  window.closeOfficeWorkDrawer = function () {
    activeDrawerAgentId = null;
    drawerTab = "overview";
    drawerHighlightApprovalId = null;
    drawerFromTodoText = "";
    const stage = document.getElementById("spatialStage");
    const sh = document.getElementById("officeFocusShell");
    if (stage) stage.classList.remove("drawer-open");
    if (sh) sh.classList.remove("open");
    if (window.CosmosBus) window.CosmosBus.emit("drawer:close", {});
  };

  window.clearDrawerTodoBanner = function () {
    drawerFromTodoText = "";
    drawerHighlightApprovalId = null;
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
  };

  window.sendTodoTextToChat = function () {
    const inp = document.getElementById("rpgInput");
    if (inp && drawerFromTodoText) {
      inp.value = `關於這項待辦「${drawerFromTodoText}」，請幫我確認目前進度與下一步：`;
      flashRpgInput(inp);
    }
  };

  window.setOfficeDrawerTab = async function (tab, opts) {
    const nextTab = (tab === "doc" || tab === "pending") ? tab : "overview";
    drawerTab = nextTab;
    const aid = (opts && opts.agentId) || activeDrawerAgentId || (typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "cosmo");
    if (!activeDrawerAgentId || activeDrawerAgentId !== aid) activeDrawerAgentId = aid;

    if (nextTab === "pending") {
      if (opts && opts.scope) drawerPendingScope = opts.scope;
      drawerHighlightApprovalId = (opts && opts.highlightApprovalId) || null;
      if (opts && typeof opts.fromTodoText === "string") {
        drawerFromTodoText = opts.fromTodoText;
      } else if (!opts || !opts.keepTodoBanner) {
        drawerFromTodoText = "";
      }
    } else {
      drawerHighlightApprovalId = null;
      drawerFromTodoText = "";
    }

    if (nextTab === "doc") {
      await ensureDrawerFilesLoaded();
      if (opts && (opts.filePath || opts.approvalId)) {
        await loadDrawerDocFile(opts.filePath || "", opts.approvalId || null);
        return;
      }
      if (!drawerDoc.path && !drawerDoc.content) {
        const list = typeof approvals !== "undefined" ? approvals : [];
        const matchedAp = list.find(ap => agentKeywordMatch(ap, aid));
        const allRuns = window.CosmosPoller ? window.CosmosPoller.getRecentRuns() : cachedAgentRuns;
        const latestRun = allRuns.find(r => r.agent_id === aid && r.output_file);
        if (matchedAp) { await loadDrawerDocFile(matchedAp.file_path || "", matchedAp.id); return; }
        if (latestRun) { await loadDrawerDocFile(latestRun.output_file, null); return; }
        if (drawerFiles.length > 0) { await loadDrawerDocFile(drawerFiles[0].path, null); return; }
      }
    }
    renderOfficeWorkDrawer(aid);
  };

  window.openDrawerDocPreview = function (agentId, mode) {
    const aid = agentId || activeDrawerAgentId || "cosmo";
    window.setOfficeDrawerTab(mode === "pending" ? "pending" : "doc", { agentId: aid });
  };

  window.openDrawerDocFile = function (agentId, filePath, approvalId) {
    const aid = agentId || activeDrawerAgentId || "cosmo";
    window.setOfficeDrawerTab("doc", { agentId: aid, filePath: filePath || "", approvalId: approvalId || null });
  };

  window.pickDrawerWorkspaceFile = function () {
    const sel = document.getElementById("owdDocFileSel");
    const inp = document.getElementById("owdDocPathInp");
    const chosen = (inp && inp.value.trim()) || (sel && sel.value) || "";
    if (chosen) loadDrawerDocFile(chosen, null);
  };

  window.setDrawerDocViewMode = function (mode) {
    const ed = document.getElementById("owdDocEditor");
    if (ed) drawerDoc.content = ed.value;
    drawerDoc.viewMode = mode === "preview" ? "preview" : "edit";
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
  };

  window.markDrawerDocDirty = function () {
    const ed = document.getElementById("owdDocEditor");
    if (ed) drawerDoc.content = ed.value;
    drawerDoc.dirty = true;
    drawerDoc.saveStatus = "● 尚未儲存修改（Cmd+S 儲存）";
    drawerDoc.saveColor = "#ca8a04";
    const stEl = document.getElementById("owdDocSaveStatus");
    if (stEl) { stEl.textContent = drawerDoc.saveStatus; stEl.style.color = drawerDoc.saveColor; }
  };

  window.saveDrawerDoc = async function () {
    const ed = document.getElementById("owdDocEditor");
    if (ed) drawerDoc.content = ed.value;
    drawerDoc.saveStatus = "⏳ 儲存中...";
    drawerDoc.saveColor = "#52525b";
    const stEl = document.getElementById("owdDocSaveStatus");
    if (stEl) { stEl.textContent = drawerDoc.saveStatus; stEl.style.color = drawerDoc.saveColor; }

    try {
      const r = await fetch("/api/file/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: drawerDoc.path || "",
          content: drawerDoc.content,
          approval_id: drawerDoc.approvalId || ""
        })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        if (d.size) drawerDoc.size = d.size;
        drawerDoc.dirty = false;
        drawerDoc.saveStatus = `✅ 已儲存（${d.saved_at || "剛才"}）`;
        drawerDoc.saveColor = "#15803d";
      } else {
        drawerDoc.saveStatus = "❌ 儲存失敗：" + (d.error || "請確認本機伺服器狀態");
        drawerDoc.saveColor = "#dc2626";
      }
    } catch (e) {
      drawerDoc.saveStatus = "⚠️ 無法連線本機伺服器";
      drawerDoc.saveColor = "#ca8a04";
    }
    const stEl2 = document.getElementById("owdDocSaveStatus");
    if (stEl2) { stEl2.textContent = drawerDoc.saveStatus; stEl2.style.color = drawerDoc.saveColor; }
  };

  window.setDrawerPendingScope = function (scope) {
    drawerPendingScope = scope === "agent" ? "agent" : "all";
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
  };

  window.toggleDrawerConfirmItem = function (approvalId, itemIdx) {
    const list = typeof approvals !== "undefined" ? approvals : [];
    const ap = list.find(x => x.id === approvalId);
    if (!ap || !Array.isArray(ap.confirm_items) || !ap.confirm_items[itemIdx]) return;
    ap.confirm_items[itemIdx].done = !ap.confirm_items[itemIdx].done;
    window.CosmosState.save({ approvals: list });
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
  };

  window.replySingleConfirmItem = function (approvalId, itemIdx) {
    const list = typeof approvals !== "undefined" ? approvals : [];
    const ap = list.find(x => x.id === approvalId);
    if (!ap || !Array.isArray(ap.confirm_items) || !ap.confirm_items[itemIdx]) return;
    const qText = String(ap.confirm_items[itemIdx].text || "").trim();
    const inp = document.getElementById("rpgInput");
    if (!inp) return;

    const snippet = `【回覆待確認 #${itemIdx + 1}】${qText}\n我的決定：`;
    const cur = inp.value;
    const trimmed = cur.trim();
    if (!trimmed || (trimmed.startsWith("【回覆待確認") && /我的決定：\s*$/.test(trimmed))) {
      inp.value = snippet;
    } else if (!cur.includes(qText)) {
      inp.value = `${cur.replace(/\s+$/, "")}\n\n${snippet}`;
    }
    flashRpgInput(inp);
  };

  window.replyConfirmItemsInChat = function (approvalId) {
    const list = typeof approvals !== "undefined" ? approvals : [];
    const ap = list.find(x => x.id === approvalId);
    if (!ap) return;
    const openQs = (ap.confirm_items || []).filter(it => !it.done);
    const items = openQs.length ? openQs : (ap.confirm_items || []);
    const lines = items.map((it, i) => `${i + 1}. ${it.text}\n   → 我的決定：`).join("\n");
    const inp = document.getElementById("rpgInput");
    if (inp) {
      inp.value = `關於《${ap.title}》的待確認事項，我的回覆如下：\n${lines}`;
      flashRpgInput(inp);
    }
  };

  window.decideApprovalInDrawer = function (approvalId, approved) {
    if (typeof window.decideApproval === "function") window.decideApproval(approvalId, approved);
    if (drawerDoc.approvalId === approvalId) drawerDoc.approvalId = null;
    if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
  };

  window.resetAgentTaskToIdle = async function (agentId) {
    const aid = agentId || activeDrawerAgentId;
    if (!aid) return;
    try {
      const r = await fetch("/api/agent/task-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_id: aid })
      });
      const d = await r.json();
      if (r.ok && d.ok && typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[aid]) {
        OFFICE_AGENTS[aid].status = "idle";
        OFFICE_AGENTS[aid].task = d.agent_task.task;
        if (typeof window.renderOfficeBoard === "function") window.renderOfficeBoard();
        if (activeDrawerAgentId === aid) renderOfficeWorkDrawer(aid);
        if (window.CosmosPoller) window.CosmosPoller.triggerNow();
      }
    } catch (e) {}
  };

  window.retryAgentFailedTask = async function (agentId, engineOverride) {
    const aid = agentId || activeDrawerAgentId;
    if (!aid || typeof OFFICE_AGENTS === "undefined" || !OFFICE_AGENTS[aid]) return;
    const a = OFFICE_AGENTS[aid];
    const title = String(a.task?.title || "").trim();
    if (!title || title.startsWith("待命中")) return;
    const eng = engineOverride || (document.getElementById("owdRetryEngineSel")?.value) || "auto";
    try {
      const r = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          map: "office",
          speaker_id: aid,
          target_id: aid,
          target_name: a.name,
          engine: eng,
          brand_id: window.__cosmosActiveBrandId || "",
          task_title: title,
          text: title,
          add_todo: false,
          run_local: true
        })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        if (d.run?.id && window.CosmosPoller) window.CosmosPoller.trackRun(d.run.id);
        if (typeof window.cosmosSyncRunsAndPoll === "function") await window.cosmosSyncRunsAndPoll();
        if (activeDrawerAgentId === aid) renderOfficeWorkDrawer(aid);
      } else if (typeof sayRPG === "function") {
        sayRPG(`❌ 重新執行失敗：${d.error || "請確認引擎連線狀態"}`);
      }
    } catch (e) {}
  };

  window.sendFailedTaskToChat = function (agentId) {
    const aid = agentId || activeDrawerAgentId;
    if (!aid || typeof OFFICE_AGENTS === "undefined" || !OFFICE_AGENTS[aid]) return;
    const title = String(OFFICE_AGENTS[aid].task?.title || "").trim();
    if (typeof window.switchSpeaker === "function") window.switchSpeaker(aid);
    const inp = document.getElementById("rpgInput");
    if (inp && title && !title.startsWith("待命中")) {
      inp.value = title;
      flashRpgInput(inp);
    }
  };

  window.pickSkillFromDrawer = function (agentId, skillId) {
    if (typeof window.switchSpeaker === "function") window.switchSpeaker(agentId);
    const inp = document.getElementById("rpgInput");
    if (inp) {
      inp.value = `使用 ${skillId}：`;
      inp.focus();
    }
  };

  function init() {
    injectStyles();
    if (typeof window.openMemberProgress === "function" && !window.__workDrawerMemberWrapped) {
      origOpenMemberProgressFn = window.openMemberProgress;
      window.openMemberProgress = function (id) {
        if (typeof currentView !== "undefined" && currentView === "office" && typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[id]) {
          renderOfficeWorkDrawer(id);
          return;
        }
        return origOpenMemberProgressFn.apply(this, arguments);
      };
      window.__workDrawerMemberWrapped = true;
    }

    if (window.CosmosBus) {
      window.CosmosBus.on("view:change", ({ view }) => {
        if (view !== "office" && activeDrawerAgentId) window.closeOfficeWorkDrawer();
      });
      window.CosmosBus.on("approval:change", () => {
        if (activeDrawerAgentId) renderOfficeWorkDrawer(activeDrawerAgentId);
      });
      window.CosmosBus.on("runs:updated", ({ runs }) => {
        cachedAgentRuns = Array.isArray(runs) ? runs : [];
        if (activeDrawerAgentId && drawerTab === "overview") {
          renderAgentRunsBox(activeDrawerAgentId);
        }
      });
    }
  }

  init();
})();
