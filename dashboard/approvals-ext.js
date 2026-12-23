/*
 * Cosmos Office Security Gate 拍板白板 ＋ 檔案預覽擴充（approvals-ext.js）
 * - 在 01 OFFICE 左上角放置獨立的「📌 拍板白板」浮動面板（白板框＋點陣底紋＋便利貼待拍板卡），取代原本在地板上的 Security Gate 小標籤
 * - 白板上可直接點「📄 預覽」、「✅ 核准」、「❌ 退回」，也可一鍵開啟工作區／Obsidian 檔案預覽畫面
 * - 支援在 #approvalModal 內瀏覽並開啟設定的工作區與 Downloads 的檔案
 */
(function () {
  let workspaceFiles = [];
  let previewState = null; // { approvalId, title, path, content, ext, size, is_text }
  let modalViewMode = "text"; // "canvas" | "text"
  let boardCollapsed = localStorage.getItem("cosmos_approval_board_collapsed") === "1";

  const FALLBACK_DRAFTS = {
    ap1: {
      name: "範例合作回覆草稿.md",
      path: "HANDOFF.md",
      content: "主旨：Re: 品牌合作與內容企劃詢問\n\n您好，\n\n感謝聯繫！我們已初步看過貴品牌的調性與檔期需求，期待進一步交流合作細節。\n\n以下為初步配合方向與參考時程：\n1. 品牌策略切角共創 ＋ 社群內容企劃\n2. 預計可啟動時間：下週起\n\n歡迎回覆您方便的線上會議時段。"
    },
    ap2: {
      name: "後台報表匯出操作說明.md",
      path: "",
      content: "目標動作：登入合作後台 → 匯出本月成效 CSV 報表。\n風險等級：Level 2（需確認放行後才執行）。"
    }
  };

  const esc = (window.CosmosCore && window.CosmosCore.esc) || function (str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };

  function injectStyles() {
    if (document.getElementById("cosmosApprovalFileStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosApprovalFileStyle";
    style.textContent = `
      /* Hide old bottom Security Gate pill in 01 OFFICE since it now lives on the top-left whiteboard */
      #pillsLayer .sams-pill[data-pid="gate"] { display: none !important; }

      /* Top-Left Approval Whiteboard */
      .ap-whiteboard {
        position: absolute;
        top: 14px;
        left: 16px;
        width: 264px;
        max-height: calc(100% - 28px);
        z-index: 26;
        background-color: #ffffff;
        background-image: radial-gradient(#d8d5cc 1px, transparent 1px);
        background-size: 14px 14px;
        border: 3px solid #27272a;
        border-radius: 14px;
        box-shadow: 0 12px 28px rgba(0,0,0,0.12), inset 0 0 0 2px #f4f3ee;
        display: none;
        flex-direction: column;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif;
        transition: width 0.18s ease;
      }
      .ap-whiteboard.show { display: flex; }
      .ap-whiteboard.collapsed { width: auto; }
      .ap-whiteboard.dragging { transition: none; box-shadow: 0 18px 36px rgba(0,0,0,0.22); }
      .ap-wb-head {
        background: #27272a;
        color: #fafafa;
        padding: 7px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        user-select: none;
        cursor: grab;
      }
      .ap-wb-head:active { cursor: grabbing; }
      .ap-whiteboard.collapsed .ap-wb-label { display: none; }
      .ap-wb-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.04em;
        white-space: nowrap;
      }
      .ap-wb-count {
        font-size: 10.5px;
        font-weight: 800;
        padding: 1px 6px;
        border-radius: 999px;
        background: #ef4444;
        color: #fff;
      }
      .ap-wb-count.zero { background: #22c55e; }
      .ap-wb-hbtns { display: flex; gap: 4px; align-items: center; }
      .ap-wb-hbtn {
        cursor: pointer;
        border: 1px solid #52525b;
        background: #3f3f46;
        color: #fafafa;
        border-radius: 6px;
        padding: 2px 6px;
        font-size: 10.5px;
        font-weight: 700;
      }
      .ap-wb-hbtn:hover { background: #52525b; }
      .ap-wb-body {
        padding: 10px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .ap-whiteboard.collapsed .ap-wb-body,
      .ap-whiteboard.collapsed .ap-wb-tray { display: none; }
      .ap-sticky {
        background: #fefce8;
        border: 1.5px solid #d4c47a;
        border-left: 4px solid #ef4444;
        border-radius: 8px;
        padding: 8px 9px;
        box-shadow: 0 3px 8px rgba(0,0,0,0.06);
      }
      .ap-sticky-dept {
        font-size: 10px;
        font-weight: 800;
        color: #991b1b;
        margin-bottom: 2px;
      }
      .ap-sticky-title {
        font-size: 12px;
        font-weight: 800;
        color: #18181b;
        line-height: 1.35;
        margin-bottom: 4px;
      }
      .ap-sticky-desc {
        font-size: 10.5px;
        color: #52525b;
        line-height: 1.4;
        margin-bottom: 7px;
      }
      .ap-sticky-acts {
        display: flex;
        gap: 4px;
        flex-wrap: wrap;
      }
      .ap-mini-btn {
        cursor: pointer;
        border: 1.5px solid #18181b;
        background: #fff;
        color: #18181b;
        border-radius: 6px;
        padding: 2px 7px;
        font-size: 10.5px;
        font-weight: 800;
      }
      .ap-mini-btn.ok { background: #18181b; color: #fff; }
      .ap-mini-btn:hover { opacity: 0.85; }
      .ap-wb-empty {
        text-align: center;
        padding: 12px 6px;
        color: #71717a;
        font-size: 11.5px;
        line-height: 1.5;
      }
      .ap-wb-tray {
        background: #e4e2da;
        border-top: 2px solid #c7c4ba;
        padding: 5px 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .ap-marker-bars {
        display: flex;
        gap: 4px;
        align-items: center;
      }
      .ap-marker {
        width: 18px;
        height: 4px;
        border-radius: 2px;
      }

      /* Approval File Viewer Modal Styles */
      .ap-file-bar {
        display: flex;
        gap: 6px;
        align-items: center;
        flex-wrap: wrap;
        padding: 8px 10px;
        border: 2px solid #111;
        background: #f5f4f0;
        margin-bottom: 12px;
      }
      .ap-file-select {
        flex: 1;
        min-width: 180px;
        border: 2px solid #111;
        background: #fff;
        padding: 4px 7px;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 700;
      }
      .ap-preview-box {
        border: 2px solid #111;
        background: #fafafa;
        padding: 12px;
        max-height: 46vh;
        overflow-y: auto;
        font-size: 12px;
        line-height: 1.65;
        white-space: pre-wrap;
        word-break: break-word;
        margin-bottom: 12px;
      }
      textarea.ap-editor {
        width: 100%;
        min-height: 290px;
        height: 36vh;
        resize: vertical;
        font-family: "Courier New", "PingFang TC", "Noto Sans TC", monospace;
        color: #111;
        outline: none;
        background: #fff;
      }
      textarea.ap-editor:focus {
        background: #fffef5;
        box-shadow: inset 0 0 0 1px #ca8a04;
      }
      .ap-preview-meta {
        font-size: 11px;
        color: #555;
        margin-bottom: 8px;
        padding: 6px 9px;
        background: #fef9c3;
        border: 1.5px solid #111;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      /* Side-by-Side Document Viewer Panel next to #memberModalContent */
      .member-dual-wrap {
        display: flex;
        gap: 16px;
        align-items: flex-start;
        justify-content: center;
        max-width: 96vw;
        width: auto;
      }
      .member-dual-wrap > #memberModalContent {
        width: 560px;
        max-width: 92vw;
        flex-shrink: 0;
      }
      .member-side-panel {
        width: 540px;
        max-width: 46vw;
        max-height: 84vh;
        overflow-y: auto;
        display: none;
        flex-shrink: 0;
      }
      .member-side-panel.open { display: block; }
      @media (max-width: 980px) {
        .member-dual-wrap { flex-direction: column; align-items: center; }
        .member-side-panel { width: 560px; max-width: 92vw; }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureWhiteboard() {
    injectStyles();
    const stage = document.getElementById("spatialStage");
    if (!stage) return null;
    let wb = document.getElementById("approvalWhiteboard");
    if (!wb) {
      wb = document.createElement("aside");
      wb.id = "approvalWhiteboard";
      wb.className = "ap-whiteboard";
      try {
        const savedPos = JSON.parse(localStorage.getItem("cosmos_approval_board_pos") || "null");
        if (savedPos && typeof savedPos.left === "number" && typeof savedPos.top === "number") {
          wb.style.left = savedPos.left + "px";
          wb.style.top = savedPos.top + "px";
        }
      } catch (e) {}
      stage.appendChild(wb);
      bindWhiteboardDrag(wb, stage);
    }
    return wb;
  }

  function bindWhiteboardDrag(wb, stage) {
    if (wb.__dragBound) return;
    wb.__dragBound = true;
    let dragging = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;

    wb.addEventListener("pointerdown", (e) => {
      const head = e.target.closest(".ap-wb-head");
      if (!head || e.target.closest("button")) return;
      dragging = true;
      wb.classList.add("dragging");
      const wbRect = wb.getBoundingClientRect();
      const stRect = stage.getBoundingClientRect();
      origLeft = wbRect.left - stRect.left;
      origTop = wbRect.top - stRect.top;
      startX = e.clientX;
      startY = e.clientY;
      e.preventDefault();
    });

    window.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const stRect = stage.getBoundingClientRect();
      const maxLeft = Math.max(8, stRect.width - wb.offsetWidth - 8);
      const maxTop = Math.max(8, stRect.height - wb.offsetHeight - 8);
      const nextLeft = Math.min(maxLeft, Math.max(8, Math.round(origLeft + (e.clientX - startX))));
      const nextTop = Math.min(maxTop, Math.max(8, Math.round(origTop + (e.clientY - startY))));
      wb.style.left = nextLeft + "px";
      wb.style.top = nextTop + "px";
    });

    window.addEventListener("pointerup", () => {
      if (!dragging) return;
      dragging = false;
      wb.classList.remove("dragging");
      const left = parseInt(wb.style.left, 10);
      const top = parseInt(wb.style.top, 10);
      if (!isNaN(left) && !isNaN(top)) {
        try { localStorage.setItem("cosmos_approval_board_pos", JSON.stringify({ left, top })); } catch (e) {}
      }
    });
  }

  window.toggleApprovalWhiteboard = function () {
    boardCollapsed = !boardCollapsed;
    localStorage.setItem("cosmos_approval_board_collapsed", boardCollapsed ? "1" : "0");
    renderWhiteboard();
  };

  window.openApprovalFileFromBoard = async function (approvalId) {
    await loadWorkspaceFiles();
    const m = document.getElementById("approvalModal");
    if (m) m.classList.add("open");
    openApprovalFilePreview(approvalId);
  };

  window.addQuickApprovalFromBoard = function () {
    const title = prompt("輸入要貼上待確認白板的事項（例如：確認報價單 PDF）：");
    if (!title || !title.trim()) return;
    if (typeof approvals !== "undefined") {
      approvals.unshift({
        id: "ap_" + Date.now(),
        dept: "總控室・Founder",
        title: title.trim(),
        desc: "手動釘選於待確認白板，點預覽可開啟相關檔案。"
      });
      renderWhiteboard();
      if (typeof renderHub === "function" && currentView === "hub") renderHub();
      window.CosmosState.save({ approvals });
    }
  };

  function renderWhiteboard() {
    const wb = ensureWhiteboard();
    if (!wb) return;
    const isOffice = typeof currentView !== "undefined" && currentView === "office";
    wb.classList.toggle("show", isOffice);
    wb.classList.toggle("collapsed", boardCollapsed);
    if (!isOffice) return;

    const list = typeof approvals !== "undefined" ? approvals : [];
    const cardsHTML = list.length === 0
      ? `<div class="ap-wb-empty">✨ 目前沒有待你確認事項<br/><span style="font-size:10.5px;">可點上方「📂」隨時預覽工作區檔案</span></div>`
      : list.map(a => `
          <div class="ap-sticky">
            <div class="ap-sticky-dept">📌 ${esc(a.dept)}</div>
            <div class="ap-sticky-title">${esc(a.title)}</div>
            <div class="ap-sticky-desc">${esc(a.desc)}</div>
            <div class="ap-sticky-acts">
              <button class="ap-mini-btn" onclick="openApprovalFileFromBoard('${esc(a.id)}')">📄 閱覽</button>
              <button class="ap-mini-btn ok" onclick="decideApproval('${esc(a.id)}', true)">✅ 確認</button>
              <button class="ap-mini-btn" onclick="decideApproval('${esc(a.id)}', false)">❌ 退回</button>
            </div>
          </div>
        `).join("");

    wb.innerHTML = `
      <div class="ap-wb-head" title="拖曳此標題列可自由移動白板位置">
        <div class="ap-wb-title">
          <span>📌<span class="ap-wb-label"> 待你確認</span></span>
          <span class="ap-wb-count ${list.length === 0 ? "zero" : ""}" title="待你確認事項數量">${list.length}</span>
        </div>
        <div class="ap-wb-hbtns">
          <button class="ap-wb-hbtn" onclick="openModal('approvalModal')" title="開啟完整審批與檔案預覽視窗">📂<span class="ap-wb-label"> 開檔</span></button>
          <button class="ap-wb-hbtn" onclick="toggleApprovalWhiteboard()" title="${boardCollapsed ? "展開白板" : "收起白板"}">${boardCollapsed ? "▾" : "—"}</button>
        </div>
      </div>
      <div class="ap-wb-body">${cardsHTML}</div>
      <div class="ap-wb-tray">
        <div class="ap-marker-bars" title="白板筆槽">
          <span class="ap-marker" style="background:#ef4444;"></span>
          <span class="ap-marker" style="background:#3b82f6;"></span>
          <span class="ap-marker" style="background:#18181b;"></span>
        </div>
        <button class="ap-mini-btn" style="font-size:10px;padding:1px 6px;" onclick="addQuickApprovalFromBoard()">＋ 釘便利貼</button>
      </div>
    `;
  }

  async function loadWorkspaceFiles() {
    try {
      const r = await fetch("/api/files/list", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        workspaceFiles = Array.isArray(d.files) ? d.files : [];
      }
    } catch (e) {}
  }

  window.openApprovalFilePreview = async function (approvalId, customPath) {
    const ap = (typeof approvals !== "undefined" ? approvals : []).find(x => x.id === approvalId);
    const targetPath = customPath || (ap && ap.file_path) || "";

    if (targetPath) {
      try {
        const r = await fetch(`/api/file?path=${encodeURIComponent(targetPath)}`, { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          previewState = {
            approvalId: approvalId || null,
            title: ap ? `${ap.dept} · ${ap.title}` : d.name,
            name: d.name,
            path: d.path,
            content: d.content,
            ext: d.ext,
            size: d.size
          };
          modalViewMode = /sop/i.test(`${d.name || ""} ${d.path || ""}`) ? "canvas" : "text";
          renderApprovalModal();
          return;
        }
      } catch (e) {}
    }

    const fb = FALLBACK_DRAFTS[approvalId];
    previewState = {
      approvalId: approvalId || null,
      title: ap ? `${ap.dept} · ${ap.title}` : "檔案預覽",
      name: fb ? fb.name : (ap ? ap.title : "草稿內容"),
      path: targetPath || (fb ? fb.path : ""),
      content: fb ? fb.content : (ap ? `${ap.title}\n\n${ap.desc}` : "請從上方選單選擇要開啟的工作區檔案。"),
      ext: ".md",
      size: 0
    };
    renderApprovalModal();
  };

  window.openSelectedWorkspaceFile = function () {
    const sel = document.getElementById("apWorkspaceFileSel");
    const pathInp = document.getElementById("apCustomPathInp");
    const chosen = (pathInp && pathInp.value.trim()) || (sel && sel.value) || "";
    if (!chosen) return;
    openApprovalFilePreview(null, chosen);
  };

  window.openNativeFileApp = async function (filePath, reveal) {
    if (!filePath) return;
    try {
      const r = await fetch("/api/file/open", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: filePath, reveal: !!reveal })
      });
      const d = await r.json();
      if (!r.ok && typeof sayRPG === "function") {
        sayRPG("❌ 開啟失敗：" + (d.error || "無法開啟檔案"));
      }
    } catch (e) {
      if (typeof sayRPG === "function") sayRPG("❌ 無法連線本機伺服器開啟檔案。");
    }
  };

  window.backToApprovalList = function () {
    previewState = null;
    modalViewMode = "text";
    document.querySelector("#approvalModal .modal-box")?.classList.remove("canvas-wide");
    renderApprovalModal();
  };

  window.setApModalViewMode = function (mode) {
    const ed = document.getElementById("apModalEditor");
    if (ed && previewState) previewState.content = ed.value;
    modalViewMode = mode === "canvas" ? "canvas" : "text";
    renderApprovalModal();
  };

  function renderApprovalModal() {
    injectStyles();
    const box = document.getElementById("approvalListBox");
    if (!box) return;

    const modalBox = document.querySelector("#approvalModal .modal-box");
    const modalHeader = document.querySelector("#approvalModal .modal-box h3 span");
    if (previewState) {
      const isCanvas = modalViewMode === "canvas" && typeof window.mountCosmosNodeCanvas === "function";
      if (modalBox) modalBox.classList.toggle("canvas-wide", isCanvas);
      if (modalHeader) modalHeader.textContent = isCanvas ? "🧩 節點拖拉圖文流程畫布" : "📄 檔案預覽與審批畫面";
      const approveBtns = previewState.approvalId ? `
        <button class="btn-px dark" onclick="decideApproval('${esc(previewState.approvalId)}', true); backToApprovalList();">✅ 核准並放行</button>
        <button class="btn-px" onclick="decideApproval('${esc(previewState.approvalId)}', false); backToApprovalList();">❌ 退回</button>
      ` : "";

      const modeToggleBtns = typeof window.mountCosmosNodeCanvas === "function" ? `
        <button class="btn-px ${isCanvas ? "dark" : ""}" style="font-size:11px;" onclick="setApModalViewMode('canvas')">🧩 節點拖拉圖文</button>
        <button class="btn-px ${!isCanvas ? "dark" : ""}" style="font-size:11px;" onclick="setApModalViewMode('text')">✏️ Markdown 純文字</button>
      ` : "";

      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;flex-shrink:0;">
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button class="btn-px" onclick="backToApprovalList()">← 返回清單</button>
            ${modeToggleBtns}
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${previewState.path ? `<button class="btn-px" onclick="openNativeFileApp('${esc(previewState.path)}', false)">🖥️ 本機開啟</button>` : ""}
            ${previewState.path ? `<button class="btn-px" onclick="openNativeFileApp('${esc(previewState.path)}', true)">📁 Finder</button>` : ""}
          </div>
        </div>
        <div class="ap-preview-meta" style="flex-shrink:0;">
          <div>
            <strong>${esc(previewState.name)}</strong>
            ${previewState.path ? `<div style="font-size:10px;color:#666;margin-top:2px;">${esc(previewState.path)}</div>` : ""}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span id="apModalSaveStatus" style="font-size:11px;color:#555;font-weight:700;">${isCanvas ? "🧩 拖拉節點自動記住位置，點「同步寫回文件」可存檔" : "✏️ 可直接編輯（Cmd+S 儲存）"}</span>
            ${!isCanvas ? `<button class="btn-px dark" style="font-size:11px;" onclick="saveEditableDoc('modal')">💾 儲存修改</button>` : ""}
          </div>
        </div>
        ${isCanvas
          ? `<div id="apNodeCanvasHost" style="flex:1;min-height:460px;display:flex;flex-direction:column;"></div>`
          : `<textarea id="apModalEditor" class="ap-preview-box ap-editor" oninput="markDocDirty('modal')" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();saveEditableDoc('modal');}">${esc(previewState.content)}</textarea>`
        }
        ${approveBtns ? `<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:8px;flex-shrink:0;">${approveBtns}</div>` : ""}
      `;

      if (isCanvas) {
        const host = document.getElementById("apNodeCanvasHost");
        window.mountCosmosNodeCanvas(host, {
          fileKey: previewState.path || previewState.name || "ap_modal",
          content: previewState.content,
          getLatestContent: () => previewState.content,
          onSyncMarkdown: (newMd) => {
            previewState.content = newMd;
          },
          onSaveFile: async (newMd) => {
            previewState.content = newMd;
            const stEl = document.getElementById("apModalSaveStatus");
            if (stEl) { stEl.textContent = "⏳ 同步寫回磁碟中..."; stEl.style.color = "#555"; }
            try {
              const r = await fetch("/api/file/save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  path: previewState.path || "",
                  content: newMd,
                  approval_id: previewState.approvalId || ""
                })
              });
              const d = await r.json();
              if (r.ok && d.ok && stEl) {
                stEl.textContent = `✅ 已同步寫回並存檔（${d.saved_at || "剛才"}）`;
                stEl.style.color = "#15803d";
              } else if (stEl) {
                stEl.textContent = `❌ 寫回失敗：${d.error || "請檢查伺服器"}`;
                stEl.style.color = "#dc2626";
              }
            } catch (e) {
              if (stEl) { stEl.textContent = "⚠️ 無法連線本機伺服器"; stEl.style.color = "#ca8a04"; }
            }
          }
        });
      }
      return;
    }

    if (modalBox) modalBox.classList.remove("canvas-wide");

    if (modalHeader) modalHeader.textContent = "🔴 SECURITY GATE · 待你確認事項";
    const fileOpts = workspaceFiles.map(f => `<option value="${esc(f.path)}">[${esc(f.tag)}] ${esc(f.rel)}</option>`).join("");
    const pickerHTML = `
      <div class="ap-file-bar">
        <span style="font-size:11.5px;font-weight:800;">📂 開啟檔案：</span>
        <select id="apWorkspaceFileSel" class="ap-file-select">
          <option value="">-- 選擇工作區 / Obsidian 檔案 --</option>
          ${fileOpts}
        </select>
        <button class="btn-px dark" onclick="openSelectedWorkspaceFile()">開啟預覽 ▶</button>
      </div>
      <div style="display:flex;gap:6px;margin-bottom:12px;">
        <input id="apCustomPathInp" type="text" placeholder="或直接貼上檔案路徑（如：HANDOFF.md 或 Obsidian Vault/...）" style="flex:1;border:2px solid #111;padding:4px 8px;font-size:11.5px;font-family:inherit;" />
        <button class="btn-px" onclick="openSelectedWorkspaceFile()">讀取</button>
      </div>
    `;

    const list = typeof approvals !== "undefined" ? approvals : [];
    const itemsHTML = list.length === 0
      ? `<p style="font-size:13px;padding:8px 2px;">✅ 目前沒有待你確認的高風險動作！上方仍可隨時開啟工作區檔案預覽。</p>`
      : list.map(a => `
          <div class="step-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <div style="flex:1;min-width:220px;">
              <div>${esc(a.dept)} · ${esc(a.title)}</div>
              <div style="font-size:11px;color:#555;margin-top:2px;">${esc(a.desc)}</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn-px" onclick="openApprovalFilePreview('${esc(a.id)}')">📄 預覽檔案</button>
              <button class="btn-px dark" onclick="decideApproval('${esc(a.id)}', true)">✅ 核准</button>
              <button class="btn-px" onclick="decideApproval('${esc(a.id)}', false)">❌ 退回</button>
            </div>
          </div>
        `).join("");

    box.innerHTML = pickerHTML + itemsHTML;
  }

  // Subscribe to CosmosBus events so the top-left whiteboard & approval modal always stay in sync
  if (window.CosmosBus) {
    window.CosmosBus.on("modal:open", async ({ id }) => {
      if (id === "approvalModal") {
        previewState = null;
        renderApprovalModal();
        await loadWorkspaceFiles();
        renderApprovalModal();
      }
    });
    window.CosmosBus.on("approval:change", () => {
      renderWhiteboard();
    });
    window.CosmosBus.on("view:change", () => {
      renderWhiteboard();
    });
  }

  // ================= SIDE-BY-SIDE DOCUMENT PANEL NEXT TO #memberModalContent =================
  let sidePanelState = { mode: "doc", agentId: null, approvalId: null, name: "", path: "", content: "", size: 0 };

  function ensureMemberSidePanel() {
    injectStyles();
    const backdrop = document.getElementById("memberModal");
    const leftBox = document.getElementById("memberModalContent");
    if (!backdrop || !leftBox) return null;

    let wrap = backdrop.querySelector(".member-dual-wrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "member-dual-wrap";
      backdrop.insertBefore(wrap, leftBox);
      wrap.appendChild(leftBox);
    }
    let rightBox = document.getElementById("memberSidePanel");
    if (!rightBox) {
      rightBox = document.createElement("div");
      rightBox.id = "memberSidePanel";
      rightBox.className = "modal-box member-side-panel";
      wrap.appendChild(rightBox);
    }
    return rightBox;
  }

  window.closeMemberSidePanel = function () {
    const panel = document.getElementById("memberSidePanel");
    if (panel) panel.classList.remove("open");
  };

  window.loadSidePanelFile = async function (customPath, approvalId) {
    const ap = (typeof approvals !== "undefined" ? approvals : []).find(x => x.id === approvalId);
    const targetPath = customPath || (ap && ap.file_path) || "";
    sidePanelState.mode = "doc";
    sidePanelState.approvalId = approvalId || null;

    if (targetPath) {
      try {
        const r = await fetch(`/api/file?path=${encodeURIComponent(targetPath)}`, { cache: "no-store" });
        if (r.ok) {
          const d = await r.json();
          sidePanelState.name = d.name;
          sidePanelState.path = d.path;
          sidePanelState.content = d.content;
          sidePanelState.size = d.size || 0;
          renderMemberSidePanel();
          return;
        }
      } catch (e) {}
    }

    const fb = FALLBACK_DRAFTS[approvalId];
    sidePanelState.name = fb ? fb.name : (ap ? ap.title : "工作區文件預覽");
    sidePanelState.path = targetPath || (fb ? fb.path : "");
    sidePanelState.content = fb ? fb.content : (ap ? `${ap.title}\n\n${ap.desc}` : "請從上方下拉選單選擇要閱覽的工作區／Obsidian 檔案。");
    sidePanelState.size = 0;
    renderMemberSidePanel();
  };

  window.pickSidePanelFile = function () {
    const sel = document.getElementById("sideFileSel");
    const inp = document.getElementById("sidePathInp");
    const chosen = (inp && inp.value.trim()) || (sel && sel.value) || "";
    if (!chosen) return;
    loadSidePanelFile(chosen, null);
  };

  function renderMemberSidePanel() {
    const panel = ensureMemberSidePanel();
    if (!panel) return;
    panel.classList.add("open");

    const list = typeof approvals !== "undefined" ? approvals : [];
    const fileOpts = workspaceFiles.map(f => `<option value="${esc(f.path)}" ${f.path === sidePanelState.path ? "selected" : ""}>[${esc(f.tag)}] ${esc(f.rel)}</option>`).join("");

    let bodyHTML = "";
    if (sidePanelState.mode === "pending") {
      const rows = list.length === 0
        ? `<p style="font-size:12.5px;padding:10px 2px;color:#555;">✅ 目前沒有待你確認的細項！可切到上方「📄 閱覽文件」瀏覽工作區檔案。</p>`
        : list.map(a => `
            <div class="step-row" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <div style="flex:1;min-width:180px;">
                <div>${esc(a.dept)} · ${esc(a.title)}</div>
                <div style="font-size:11px;color:#555;margin-top:2px;">${esc(a.desc)}</div>
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <button class="btn-px" onclick="loadSidePanelFile('', '${esc(a.id)}')">📄 閱覽</button>
                <button class="btn-px dark" onclick="decideApproval('${esc(a.id)}', true); renderMemberSidePanel();">✅ 確認</button>
                <button class="btn-px" onclick="decideApproval('${esc(a.id)}', false); renderMemberSidePanel();">❌ 退回</button>
              </div>
            </div>
          `).join("");
      bodyHTML = rows;
    } else {
      const approveBtns = sidePanelState.approvalId ? `
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px;">
          <button class="btn-px dark" onclick="decideApproval('${esc(sidePanelState.approvalId)}', true); sidePanelState.approvalId=null; renderMemberSidePanel();">✅ 確認並放行</button>
          <button class="btn-px" onclick="decideApproval('${esc(sidePanelState.approvalId)}', false); sidePanelState.approvalId=null; renderMemberSidePanel();">❌ 退回</button>
        </div>
      ` : "";

      bodyHTML = `
        <div class="ap-file-bar">
          <select id="sideFileSel" class="ap-file-select" onchange="pickSidePanelFile()">
            <option value="">-- 切換工作區 / Obsidian 檔案 --</option>
            ${fileOpts}
          </select>
          ${sidePanelState.path ? `<button class="btn-px" onclick="openNativeFileApp('${esc(sidePanelState.path)}', false)" title="用 macOS 預設 App 開啟">🖥️</button>` : ""}
          ${sidePanelState.path ? `<button class="btn-px" onclick="openNativeFileApp('${esc(sidePanelState.path)}', true)" title="在 Finder 顯示">📁</button>` : ""}
        </div>
        <div style="display:flex;gap:6px;margin-bottom:10px;">
          <input id="sidePathInp" type="text" placeholder="或貼上路徑（如：HANDOFF.md）" style="flex:1;border:2px solid #111;padding:4px 7px;font-size:11px;font-family:inherit;" />
          <button class="btn-px" style="font-size:11px;" onclick="pickSidePanelFile()">讀取</button>
        </div>
        <div class="ap-preview-meta">
          <div>
            <strong>${esc(sidePanelState.name || "文件預覽")}</strong>
            ${sidePanelState.path ? `<div style="font-size:10px;color:#666;margin-top:2px;">${esc(sidePanelState.path)}</div>` : ""}
          </div>
          <span>${sidePanelState.size ? `${(sidePanelState.size / 1024).toFixed(1)} KB` : "草稿檢視"}</span>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
          <span id="sideSaveStatus" style="font-size:11px;color:#555;font-weight:700;">✏️ 可直接編輯（Cmd+S 儲存）</span>
          <button class="btn-px dark" style="font-size:11px;" onclick="saveEditableDoc('side')">💾 儲存修改</button>
        </div>
        <textarea id="sideDocEditor" class="ap-preview-box ap-editor" oninput="markDocDirty('side')" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();saveEditableDoc('side');}">${esc(sidePanelState.content)}</textarea>
        ${approveBtns}
      `;
    }

    panel.innerHTML = `
      <h3>
        <span>${sidePanelState.mode === "pending" ? "📋 待你確認細項" : "📄 閱覽文件"}</span>
        <button class="btn-px" onclick="closeMemberSidePanel()">關閉 ✕</button>
      </h3>
      <div style="display:flex;gap:6px;margin-bottom:12px;">
        <button class="btn-px ${sidePanelState.mode === "doc" ? "dark" : ""}" style="font-size:11px;" onclick="openMemberSidePanel('${esc(sidePanelState.agentId || "")}', 'doc')">📄 閱覽文件</button>
        <button class="btn-px ${sidePanelState.mode === "pending" ? "dark" : ""}" style="font-size:11px;" onclick="openMemberSidePanel('${esc(sidePanelState.agentId || "")}', 'pending')">📋 待確認細項 (${list.length})</button>
      </div>
      ${bodyHTML}
    `;
  }

  window.openMemberSidePanel = async function (agentId, mode) {
    sidePanelState.agentId = agentId || sidePanelState.agentId;
    sidePanelState.mode = mode || "doc";
    await loadWorkspaceFiles();
    if (sidePanelState.mode === "pending") {
      renderMemberSidePanel();
      return;
    }
    const list = typeof approvals !== "undefined" ? approvals : [];
    const nameMap = { cosmo: "Cosmo", polaris: "Polaris", orion: "Orion", lyra: "Lyra", vega: "Vega", aura: "Aura", nova: "Nova", juno: "Juno", atlas: "Atlas" };
    const kws = [nameMap[agentId] || agentId || ""];
    if (nameMap[agentId]) kws.push(CosmosCrew.short(agentId)); // items created before and after a rename
    const matched = list.find(a => kws.some(kw => (a.dept || "").includes(kw) || (a.title || "").includes(kw)));
    if (matched) {
      await loadSidePanelFile(matched.file_path || "", matched.id);
    } else if (agentId === "nora") {
      await loadSidePanelFile("", "ap1");
    } else if (agentId === "iris") {
      await loadSidePanelFile("", "ap2");
    } else if (workspaceFiles.length > 0) {
      await loadSidePanelFile(workspaceFiles[0].path, null);
    } else {
      await loadSidePanelFile("", null);
    }
  };

  window.markDocDirty = function (which) {
    const stEl = document.getElementById(which === "side" ? "sideSaveStatus" : "apModalSaveStatus");
    if (stEl) { stEl.textContent = "● 尚未儲存修改"; stEl.style.color = "#ca8a04"; }
  };

  window.saveEditableDoc = async function (which) {
    const isSide = which === "side";
    const ed = document.getElementById(isSide ? "sideDocEditor" : "apModalEditor");
    const stEl = document.getElementById(isSide ? "sideSaveStatus" : "apModalSaveStatus");
    if (!ed) return;
    const newText = ed.value;
    const target = isSide ? sidePanelState : previewState;
    if (!target) return;
    target.content = newText;

    // Keep fallback draft updated in memory too
    if (target.approvalId && FALLBACK_DRAFTS[target.approvalId]) {
      FALLBACK_DRAFTS[target.approvalId].content = newText;
    }
    if (stEl) { stEl.textContent = "⏳ 儲存中..."; stEl.style.color = "#555"; }

    try {
      const r = await fetch("/api/file/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: target.path || "",
          content: newText,
          approval_id: target.approvalId || ""
        })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        if (d.size) target.size = d.size;
        if (stEl) { stEl.textContent = `✅ 已儲存（${d.saved_at || "剛才"}）`; stEl.style.color = "#15803d"; }
      } else {
        if (stEl) { stEl.textContent = "❌ 儲存失敗：" + (d.error || "請確認已重啟 server.py"); stEl.style.color = "#dc2626"; }
      }
    } catch (e) {
      if (stEl) { stEl.textContent = "⚠️ 離線模式（僅暫存於本頁記憶體）"; stEl.style.color = "#ca8a04"; }
    }
  };

  window.openMemberDocPreview = function (agentId) {
    openMemberSidePanel(agentId, "doc");
  };

  // Reset side panel cleanly whenever memberModal / approvalModal is closed
  if (window.CosmosBus) {
    window.CosmosBus.on("modal:close", ({ id }) => {
      if (id === "memberModal") closeMemberSidePanel();
      if (id === "approvalModal") {
        document.querySelector("#approvalModal .modal-box")?.classList.remove("canvas-wide");
      }
    });
  }

  window.renderApprovals = renderApprovalModal;
  window.renderApprovalWhiteboard = renderWhiteboard;

  // Initial render (and re-render after async hub_state hydration settles)
  renderWhiteboard();
  setTimeout(renderWhiteboard, 600);
})();
