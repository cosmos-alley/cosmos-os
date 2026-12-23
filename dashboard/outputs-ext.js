/*
 * Cosmos OS 輸出文件總表分頁（outputs-ext.js）
 * - 頂部導覽列新增「輸出文件」Tab，集中列出所有 AI 產出、復盤記憶與已發布封存文件
 * - 支援即時搜尋、品牌篩選、同事篩選、待確認篩選
 * - 點擊任一列直接在同頁右側展開「排版預覽 / 編輯存檔（Cmd+S）/ 複製全文 / 存到 Obsidian / Finder 開啟 / 核准放行」
 */
(function () {
  let catalog = { total: 0, pending_count: 0, output_dir: "", brands: [], agents: [], outputs: [] };
  let filterGroup = "all"; // "all" | "pending" | "AI 產出" | "復盤記憶" | "已發布封存"
  let filterBrand = "all";
  let filterAgent = "all";
  let searchQuery = "";
  let selectedPath = "";
  let readerWide = false;
  let editingTitlePath = "";
  let editingTitleDraft = "";
  let readerState = {
    loading: false,
    item: null,
    content: "",
    viewMode: "preview", // "preview" | "edit"
    dirty: false,
    saveStatus: "✏️ 切到編輯模式可修改（Cmd+S 儲存）",
    saveColor: "#52525b"
  };

  const esc = (window.CosmosCore && window.CosmosCore.esc) || function (str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };
  const escJs = (window.CosmosCore && window.CosmosCore.escJs) || esc;

  const fmtSize = (window.CosmosCore && window.CosmosCore.fmtSize) || function (bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  };

  const renderMdPreview = (window.CosmosCore && window.CosmosCore.renderMarkdown)
    ? (mdText) => window.CosmosCore.renderMarkdown(mdText)
    : (mdText) => `<pre style="white-space:pre-wrap;">${esc(mdText)}</pre>`;

  function injectStyles() {
    if (document.getElementById("cosmosOutputsStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosOutputsStyle";
    style.textContent = `
      .outputs-page {
        height: 100%;
        display: flex;
        flex-direction: column;
        padding: 20px 26px 24px;
        gap: 14px;
        max-width: 1480px;
        margin: 0 auto;
        overflow: hidden;
      }
      .outputs-head {
        display: flex;
        justify-content: space-between;
        align-items: flex-end;
        gap: 12px;
        flex-wrap: wrap;
        flex-shrink: 0;
      }
      .outputs-toolbar {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        padding: 10px 14px;
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 14px;
        flex-shrink: 0;
      }
      .outputs-search {
        flex: 1 1 220px;
        min-width: 180px;
        border: 1.5px solid #d4d1c7;
        border-radius: 999px;
        padding: 6px 13px;
        font-size: 12.5px;
        background: #fbfaf7;
        outline: none;
      }
      .outputs-search:focus { border-color: #18181b; background: #fff; }
      .outputs-sel {
        border: 1.5px solid #d4d1c7;
        border-radius: 999px;
        padding: 5px 11px;
        font-size: 12px;
        font-weight: 700;
        background: #fff;
        color: #18181b;
      }
      .outputs-split {
        flex: 1;
        min-height: 0;
        display: grid;
        grid-template-columns: 1fr;
        gap: 16px;
      }
      .outputs-split.has-reader {
        grid-template-columns: 0.92fr 1.08fr;
      }
      .outputs-split.reader-wide {
        grid-template-columns: 0fr 1fr;
        gap: 0;
      }
      .outputs-split.reader-wide .outputs-list-card { display: none; }
      @media (max-width: 1020px) {
        .outputs-split.has-reader { grid-template-columns: 1fr; }
      }
      .outputs-list-card {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 18px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        min-height: 0;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.03);
      }
      .outputs-table-scroll {
        flex: 1;
        overflow-y: auto;
      }
      .outputs-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 12.5px;
      }
      .outputs-table th {
        position: sticky;
        top: 0;
        z-index: 2;
        background: #fbfaf7;
        border-bottom: 1px solid #e4e2da;
        text-align: left;
        padding: 10px 14px;
        font-size: 11px;
        font-weight: 800;
        color: #71717a;
        letter-spacing: 0.04em;
        white-space: nowrap;
      }
      .outputs-table td {
        padding: 11px 14px;
        border-bottom: 1px solid #f0eee7;
        vertical-align: top;
      }
      .outputs-row {
        cursor: pointer;
        transition: background 0.12s ease;
      }
      .outputs-row:hover { background: #fbfaf7; }
      .outputs-row.selected { background: #fefce8; }
      .out-title-edit-btn {
        cursor: pointer;
        border: 1px solid transparent;
        background: transparent;
        color: #71717a;
        border-radius: 6px;
        padding: 1px 5px;
        font-size: 11px;
        opacity: 0.45;
        transition: all 0.14s ease;
      }
      .outputs-row:hover .out-title-edit-btn,
      .out-reader-head:hover .out-title-edit-btn,
      .out-title-edit-btn:hover {
        opacity: 1;
        border-color: #d4d1c7;
        background: #fff;
        color: #18181b;
      }
      .out-title-inline-wrap {
        display: flex;
        align-items: center;
        gap: 5px;
        width: 100%;
      }
      .out-title-inline-inp {
        flex: 1;
        min-width: 160px;
        border: 1.5px solid #18181b;
        border-radius: 8px;
        padding: 4px 8px;
        font-size: 12.5px;
        font-weight: 700;
        font-family: inherit;
        background: #fff;
        color: #18181b;
        outline: none;
      }
      .out-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 10.5px;
        font-weight: 800;
        padding: 2px 8px;
        border-radius: 999px;
        background: #f4f2ec;
        color: #3f3f46;
        white-space: nowrap;
      }
      .out-badge.pending { background: #fef08a; color: #854d0e; border: 1px solid #eab308; }
      .out-badge.brand { background: #eef2ff; color: #3730a3; }
      .out-badge.skill { background: #ecfdf5; color: #166534; }
      .out-preview-line {
        font-size: 11.5px;
        color: #71717a;
        margin-top: 3px;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        line-height: 1.45;
      }

      /* Right In-Page Reader & Editor Pane */
      .outputs-reader-card {
        background: #fff;
        border: 1.5px solid #18181b;
        border-radius: 18px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        min-height: 0;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.06);
      }
      .out-reader-head {
        padding: 13px 16px;
        background: #fbfaf7;
        border-bottom: 1px solid #e4e2da;
        display: flex;
        flex-direction: column;
        gap: 8px;
        flex-shrink: 0;
      }
      .out-reader-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 16px 20px;
      }
      .out-reader-md {
        font-size: 13.5px;
        line-height: 1.75;
        color: #18181b;
      }
      .out-reader-md h1 { font-size: 20px; font-weight: 800; margin: 0 0 10px; padding-bottom: 6px; border-bottom: 1.5px solid #eceae2; }
      .out-reader-md h2 { font-size: 16px; font-weight: 800; margin: 18px 0 8px; }
      .out-reader-md h3 { font-size: 14px; font-weight: 800; margin: 14px 0 6px; color: #3f3f46; }
      .out-reader-md p { margin: 0 0 9px; }
      .out-reader-md ul { margin: 0 0 10px; padding-left: 20px; }
      .out-reader-md li { margin-bottom: 4px; }
      .out-reader-md blockquote { margin: 8px 0 12px; padding: 8px 12px; border-left: 3px solid #ca8a04; background: #fefce8; border-radius: 0 8px 8px 0; color: #422006; font-size: 12.5px; }
      .out-reader-md code { background: #f4f3ee; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
      .out-reader-md table { width: 100%; border-collapse: collapse; margin: 10px 0 14px; font-size: 12.5px; }
      .out-reader-md th, .out-reader-md td { border: 1px solid #e4e2da; padding: 6px 9px; text-align: left; }
      .out-reader-md th { background: #f5f4f0; font-weight: 800; }
      .out-reader-editor {
        width: 100%;
        height: 100%;
        min-height: 360px;
        border: 1.5px solid #18181b;
        border-radius: 10px;
        padding: 14px 16px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, "PingFang TC", "Noto Sans TC", monospace;
        font-size: 12.5px;
        line-height: 1.7;
        resize: none;
        outline: none;
      }
      .out-reader-editor:focus {
        background: #fffef7;
        box-shadow: 0 0 0 3px rgba(202, 138, 4, 0.16);
      }
    `;
    document.head.appendChild(style);
  }

  function getFilteredOutputs() {
    const q = searchQuery.trim().toLowerCase();
    return (catalog.outputs || []).filter(it => {
      if (filterGroup === "pending" && !it.approval_id) return false;
      if (filterGroup !== "all" && filterGroup !== "pending" && it.group !== filterGroup) return false;
      if (filterBrand !== "all" && it.brand_name !== filterBrand) return false;
      if (filterAgent !== "all" && it.agent_name !== filterAgent) return false;
      if (!q) return true;
      return (
        String(it.title || "").toLowerCase().includes(q) ||
        String(it.filename || "").toLowerCase().includes(q) ||
        String(it.agent_name || "").toLowerCase().includes(q) ||
        String(it.brand_name || "").toLowerCase().includes(q) ||
        String(it.skill || "").toLowerCase().includes(q) ||
        String(it.preview || "").toLowerCase().includes(q)
      );
    });
  }

  async function fetchOutputsCatalog() {
    try {
      const r = await fetch("/api/outputs", { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      if (d && d.ok) {
        catalog = d;
        if (selectedPath) {
          const match = (catalog.outputs || []).find(x => x.path === selectedPath);
          if (match) readerState.item = match;
        }
        renderOutputsView();
      }
    } catch (e) {}
  }

  async function selectOutputFile(filePath) {
    const item = (catalog.outputs || []).find(x => x.path === filePath);
    if (!item) return;
    selectedPath = filePath;
    readerState.loading = true;
    readerState.item = item;
    readerState.dirty = false;
    readerState.saveStatus = "⏳ 讀取檔案內容中...";
    readerState.saveColor = "#52525b";
    renderOutputsView();

    try {
      const r = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`, { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        readerState.loading = false;
        readerState.content = d.content || "";
        readerState.saveStatus = "✏️ 切到編輯模式可直接修改（Cmd+S 儲存）";
        readerState.saveColor = "#52525b";
        renderOutputsView();
        return;
      }
    } catch (e) {}
    readerState.loading = false;
    readerState.content = "（無法讀取此檔案內容，請點上方「🖥️ 本機開啟」以預設 App 檢視。）";
    readerState.saveStatus = "⚠️ 無法在瀏覽器預覽此格式";
    readerState.saveColor = "#ca8a04";
    renderOutputsView();
  }

  window.openOutputInList = function (filePath) {
    selectOutputFile(filePath);
  };

  window.openOutputFromAnywhere = async function (filePath) {
    if (!filePath) return;
    if (typeof window.switchView === "function") window.switchView("outputs");
    if (!catalog.outputs || catalog.outputs.length === 0) {
      await fetchOutputsCatalog();
    }
    await selectOutputFile(filePath);
  };

  window.closeOutputReader = function () {
    selectedPath = "";
    readerWide = false;
    readerState.item = null;
    renderOutputsView();
  };

  window.toggleOutputReaderWide = function () {
    readerWide = !readerWide;
    renderOutputsView();
  };

  window.setOutputReaderMode = function (mode) {
    const ed = document.getElementById("outputsDocEditor");
    if (ed) readerState.content = ed.value;
    readerState.viewMode = (mode === "edit" || mode === "canvas") ? mode : "preview";
    renderOutputsView();
  };

  window.markOutputDocDirty = function () {
    const ed = document.getElementById("outputsDocEditor");
    if (ed) readerState.content = ed.value;
    readerState.dirty = true;
    readerState.saveStatus = "● 尚未儲存修改（Cmd+S 儲存）";
    readerState.saveColor = "#ca8a04";
    const el = document.getElementById("outputsSaveStatus");
    if (el) { el.textContent = readerState.saveStatus; el.style.color = readerState.saveColor; }
  };

  window.saveOutputDoc = async function () {
    if (!readerState.item) return;
    const ed = document.getElementById("outputsDocEditor");
    if (ed) readerState.content = ed.value;
    readerState.saveStatus = "⏳ 儲存中...";
    readerState.saveColor = "#52525b";
    const el = document.getElementById("outputsSaveStatus");
    if (el) { el.textContent = readerState.saveStatus; el.style.color = readerState.saveColor; }

    try {
      const r = await fetch("/api/file/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          path: readerState.item.path,
          content: readerState.content,
          approval_id: readerState.item.approval_id || ""
        })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        readerState.dirty = false;
        readerState.saveStatus = `✅ 已儲存（${d.saved_at || "剛才"}）`;
        readerState.saveColor = "#15803d";
      } else {
        readerState.saveStatus = `❌ 儲存失敗：${d.error || "請檢查伺服器"}`;
        readerState.saveColor = "#dc2626";
      }
    } catch (e) {
      readerState.saveStatus = "⚠️ 無法連線本機伺服器";
      readerState.saveColor = "#ca8a04";
    }
    const el2 = document.getElementById("outputsSaveStatus");
    if (el2) { el2.textContent = readerState.saveStatus; el2.style.color = readerState.saveColor; }
  };

  window.copyOutputContent = async function () {
    const ed = document.getElementById("outputsDocEditor");
    const txt = ed ? ed.value : readerState.content;
    try {
      await navigator.clipboard.writeText(txt || "");
      const btn = document.getElementById("outputsCopyBtn");
      if (btn) {
        const orig = btn.textContent;
        btn.textContent = "✅ 已複製";
        setTimeout(() => { btn.textContent = orig; }, 1400);
      }
    } catch (e) {}
  };

  window.exportOutputToObsidian = async function (filePath) {
    try {
      const r = await fetch("/api/sops/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: filePath, target: "obsidian" })
      });
      const d = await r.json();
      readerState.saveStatus = (r.ok && d.ok) ? `✅ ${d.message || "已存至 Obsidian"}` : `❌ ${d.error || "存檔失敗"}`;
      readerState.saveColor = (r.ok && d.ok) ? "#15803d" : "#dc2626";
      const el = document.getElementById("outputsSaveStatus");
      if (el) { el.textContent = readerState.saveStatus; el.style.color = readerState.saveColor; }
    } catch (e) {}
  };

  window.deleteOutputFile = async function (filePath, title) {
    if (!confirm(`確定要刪除這份輸出檔案嗎？\n\n《${title}》\n此動作無法復原。`)) return;
    try {
      const r = await fetch("/api/outputs/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: filePath })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        if (selectedPath === filePath) {
          selectedPath = "";
          readerState.item = null;
          readerWide = false;
        }
        await fetchOutputsCatalog();
      } else {
        alert(d.error || "無法刪除此檔案");
      }
    } catch (e) {
      alert("連線伺服器失敗");
    }
  };

  window.decideOutputApproval = async function (approvalId, approved) {
    if (typeof window.decideApproval === "function") {
      window.decideApproval(approvalId, approved);
    }
    setTimeout(() => fetchOutputsCatalog(), 120);
  };

  window.refreshOutputsView = fetchOutputsCatalog;

  function renderOutputsView() {
    injectStyles();
    const sec = document.getElementById("view-outputs");
    if (!sec) return;

    const list = getFilteredOutputs();
    const hasReader = Boolean(selectedPath && readerState.item);
    const activeElId = document.activeElement?.id;
    const activeSelStart = document.activeElement?.selectionStart;

    const groupCounts = {
      all: (catalog.outputs || []).length,
      pending: catalog.pending_count || 0,
      "AI 產出": (catalog.outputs || []).filter(x => x.group === "AI 產出").length,
      "復盤記憶": (catalog.outputs || []).filter(x => x.group === "復盤記憶").length,
      "已發布封存": (catalog.outputs || []).filter(x => x.group === "已發布封存").length
    };

    const brandOpts = `<option value="all">全部品牌 (${(catalog.brands || []).length})</option>` +
      (catalog.brands || []).map(b => `<option value="${esc(b)}" ${filterBrand === b ? "selected" : ""}>${esc(b)}</option>`).join("");
    const agentOpts = `<option value="all">全部同事 (${(catalog.agents || []).length})</option>` +
      (catalog.agents || []).map(a => `<option value="${esc(a)}" ${filterAgent === a ? "selected" : ""}>${esc(a)}</option>`).join("");

    const rowsHTML = list.length === 0
      ? `<tr><td colspan="5" style="text-align:center;padding:34px 16px;color:#71717a;">
           目前找不到符合條件的輸出文件。<br/><span style="font-size:11.5px;">在「宇宙辦公室」與同事討論並確認立項開跑後，所有產出的 Markdown 成品都會自動收錄在這裡！</span>
         </td></tr>`
      : list.map(it => {
          const isSel = it.path === selectedPath;
          const isEditingTitle = editingTitlePath === it.path;
          const canRename = [".md", ".txt", ".csv"].includes(String(it.ext || "").toLowerCase());
          const titleBlock = isEditingTitle
            ? `<div class="out-title-inline-wrap" onclick="event.stopPropagation();">
                 <input id="outTitleInlineInp" class="out-title-inline-inp" type="text" value="${esc(editingTitleDraft)}"
                   oninput="window.__setOutputTitleDraft(this.value)"
                   onkeydown="if(event.key==='Enter'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();saveOutputTitleRename('${escJs(it.path)}');}else if(event.key==='Escape'){event.preventDefault();cancelOutputTitleRename();}" />
                 <button type="button" class="btn-dark" style="padding:3px 9px;font-size:11px;border-radius:8px;" onclick="saveOutputTitleRename('${escJs(it.path)}')">✓</button>
                 <button type="button" class="ghost-btn" style="padding:3px 7px;font-size:11px;" onclick="cancelOutputTitleRename()">✕</button>
               </div>`
            : `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                 <strong style="font-size:13px;color:#18181b;${canRename ? "cursor:text;" : ""}" ${canRename ? `ondblclick="event.stopPropagation(); startOutputTitleRename('${escJs(it.path)}','${escJs(it.title)}')" title="雙擊或點右側 ✏️ 修改標題"` : ""}>${esc(it.title)}</strong>
                 ${canRename ? `<button type="button" class="out-title-edit-btn" onclick="event.stopPropagation(); startOutputTitleRename('${escJs(it.path)}','${escJs(it.title)}')" title="修改文件標題">✏️</button>` : ""}
                 ${it.approval_id ? `<span class="out-badge pending">🟡 待確認${it.pending_confirm_count ? ` (${it.pending_confirm_count})` : ""}</span>` : ""}
               </div>`;
          return `
            <tr class="outputs-row ${isSel ? "selected" : ""}" onclick="openOutputInList('${escJs(it.path)}')">
              <td style="min-width:220px;">
                ${titleBlock}
                <div style="font-size:11px;color:#71717a;margin-top:2px;font-family:ui-monospace,Menlo,monospace;">${esc(it.filename)}</div>
                ${it.preview && !hasReader ? `<div class="out-preview-line">${esc(it.preview)}</div>` : ""}
              </td>
              <td style="white-space:nowrap;">
                <div style="font-weight:700;color:#18181b;">${esc(it.agent_name)}</div>
                <div style="margin-top:4px;"><span class="out-badge brand">${esc(it.brand_name)}</span></div>
              </td>
              <td>
                <div style="font-size:11.5px;font-weight:700;color:#3f3f46;">${esc(it.engine || it.group)}</div>
                ${it.skill ? `<div style="margin-top:4px;"><span class="out-badge skill">${esc(it.skill)}</span></div>` : ""}
                ${it.sop_id ? `<div style="margin-top:4px;"><span class="out-badge">${esc(it.sop_id.startsWith("my-") ? "我的 SOP" : it.sop_id.toUpperCase())}</span></div>` : ""}
              </td>
              <td style="white-space:nowrap;color:#52525b;font-size:11.5px;">
                <div>${esc(it.updated_at)}</div>
                <div style="color:#71717a;margin-top:2px;">${fmtSize(it.size)} · ${esc(it.ext)}</div>
              </td>
              <td style="white-space:nowrap;" onclick="event.stopPropagation();">
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  <button type="button" class="ghost-btn" style="padding:3px 9px;font-size:11px;" onclick="openOutputInList('${escJs(it.path)}')">👁️ 閱覽</button>
                  <button type="button" class="ghost-btn" style="padding:3px 7px;font-size:11px;" onclick="openNativeFileApp('${escJs(it.path)}', true)" title="在 Finder 顯示">📁</button>
                </div>
              </td>
            </tr>
          `;
        }).join("");

    let readerHTML = "";
    if (hasReader) {
      const it = readerState.item;
      const readerEditingTitle = readerWide && editingTitlePath === it.path;
      const canRenameReader = [".md", ".txt", ".csv"].includes(String(it.ext || "").toLowerCase());
      const readerTitleBlock = readerEditingTitle
        ? `<div class="out-title-inline-wrap">
             <input id="outTitleInlineInp" class="out-title-inline-inp" style="font-size:14px;" type="text" value="${esc(editingTitleDraft)}"
               oninput="window.__setOutputTitleDraft(this.value)"
               onkeydown="if(event.key==='Enter'&&!event.isComposing&&event.keyCode!==229){event.preventDefault();saveOutputTitleRename('${escJs(it.path)}');}else if(event.key==='Escape'){event.preventDefault();cancelOutputTitleRename();}" />
             <button type="button" class="btn-dark" style="padding:4px 10px;font-size:11px;border-radius:8px;" onclick="saveOutputTitleRename('${escJs(it.path)}')">✓ 儲存</button>
             <button type="button" class="ghost-btn" style="padding:4px 8px;font-size:11px;" onclick="cancelOutputTitleRename()">✕</button>
           </div>`
        : `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
             <strong style="font-size:15.5px;color:#18181b;${canRenameReader ? "cursor:text;" : ""}" ${canRenameReader ? `ondblclick="startOutputTitleRename('${escJs(it.path)}','${escJs(it.title)}')" title="雙擊或點右側 ✏️ 修改標題"` : ""}>${esc(it.title)}</strong>
             ${canRenameReader ? `<button type="button" class="out-title-edit-btn" onclick="startOutputTitleRename('${escJs(it.path)}','${escJs(it.title)}')" title="修改文件標題">✏️</button>` : ""}
             ${it.approval_id ? `<span class="out-badge pending">🟡 待你確認</span>` : ""}
           </div>`;
      const bodyContent = readerState.loading
        ? `<div style="color:#71717a;font-size:13px;padding:12px 0;">⏳ 讀取檔案內容中...</div>`
        : (readerState.viewMode === "edit"
            ? `<textarea id="outputsDocEditor" class="out-reader-editor" oninput="markOutputDocDirty()" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();saveOutputDoc();}">${esc(readerState.content)}</textarea>`
            : (readerState.viewMode === "canvas"
                ? `<div id="outputsNodeCanvasHost" style="height:100%;min-height:460px;display:flex;flex-direction:column;"></div>`
                : `<div class="out-reader-md">${renderMdPreview(readerState.content)}</div>`));

      readerHTML = `
        <aside class="outputs-reader-card">
          <div class="out-reader-head">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
              <div style="min-width:0;flex:1;">
                ${readerTitleBlock}
                <div style="font-size:11px;color:#71717a;margin-top:3px;word-break:break-all;">
                  ${esc(it.agent_name)} · ${esc(it.brand_name)} · ${esc(it.updated_at)} · ${fmtSize(it.size)}
                </div>
              </div>
              <div style="display:flex;gap:5px;flex-shrink:0;">
                <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:11px;" onclick="toggleOutputReaderWide()" title="切換全寬閱讀">${readerWide ? "⤡ 恢復雙欄" : "⤢ 全寬閱讀"}</button>
                <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:11px;" onclick="closeOutputReader()">✕</button>
              </div>
            </div>

            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
                <div class="owd-tabs-seg" style="padding:2px;">
                  <button type="button" class="owd-tab-btn ${readerState.viewMode === "preview" ? "active" : ""}" style="padding:3px 9px;font-size:11px;" onclick="setOutputReaderMode('preview')">👁️ 排版預覽</button>
                  <button type="button" class="owd-tab-btn ${readerState.viewMode === "canvas" ? "active" : ""}" style="padding:3px 9px;font-size:11px;" onclick="setOutputReaderMode('canvas')">🧩 節點圖文</button>
                  <button type="button" class="owd-tab-btn ${readerState.viewMode === "edit" ? "active" : ""}" style="padding:3px 9px;font-size:11px;" onclick="setOutputReaderMode('edit')">✏️ 編輯</button>
                </div>
                ${readerState.viewMode === "edit" ? `<button type="button" class="btn-dark" style="padding:4px 10px;font-size:11px;border-radius:999px;" onclick="saveOutputDoc()">💾 儲存</button>` : ""}
                <button type="button" id="outputsCopyBtn" class="ghost-btn" style="padding:4px 9px;font-size:11px;" onclick="copyOutputContent()">📋 複製全文</button>
                <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:11px;border-color:#18181b;color:#18181b;font-weight:800;" onclick="window.openPublishComposerFromFile && window.openPublishComposerFromFile('${escJs(it.path)}','threads')" title="清除 Markdown 並帶入 Threads / IG 官方直發排程">📣 轉入發文排程</button>
                <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:11px;" onclick="exportOutputToObsidian('${escJs(it.path)}')">📤 存 Obsidian</button>
                <button type="button" class="ghost-btn" style="padding:4px 8px;font-size:11px;" onclick="openNativeFileApp('${escJs(it.path)}', false)" title="用 macOS 預設 App 開啟">🖥️</button>
                <button type="button" class="ghost-btn" style="padding:4px 8px;font-size:11px;" onclick="openNativeFileApp('${escJs(it.path)}', true)" title="在 Finder 顯示">📁</button>
                <button type="button" class="ghost-btn" style="padding:4px 8px;font-size:11px;color:#b91c1c;" onclick="deleteOutputFile('${escJs(it.path)}','${escJs(it.title)}')" title="刪除此輸出檔">🗑️</button>
              </div>
              ${it.approval_id ? `
                <div style="display:flex;gap:5px;">
                  <button type="button" class="btn-dark" style="padding:4px 10px;font-size:11px;border-radius:999px;background:#15803d;" onclick="decideOutputApproval('${esc(it.approval_id)}', true)">✅ 核准放行</button>
                  <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:11px;" onclick="decideOutputApproval('${esc(it.approval_id)}', false)">❌ 退回</button>
                </div>
              ` : ""}
            </div>
            <div id="outputsSaveStatus" style="font-size:11px;font-weight:700;color:${esc(readerState.saveColor)};">${esc(readerState.saveStatus)}</div>
          </div>
          <div class="out-reader-body">${bodyContent}</div>
        </aside>
      `;
    }

    sec.innerHTML = `
      <div class="outputs-page">
        <div class="outputs-head">
          <div>
            <h2 style="font-size:20px;font-weight:800;color:#18181b;">📄 輸出文件總表</h2>
            <p style="font-size:12px;color:#71717a;margin-top:3px;">
              彙整所有宇宙同事產出的分析報告、內容稿件、復盤記憶與封存檔（共 <strong>${catalog.total || 0}</strong> 份${catalog.pending_count ? ` · <strong>${catalog.pending_count}</strong> 份待你確認` : ""}）
            </p>
          </div>
          <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;">
            ${catalog.output_dir ? `<button type="button" class="ghost-btn" style="font-size:11.5px;" onclick="openNativeFileApp('${escJs(catalog.output_dir)}', false)">📁 開啟產出資料夾</button>` : ""}
            <button type="button" class="btn-dark" style="padding:6px 12px;font-size:12px;border-radius:999px;" onclick="refreshOutputsView()">↻ 重新整理</button>
          </div>
        </div>

        <div class="outputs-toolbar">
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button type="button" class="f-pill ${filterGroup === "all" ? "active" : ""}" data-og="all">全部 (${groupCounts.all})</button>
            <button type="button" class="f-pill ${filterGroup === "pending" ? "active" : ""}" data-og="pending">🟡 待確認 (${groupCounts.pending})</button>
            <button type="button" class="f-pill ${filterGroup === "AI 產出" ? "active" : ""}" data-og="AI 產出">AI 產出 (${groupCounts["AI 產出"]})</button>
            ${groupCounts["復盤記憶"] ? `<button type="button" class="f-pill ${filterGroup === "復盤記憶" ? "active" : ""}" data-og="復盤記憶">復盤記憶 (${groupCounts["復盤記憶"]})</button>` : ""}
            ${groupCounts["已發布封存"] ? `<button type="button" class="f-pill ${filterGroup === "已發布封存" ? "active" : ""}" data-og="已發布封存">已發布封存 (${groupCounts["已發布封存"]})</button>` : ""}
          </div>
          <select id="outputsBrandSel" class="outputs-sel">${brandOpts}</select>
          <select id="outputsAgentSel" class="outputs-sel">${agentOpts}</select>
          <input id="outputsSearchInp" class="outputs-search" type="text" value="${esc(searchQuery)}" placeholder="🔍 搜尋標題、檔名、同事、品牌或內文摘要..." />
        </div>

        <div class="outputs-split ${hasReader ? "has-reader" : ""} ${hasReader && readerWide ? "reader-wide" : ""}">
          <div class="outputs-list-card">
            <div class="outputs-table-scroll">
              <table class="outputs-table">
                <thead>
                  <tr>
                    <th>文件標題與檔名</th>
                    <th>同事 / 品牌</th>
                    <th>來源 / Skill</th>
                    <th>更新時間</th>
                    <th>動作</th>
                  </tr>
                </thead>
                <tbody>${rowsHTML}</tbody>
              </table>
            </div>
          </div>
          ${readerHTML}
        </div>
      </div>
    `;

    sec.querySelectorAll("[data-og]").forEach(btn => {
      btn.onclick = () => {
        filterGroup = btn.dataset.og || "all";
        renderOutputsView();
      };
    });
    const bSel = document.getElementById("outputsBrandSel");
    if (bSel) bSel.onchange = () => { filterBrand = bSel.value; renderOutputsView(); };
    const aSel = document.getElementById("outputsAgentSel");
    if (aSel) aSel.onchange = () => { filterAgent = aSel.value; renderOutputsView(); };
    const sInp = document.getElementById("outputsSearchInp");
    if (sInp) {
      sInp.oninput = () => { searchQuery = sInp.value; renderOutputsView(); };
      if (activeElId === "outputsSearchInp") {
        sInp.focus();
        if (typeof activeSelStart === "number") sInp.setSelectionRange(activeSelStart, activeSelStart);
      }
    }

    if (hasReader && !readerState.loading && readerState.viewMode === "canvas" && typeof window.mountCosmosNodeCanvas === "function") {
      const host = document.getElementById("outputsNodeCanvasHost");
      if (host) {
        window.mountCosmosNodeCanvas(host, {
          fileKey: readerState.item.path || readerState.item.filename,
          content: readerState.content,
          getLatestContent: () => readerState.content,
          onSyncMarkdown: (newMd) => { readerState.content = newMd; },
          onSaveFile: async (newMd) => {
            readerState.content = newMd;
            await window.saveOutputDoc();
          }
        });
      }
    }
    if (editingTitlePath) {
      const tinp = document.getElementById("outTitleInlineInp");
      if (tinp) {
        tinp.focus();
        tinp.select();
      }
    }
  }

  window.__setOutputTitleDraft = function (v) {
    editingTitleDraft = String(v || "");
  };

  window.startOutputTitleRename = function (filePath, currentTitle) {
    editingTitlePath = filePath;
    editingTitleDraft = String(currentTitle || "");
    renderOutputsView();
  };

  window.cancelOutputTitleRename = function () {
    editingTitlePath = "";
    editingTitleDraft = "";
    renderOutputsView();
  };

  window.saveOutputTitleRename = async function (filePath) {
    const newTitle = String(editingTitleDraft || "").trim();
    if (!newTitle) {
      window.cancelOutputTitleRename();
      return;
    }
    try {
      const r = await fetch("/api/outputs/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: filePath, title: newTitle })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        alert(`修改標題失敗：${d.error || "未知錯誤"}`);
        return;
      }
      editingTitlePath = "";
      editingTitleDraft = "";
      await fetchOutputsCatalog();
      if (selectedPath === filePath) {
        await selectOutputFile(filePath);
      }
      if (typeof window.refreshHubMorningCards === "function") window.refreshHubMorningCards();
    } catch (e) {
      alert("修改標題連線失敗，請確認本機伺服器執行中。");
    }
  };

  function hookSwitchView() {
    if (window.CosmosBus && !window.__outputsBusBound) {
      window.__outputsBusBound = true;
      window.CosmosBus.on("view:change", ({ view }) => {
        const sec = document.getElementById("view-outputs");
        if (sec) sec.classList.toggle("active", view === "outputs");
        if (view === "outputs") {
          renderOutputsView();
          fetchOutputsCatalog();
        }
      });
    }
  }

  function init() {
    injectStyles();
    hookSwitchView();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
