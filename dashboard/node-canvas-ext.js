/*
 * Cosmos OS 互動式「節點拖拉圖文」畫布引擎（node-canvas-ext.js）
 * - 零外部套件依賴：自動將 MARKETING_SOP.md 或任意 Markdown 文件解析為「可自由拖拉、可連線、可配圖編輯」的視覺節點流程圖
 * - 支援功能：
 *   1. SOP 產線快速切換（總覽地圖 / SOP-01 ~ SOP-10 / 通用文件章節自動拆節點）
 *   2. 節點卡片自由 2D 拖拉定位 ＋ SVG 貝茲曲線箭頭即時跟隨
 *   3. 點擊節點右側連線埠 → 點目標節點建立新連線（點連線可移除）
 *   4. 內建右側屬性檢視器：直接改標題、類型（輸入/執行/拍板閘門/出口/備註）、負責同事、內文與配圖（URL 或上傳圖）
 *   5. 雙向同步回 Markdown 文字並支援一鍵「自動排整齊」、縮放、畫布平移與位置記憶（localStorage）
 */
(function () {
  const LS_PREFIX = "cosmos_node_canvas_v1::";

  const NODE_TYPES = {
    input:  { label: "輸入／觸發", icon: "🟢", color: "#16a34a", bg: "#f0fdf4", border: "#86efac" },
    step:   { label: "執行步驟",   icon: "⚡", color: "#4f46e5", bg: "#ffffff", border: "#c7d2fe" },
    gate:   { label: "拍板閘門",   icon: "🛑", color: "#dc2626", bg: "#fef2f2", border: "#fca5a5" },
    output: { label: "產出／出口", icon: "📤", color: "#0284c7", bg: "#f0f9ff", border: "#7dd3fc" },
    note:   { label: "總覽／說明", icon: "📌", color: "#ca8a04", bg: "#fefce8", border: "#fde047" }
  };

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function injectStyles() {
    if (document.getElementById("cosmosNodeCanvasStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosNodeCanvasStyle";
    style.textContent = `
      /* Spacious modal expansion when Node Canvas mode is active */
      #approvalModal .modal-box.canvas-wide {
        width: min(1260px, 95vw) !important;
        max-width: 95vw !important;
        height: 88vh;
        max-height: 92vh;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      #approvalModal .modal-box.canvas-wide #approvalListBox {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      /* Node Canvas Shell */
      .nc-shell {
        flex: 1;
        min-height: 460px;
        display: flex;
        flex-direction: column;
        border: 2px solid #18181b;
        border-radius: 14px;
        overflow: hidden;
        background: #f8f7f3;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif;
      }
      .nc-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding: 8px 12px;
        background: #fff;
        border-bottom: 1.5px solid #e4e2da;
        flex-shrink: 0;
      }
      .nc-group-bar {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .nc-pill {
        cursor: pointer;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #3f3f46;
        border-radius: 999px;
        padding: 3px 10px;
        font-size: 11px;
        font-weight: 800;
        white-space: nowrap;
        transition: all 0.12s ease;
      }
      .nc-pill:hover { border-color: #18181b; color: #18181b; }
      .nc-pill.active { background: #18181b; color: #fef08a; border-color: #18181b; }
      .nc-tools {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .nc-btn {
        cursor: pointer;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 8px;
        padding: 4px 9px;
        font-size: 11px;
        font-weight: 800;
        white-space: nowrap;
      }
      .nc-btn:hover { border-color: #18181b; background: #f5f4f0; }
      .nc-btn.dark { background: #18181b; color: #fff; border-color: #18181b; }
      .nc-btn.warn { background: #fef08a; color: #422006; border-color: #ca8a04; }

      .nc-main {
        flex: 1;
        min-height: 0;
        display: flex;
        position: relative;
        overflow: hidden;
      }
      .nc-viewport {
        flex: 1;
        min-width: 0;
        position: relative;
        overflow: auto;
        background-color: #f6f5f0;
        background-image: radial-gradient(#d2cfc4 1.25px, transparent 1.25px);
        background-size: 20px 20px;
        cursor: grab;
        user-select: none;
      }
      .nc-viewport.panning { cursor: grabbing; }
      .nc-stage {
        position: relative;
        width: 2400px;
        height: 1500px;
        transform-origin: 0 0;
      }
      .nc-edges-svg {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
        overflow: visible;
      }
      .nc-edge-hit {
        fill: none;
        stroke: transparent;
        stroke-width: 14;
        pointer-events: stroke;
        cursor: pointer;
      }
      .nc-edge-path {
        fill: none;
        stroke: #71717a;
        stroke-width: 2.2;
        pointer-events: none;
        transition: stroke 0.14s;
      }
      .nc-edge-group:hover .nc-edge-path {
        stroke: #dc2626;
        stroke-width: 3;
      }

      /* Draggable Node Card */
      .nc-node {
        position: absolute;
        width: 254px;
        background: #fff;
        border: 2px solid #d4d1c7;
        border-top-width: 5px;
        border-radius: 14px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.07);
        padding: 10px 12px;
        cursor: move;
        transition: box-shadow 0.14s ease, border-color 0.14s ease;
        z-index: 4;
      }
      .nc-node:hover {
        box-shadow: 0 10px 24px rgba(0, 0, 0, 0.12);
      }
      .nc-node.selected {
        border-color: #18181b !important;
        box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.16), 0 12px 26px rgba(0, 0, 0, 0.14);
        z-index: 8;
      }
      .nc-node.dragging {
        opacity: 0.94;
        box-shadow: 0 16px 34px rgba(0, 0, 0, 0.22);
        z-index: 12;
      }
      .nc-node.connect-target {
        outline: 2.5px dashed #4f46e5;
        outline-offset: 3px;
      }
      .nc-node-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 5px;
      }
      .nc-node-type {
        font-size: 10px;
        font-weight: 800;
        padding: 1.5px 7px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .nc-node-role {
        font-size: 10px;
        font-weight: 800;
        color: #52525b;
        background: #f4f2ec;
        padding: 1.5px 7px;
        border-radius: 999px;
        max-width: 118px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .nc-node-title {
        font-size: 13px;
        font-weight: 800;
        color: #18181b;
        line-height: 1.38;
        margin-bottom: 5px;
        word-break: break-word;
      }
      .nc-node-img {
        width: 100%;
        height: 104px;
        object-fit: cover;
        border-radius: 8px;
        border: 1px solid #e4e2da;
        margin-bottom: 6px;
        display: block;
        pointer-events: none;
      }
      .nc-node-body {
        font-size: 11.5px;
        color: #52525b;
        line-height: 1.5;
        white-space: pre-wrap;
        word-break: break-word;
        max-height: 92px;
        overflow: hidden;
      }
      /* Connection Ports */
      .nc-port {
        position: absolute;
        top: 50%;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #fff;
        border: 2.5px solid #18181b;
        transform: translateY(-50%);
        cursor: crosshair;
        z-index: 6;
        transition: transform 0.12s, background 0.12s;
      }
      .nc-port.in { left: -8px; }
      .nc-port.out { right: -8px; }
      .nc-port:hover,
      .nc-port.active {
        transform: translateY(-50%) scale(1.28);
        background: #fef08a;
        border-color: #ca8a04;
      }

      /* Right Inspector Drawer for Selected Node */
      .nc-inspector {
        width: 288px;
        flex-shrink: 0;
        background: #fff;
        border-left: 1.5px solid #e4e2da;
        padding: 12px 14px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .nc-inspector.hidden { display: none; }
      .nc-field label {
        display: block;
        font-size: 10.5px;
        font-weight: 800;
        color: #71717a;
        margin-bottom: 3px;
      }
      .nc-field input,
      .nc-field select,
      .nc-field textarea {
        width: 100%;
        border: 1.5px solid #d4d1c7;
        border-radius: 8px;
        padding: 6px 8px;
        font-size: 12px;
        font-family: inherit;
        background: #fbfaf7;
        color: #18181b;
        outline: none;
      }
      .nc-field input:focus,
      .nc-field select:focus,
      .nc-field textarea:focus {
        border-color: #18181b;
        background: #fff;
      }
      .nc-field textarea { min-height: 92px; resize: vertical; line-height: 1.5; }
      .nc-hint-foot {
        padding: 6px 12px;
        background: #fbfaf7;
        border-top: 1px solid #e4e2da;
        font-size: 11px;
        color: #71717a;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        flex-shrink: 0;
      }
    `;
    document.head.appendChild(style);
  }

  function detectNodeType(title, body) {
    const hay = `${title} ${body}`;
    if (/拍板|閘門|QC|審批|核准|🛑/i.test(hay)) return "gate";
    if (/輸入|觸發|Intake|Brief|靈感|來源|\[輸入/i.test(hay)) return "input";
    if (/出口|發布|Obsidian|AlleyVerse|直發|交付|匯出|存成/i.test(hay)) return "output";
    if (/總覽|原則|紀錄|定位/i.test(title)) return "note";
    return "step";
  }

  function detectRole(text) {
    const m = String(text || "").match(/（([^）]{2,18})）|`(Cosmo|Polaris|Orion|Lyra|Vega|Aura|Nova|Juno|Atlas|Iris|Theo|Maya|Ada|Tess|Jack|Leon|Nora|Devin)`/i);
    if (!m) return "";
    return (m[1] || m[2] || "").trim();
  }

  function autoLayoutNodes(nodes) {
    const cols = 3;
    const colGap = 310;
    const rowGap = 210;
    const startX = 48;
    const startY = 48;
    nodes.forEach((n, idx) => {
      const row = Math.floor(idx / cols);
      const colRaw = idx % cols;
      // Snake layout so flow arrows read smoothly left->right, down, right->left!
      const col = row % 2 === 0 ? colRaw : (cols - 1 - colRaw);
      n.x = startX + col * colGap;
      n.y = startY + row * rowGap;
    });
  }

  function parseSectionBodyToNodes(secTitle, bodyLines, groupKey) {
    const nodes = [];
    const edges = [];
    const text = bodyLines.join("\n").trim();

    // Case 1: ASCII flowchart block ```text ... ``` (like SOP-04 / SOP-06!)
    const codeMatch = text.match(/```(?:text)?\n([\s\S]*?)```/);
    if (codeMatch) {
      const flowLines = codeMatch[1].split("\n").map(l => l.trim()).filter(Boolean);
      let curNode = null;
      const pushCur = () => {
        if (curNode) {
          curNode.body = curNode.body.trim();
          nodes.push(curNode);
          curNode = null;
        }
      };

      for (const line of flowLines) {
        if (/^[│|]+$/.test(line)) continue;
        const clean = line.replace(/^[├└│|─\s]+/, "").trim();
        if (!clean) continue;

        if (clean.startsWith("[輸入")) {
          pushCur();
          curNode = {
            id: `${groupKey}_n${nodes.length + 1}`,
            type: "input",
            title: "輸入素材與觸發條件",
            role: "啟動點",
            body: clean.replace(/^\[輸入[：:]?\s*/, "").replace(/\]$/, ""),
            image: "",
            x: 0, y: 0
          };
        } else if (/^Step\s*\d+/i.test(clean)) {
          pushCur();
          const parts = clean.split("►");
          const head = (parts[0] || "").trim();
          const rest = (parts.slice(1).join("►") || "").trim();
          curNode = {
            id: `${groupKey}_n${nodes.length + 1}`,
            type: "step",
            title: head.replace(/（[^）]*）/, "").trim() + (rest ? ` · ${rest.slice(0, 18)}` : ""),
            role: detectRole(head) || "AI 同事",
            body: rest,
            image: "",
            x: 0, y: 0
          };
        } else if (clean.includes("🛑") || clean.includes("拍板")) {
          pushCur();
          curNode = {
            id: `${groupKey}_n${nodes.length + 1}`,
            type: "gate",
            title: "🛑 拍板白板 QC 閘門",
            role: "人工確認",
            body: clean.replace(/^🛑\s*\[?拍板白板\s*QC\]?[：:]?\s*/, ""),
            image: "",
            x: 0, y: 0
          };
        } else if (/^\[現在\]|^\[未來|^存成|^接案時/.test(clean)) {
          pushCur();
          curNode = {
            id: `${groupKey}_n${nodes.length + 1}`,
            type: "output",
            title: clean.startsWith("[未來") ? "🚀 未來直發出口" : "📤 發布與封存出口",
            role: "系統出口",
            body: clean,
            image: "",
            x: 0, y: 0
          };
        } else if (curNode) {
          curNode.body += (curNode.body ? "\n" : "") + clean;
        }
      }
      pushCur();
    }

    // Case 2: Numbered / arrow-separated steps (SOP-01~10 or normal docs)
    if (nodes.length === 0) {
      const numbered = [];
      for (const raw of bodyLines) {
        const s = raw.trim();
        if (!s || s === "---") continue;
        if (/^(?:\d+\.\s+|-\s+\*\*(?:輸入|步驟)\*\*)/.test(s)) {
          numbered.push(s);
        } else if (s.startsWith("- ") && s.includes("→")) {
          const arrowSegs = s.replace(/^-\s+/, "").split("→").map(x => x.trim()).filter(Boolean);
          arrowSegs.forEach((seg, idx) => {
            numbered.push(`${idx + 1}. ${seg}`);
          });
        } else if (s.startsWith("- ") || s.startsWith("* ")) {
          numbered.push(s.replace(/^[-*]\s+/, ""));
        } else if (s.startsWith("|") && s.endsWith("|") && !/^[\s|:-]+$/.test(s)) {
          const cols = s.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
          if (cols.length >= 2 && cols[0] !== "編號" && cols[0] !== "欄位") {
            numbered.push(`${cols[0].replace(/\*\*/g, "")}｜${cols.slice(1).join(" · ").replace(/\*\*/g, "")}`);
          }
        } else if (numbered.length > 0 && !s.startsWith("#")) {
          numbered[numbered.length - 1] += "\n" + s;
        } else if (!s.startsWith("#")) {
          numbered.push(s);
        }
      }

      numbered.slice(0, 14).forEach((chunk, idx) => {
        const cleanChunk = chunk.replace(/^\d+\.\s*/, "").replace(/\*\*/g, "").trim();
        const role = detectRole(cleanChunk);
        const firstLine = cleanChunk.split("\n")[0];
        const title = firstLine.length > 28 ? firstLine.slice(0, 26) + "…" : firstLine;
        const type = detectNodeType(title, cleanChunk);
        nodes.push({
          id: `${groupKey}_n${idx + 1}`,
          type,
          title: title || `節點 ${idx + 1}`,
          role: role || (type === "gate" ? "人工拍板" : ""),
          body: cleanChunk,
          image: "",
          x: 0, y: 0
        });
      });
    }

    if (nodes.length === 0) {
      nodes.push({
        id: `${groupKey}_n1`,
        type: "note",
        title: secTitle || "文件節點",
        role: "",
        body: text.slice(0, 260) || "（點擊右側新增或編輯節點內容）",
        image: "",
        x: 0, y: 0
      });
    }

    autoLayoutNodes(nodes);
    for (let i = 0; i < nodes.length - 1; i++) {
      edges.push({ id: `e_${nodes[i].id}_${nodes[i + 1].id}`, from: nodes[i].id, to: nodes[i + 1].id });
    }
    return { nodes, edges };
  }

  function parseMarkdownToGroups(mdText) {
    const raw = String(mdText || "").replace(/\r\n?/g, "\n");
    const lines = raw.split("\n");
    const groups = [];
    let curTitle = "";
    let curLines = [];
    let docTitle = "文件流程圖";

    const flush = () => {
      if (!curTitle && curLines.length === 0) return;
      const bodyStr = curLines.join("\n").trim();
      if (!bodyStr) return;
      const gKey = `g${groups.length + 1}`;
      const shortLabel = (curTitle || docTitle).replace(/^[零一二三四五六七八九十]+、/, "").replace(/（[^）]*）/g, "").trim();
      const parsed = parseSectionBodyToNodes(curTitle || docTitle, curLines, gKey);
      groups.push({
        key: gKey,
        label: shortLabel.slice(0, 18),
        fullTitle: curTitle || docTitle,
        nodes: parsed.nodes,
        edges: parsed.edges
      });
    };

    for (const line of lines) {
      if (line.startsWith("# ") && !curTitle && groups.length === 0) {
        docTitle = line.slice(2).trim();
        continue;
      }
      if (line.startsWith("### ")) {
        flush();
        curTitle = line.slice(4).trim();
        curLines = [];
        continue;
      }
      if (line.startsWith("## ")) {
        flush();
        curTitle = line.slice(3).trim();
        curLines = [];
        continue;
      }
      curLines.push(line);
    }
    flush();

    if (groups.length === 0) {
      const parsed = parseSectionBodyToNodes(docTitle, lines, "g1");
      groups.push({ key: "g1", label: docTitle.slice(0, 18), fullTitle: docTitle, nodes: parsed.nodes, edges: parsed.edges });
    }
    return { docTitle, groups };
  }

  function serializeGroupsToMarkdown(docTitle, groups) {
    const out = [`# ${docTitle}`, ""];
    for (const g of groups) {
      out.push(`### ${g.fullTitle}`);
      g.nodes.forEach((n, idx) => {
        const typeTag = NODE_TYPES[n.type]?.icon || "⚡";
        const roleTag = n.role ? `（${n.role}）` : "";
        const imgLine = n.image && !n.image.startsWith("data:") ? `\n  ![${n.title}](${n.image})` : "";
        const cleanBody = String(n.body || "").replace(/\n+/g, " ").trim();
        out.push(`${idx + 1}. ${typeTag} **${n.title}**${roleTag}：${cleanBody}${imgLine}`);
      });
      out.push("");
    }
    return out.join("\n").trim() + "\n";
  }

  function loadSavedLayout(storageKey) {
    try {
      const raw = localStorage.getItem(LS_PREFIX + storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveLayout(storageKey, state) {
    try {
      const payload = {
        activeGroupKey: state.activeGroupKey,
        groups: state.groups
      };
      localStorage.setItem(LS_PREFIX + storageKey, JSON.stringify(payload));
    } catch (e) {}
  }

  /**
   * Mount an interactive Node-Drag Flow Canvas into containerEl.
   * opts: { fileKey, content, onSyncMarkdown(newMd), onSaveFile(newMd) }
   */
  window.mountCosmosNodeCanvas = function (containerEl, opts) {
    if (!containerEl) return null;
    injectStyles();

    const fileKey = String(opts?.fileKey || "default_doc");
    const parsed = parseMarkdownToGroups(opts?.content || "");
    const saved = loadSavedLayout(fileKey);

    const defaultRichGroup = parsed.groups.find(g => g.nodes.length >= 3) || parsed.groups[0];
    const state = {
      docTitle: parsed.docTitle,
      groups: (saved && Array.isArray(saved.groups) && saved.groups.length) ? saved.groups : parsed.groups,
      activeGroupKey: (saved && saved.activeGroupKey) || defaultRichGroup.key,
      selectedNodeId: null,
      connectFromId: null,
      zoom: 1,
      dirty: false
    };
    if (!state.groups.some(g => g.key === state.activeGroupKey)) {
      state.activeGroupKey = state.groups[0].key;
    }

    function getActiveGroup() {
      return state.groups.find(g => g.key === state.activeGroupKey) || state.groups[0];
    }

    function buildEdgePath(fromNode, toNode) {
      const nw = 254;
      const nh = 112;
      const x1 = fromNode.x + nw;
      const y1 = fromNode.y + nh * 0.5;
      const x2 = toNode.x;
      const y2 = toNode.y + nh * 0.5;
      const dx = Math.max(55, Math.abs(x2 - x1) * 0.48);
      return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    }

    function persistAndNotify() {
      state.dirty = true;
      saveLayout(fileKey, state);
    }

    function renderEdgesOnly(svgEl, group) {
      if (!svgEl) return;
      const nodeMap = {};
      group.nodes.forEach(n => (nodeMap[n.id] = n));
      const defs = `
        <defs>
          <marker id="ncArrowHead" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
            <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="#52525b" />
          </marker>
        </defs>
      `;
      const paths = group.edges.map(e => {
        const a = nodeMap[e.from];
        const b = nodeMap[e.to];
        if (!a || !b) return "";
        const d = buildEdgePath(a, b);
        return `
          <g class="nc-edge-group" data-edge-id="${esc(e.id)}">
            <path class="nc-edge-hit" d="${d}" />
            <path class="nc-edge-path" d="${d}" marker-end="url(#ncArrowHead)" />
          </g>
        `;
      }).join("");
      svgEl.innerHTML = defs + paths;

      svgEl.querySelectorAll(".nc-edge-group").forEach(g => {
        g.onclick = (ev) => {
          ev.stopPropagation();
          const eid = g.dataset.edgeId;
          group.edges = group.edges.filter(x => x.id !== eid);
          persistAndNotify();
          renderEdgesOnly(svgEl, group);
        };
      });
    }

    function render() {
      const group = getActiveGroup();
      const selNode = group.nodes.find(n => n.id === state.selectedNodeId) || null;

      const groupPillsHTML = state.groups.map(g =>
        `<button type="button" class="nc-pill ${g.key === group.key ? "active" : ""}" data-gkey="${esc(g.key)}" title="${esc(g.fullTitle)}">${esc(g.label)}</button>`
      ).join("");

      const nodesHTML = group.nodes.map(n => {
        const meta = NODE_TYPES[n.type] || NODE_TYPES.step;
        const isSel = n.id === state.selectedNodeId;
        const isConnTarget = state.connectFromId && state.connectFromId !== n.id;
        return `
          <div class="nc-node ${isSel ? "selected" : ""} ${isConnTarget ? "connect-target" : ""}"
               data-nid="${esc(n.id)}"
               style="left:${Math.round(n.x)}px;top:${Math.round(n.y)}px;border-top-color:${meta.color};background:${meta.bg};">
            <span class="nc-port in" data-port="in" data-nid="${esc(n.id)}" title="連入埠（點擊完成連線）"></span>
            <span class="nc-port out ${state.connectFromId === n.id ? "active" : ""}" data-port="out" data-nid="${esc(n.id)}" title="連出埠（點擊後再點下一個節點建立連線）"></span>
            <div class="nc-node-head">
              <span class="nc-node-type" style="background:${meta.border};color:#18181b;">${meta.icon} ${meta.label}</span>
              ${n.role ? `<span class="nc-node-role" title="${esc(n.role)}">👤 ${esc(n.role)}</span>` : ""}
            </div>
            <div class="nc-node-title">${esc(n.title)}</div>
            ${n.image ? `<img class="nc-node-img" src="${esc(n.image)}" alt="${esc(n.title)}" />` : ""}
            <div class="nc-node-body">${esc(n.body)}</div>
          </div>
        `;
      }).join("");

      const inspectorHTML = selNode ? `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13px;color:#18181b;">✏️ 編輯節點圖文</strong>
          <button type="button" class="nc-btn" id="ncCloseInspBtn">✕</button>
        </div>
        <div class="nc-field">
          <label>節點標題</label>
          <input id="ncInpTitle" type="text" value="${esc(selNode.title)}" />
        </div>
        <div class="nc-field">
          <label>節點類型</label>
          <select id="ncInpType">
            ${Object.entries(NODE_TYPES).map(([k, v]) => `<option value="${k}" ${selNode.type === k ? "selected" : ""}>${v.icon} ${v.label}</option>`).join("")}
          </select>
        </div>
        <div class="nc-field">
          <label>負責同事／角色標籤</label>
          <input id="ncInpRole" type="text" value="${esc(selNode.role || "")}" placeholder="如：Lyra 寫手 / Orion 情報 / 人工拍板" />
        </div>
        <div class="nc-field">
          <label>節點說明內容</label>
          <textarea id="ncInpBody">${esc(selNode.body || "")}</textarea>
        </div>
        <div class="nc-field">
          <label>節點配圖（貼圖片網址或上傳本機圖）</label>
          <input id="ncInpImgUrl" type="text" value="${esc(selNode.image && !selNode.image.startsWith("data:") ? selNode.image : "")}" placeholder="https://... 或點下方上傳圖片" />
          <div style="display:flex;gap:5px;margin-top:5px;">
            <label style="flex:1;margin:0;text-align:center;cursor:pointer;border:1.5px dashed #a1a1aa;border-radius:8px;padding:4px 6px;font-size:11px;font-weight:700;color:#3f3f46;background:#fff;">
              🖼️ 上傳配圖
              <input id="ncInpImgFile" type="file" accept="image/*" style="display:none;" />
            </label>
            ${selNode.image ? `<button type="button" class="nc-btn" id="ncClearImgBtn">移除圖片</button>` : ""}
          </div>
        </div>
        <div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap;">
          <button type="button" class="nc-btn dark" id="ncConnectFromSelBtn" style="flex:1;">🔗 從此節點拉線</button>
          <button type="button" class="nc-btn" id="ncDelNodeBtn" style="color:#dc2626;">🗑️ 刪除</button>
        </div>
      ` : "";

      containerEl.innerHTML = `
        <div class="nc-shell">
          <div class="nc-topbar">
            <div class="nc-group-bar">${groupPillsHTML}</div>
            <div class="nc-tools">
              <button type="button" class="nc-btn dark" id="ncAddNodeBtn">＋ 新增節點</button>
              <button type="button" class="nc-btn" id="ncAutoLayoutBtn">✨ 自動排整齊</button>
              <button type="button" class="nc-btn" id="ncResetFromMdBtn" title="從原始 Markdown 重新解析節點">↻ 重讀原文</button>
              <button type="button" class="nc-btn" id="ncZoomOutBtn">−</button>
              <span style="font-size:11px;font-weight:800;min-width:38px;text-align:center;">${Math.round(state.zoom * 100)}%</span>
              <button type="button" class="nc-btn" id="ncZoomInBtn">＋</button>
              ${opts?.onSyncMarkdown ? `<button type="button" class="nc-btn warn" id="ncSyncMdBtn" title="把畫布修改同步回 Markdown 文字並儲存">💾 同步寫回文件</button>` : ""}
            </div>
          </div>
          <div class="nc-main">
            <div class="nc-viewport" id="ncViewport">
              <div class="nc-stage" id="ncStage" style="transform:scale(${state.zoom});">
                <svg class="nc-edges-svg" id="ncEdgesSvg"></svg>
                ${nodesHTML}
              </div>
            </div>
            <aside class="nc-inspector ${selNode ? "" : "hidden"}" id="ncInspector">${inspectorHTML}</aside>
          </div>
          <div class="nc-hint-foot">
            <span>${state.connectFromId ? "🔗 連線模式中：請點擊目標節點建立箭頭（點擊空白處取消）" : "💡 直接拖拉任一卡片自由排位 · 點卡片右側圓點可連線 · 點連線可刪除 · 點卡片可在右側編輯圖文"}</span>
            <span>目前畫布：<strong>${esc(group.fullTitle)}</strong>（${group.nodes.length} 個節點 · ${group.edges.length} 條連線）</span>
          </div>
        </div>
      `;

      const svgEl = containerEl.querySelector("#ncEdgesSvg");
      renderEdgesOnly(svgEl, group);

      // Group tabs
      containerEl.querySelectorAll("[data-gkey]").forEach(btn => {
        btn.onclick = () => {
          state.activeGroupKey = btn.dataset.gkey;
          state.selectedNodeId = null;
          state.connectFromId = null;
          saveLayout(fileKey, state);
          render();
        };
      });

      // Toolbar actions
      containerEl.querySelector("#ncAddNodeBtn").onclick = () => {
        const last = group.nodes[group.nodes.length - 1];
        const newNode = {
          id: `${group.key}_n_${Date.now().toString(36)}`,
          type: "step",
          title: `新步驟 ${group.nodes.length + 1}`,
          role: "AI 同事",
          body: "點擊右側屬性欄輸入步驟說明或上傳配圖。",
          image: "",
          x: last ? last.x + 290 : 60,
          y: last ? last.y : 60
        };
        group.nodes.push(newNode);
        if (last) {
          group.edges.push({ id: `e_${last.id}_${newNode.id}`, from: last.id, to: newNode.id });
        }
        state.selectedNodeId = newNode.id;
        persistAndNotify();
        render();
      };

      containerEl.querySelector("#ncAutoLayoutBtn").onclick = () => {
        autoLayoutNodes(group.nodes);
        persistAndNotify();
        render();
      };

      containerEl.querySelector("#ncResetFromMdBtn").onclick = () => {
        if (!confirm("確定要從目前的 Markdown 原文重新產生所有節點與預設排版嗎？")) return;
        const fresh = parseMarkdownToGroups(opts?.getLatestContent ? opts.getLatestContent() : (opts?.content || ""));
        state.docTitle = fresh.docTitle;
        state.groups = fresh.groups;
        state.activeGroupKey = fresh.groups[0].key;
        state.selectedNodeId = null;
        state.connectFromId = null;
        try { localStorage.removeItem(LS_PREFIX + fileKey); } catch (e) {}
        render();
      };

      containerEl.querySelector("#ncZoomOutBtn").onclick = () => {
        state.zoom = Math.max(0.55, +(state.zoom - 0.1).toFixed(2));
        render();
      };
      containerEl.querySelector("#ncZoomInBtn").onclick = () => {
        state.zoom = Math.min(1.45, +(state.zoom + 0.1).toFixed(2));
        render();
      };

      const syncBtn = containerEl.querySelector("#ncSyncMdBtn");
      if (syncBtn && opts?.onSyncMarkdown) {
        syncBtn.onclick = () => {
          const newMd = serializeGroupsToMarkdown(state.docTitle, state.groups);
          opts.onSyncMarkdown(newMd);
          if (opts?.onSaveFile) opts.onSaveFile(newMd);
        };
      }

      // Node drag + click + port connection
      const viewport = containerEl.querySelector("#ncViewport");
      containerEl.querySelectorAll(".nc-node").forEach(nodeEl => {
        const nid = nodeEl.dataset.nid;
        const nodeObj = group.nodes.find(x => x.id === nid);
        if (!nodeObj) return;

        // Output/Input Port click for creating connections
        nodeEl.querySelectorAll(".nc-port").forEach(portEl => {
          portEl.addEventListener("pointerdown", (ev) => ev.stopPropagation());
          portEl.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const pType = portEl.dataset.port;
            if (pType === "out") {
              state.connectFromId = state.connectFromId === nid ? null : nid;
              render();
            } else if (pType === "in" && state.connectFromId && state.connectFromId !== nid) {
              const dup = group.edges.some(e => e.from === state.connectFromId && e.to === nid);
              if (!dup) {
                group.edges.push({ id: `e_${state.connectFromId}_${nid}_${Date.now().toString(36)}`, from: state.connectFromId, to: nid });
              }
              state.connectFromId = null;
              persistAndNotify();
              render();
            }
          });
        });

        // Free 2D Node Dragging
        nodeEl.addEventListener("pointerdown", (ev) => {
          if (ev.target.closest(".nc-port")) return;
          ev.stopPropagation();

          // If in connect mode, clicking target node completes the arrow!
          if (state.connectFromId && state.connectFromId !== nid) {
            const dup = group.edges.some(e => e.from === state.connectFromId && e.to === nid);
            if (!dup) {
              group.edges.push({ id: `e_${state.connectFromId}_${nid}_${Date.now().toString(36)}`, from: state.connectFromId, to: nid });
            }
            state.connectFromId = null;
            persistAndNotify();
            render();
            return;
          }

          const startX = ev.clientX;
          const startY = ev.clientY;
          const origX = nodeObj.x;
          const origY = nodeObj.y;
          let moved = false;

          nodeEl.classList.add("dragging");
          const onMove = (mv) => {
            const dx = (mv.clientX - startX) / state.zoom;
            const dy = (mv.clientY - startY) / state.zoom;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
            nodeObj.x = Math.max(12, Math.round(origX + dx));
            nodeObj.y = Math.max(12, Math.round(origY + dy));
            nodeEl.style.left = nodeObj.x + "px";
            nodeEl.style.top = nodeObj.y + "px";
            renderEdgesOnly(svgEl, group);
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            nodeEl.classList.remove("dragging");
            if (moved) {
              persistAndNotify();
            } else {
              state.selectedNodeId = (state.selectedNodeId === nid) ? null : nid;
              render();
            }
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        });
      });

      // Background canvas pan + deselect
      if (viewport) {
        viewport.addEventListener("pointerdown", (ev) => {
          if (ev.target.closest(".nc-node")) return;
          const startX = ev.clientX;
          const startY = ev.clientY;
          const origLeft = viewport.scrollLeft;
          const origTop = viewport.scrollTop;
          let panned = false;
          viewport.classList.add("panning");
          const onMove = (mv) => {
            const dx = mv.clientX - startX;
            const dy = mv.clientY - startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panned = true;
            viewport.scrollLeft = origLeft - dx;
            viewport.scrollTop = origTop - dy;
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            viewport.classList.remove("panning");
            if (!panned && (state.selectedNodeId || state.connectFromId)) {
              state.selectedNodeId = null;
              state.connectFromId = null;
              render();
            }
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        });
      }

      // Inspector bindings
      if (selNode) {
        const closeBtn = containerEl.querySelector("#ncCloseInspBtn");
        if (closeBtn) closeBtn.onclick = () => { state.selectedNodeId = null; render(); };

        const bindLive = (id, field) => {
          const el = containerEl.querySelector(id);
          if (!el) return;
          el.oninput = () => {
            selNode[field] = el.value;
            persistAndNotify();
            const card = containerEl.querySelector(`.nc-node[data-nid="${CSS.escape(selNode.id)}"]`);
            if (card) {
              if (field === "title") { const t = card.querySelector(".nc-node-title"); if (t) t.textContent = el.value; }
              if (field === "body") { const b = card.querySelector(".nc-node-body"); if (b) b.textContent = el.value; }
            }
          };
          el.onchange = () => { selNode[field] = el.value; persistAndNotify(); render(); };
        };
        bindLive("#ncInpTitle", "title");
        bindLive("#ncInpRole", "role");
        bindLive("#ncInpBody", "body");
        bindLive("#ncInpImgUrl", "image");

        const typeSel = containerEl.querySelector("#ncInpType");
        if (typeSel) typeSel.onchange = () => { selNode.type = typeSel.value; persistAndNotify(); render(); };

        const imgFile = containerEl.querySelector("#ncInpImgFile");
        if (imgFile) {
          imgFile.onchange = (ev) => {
            const f = ev.target.files?.[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = (e2) => {
              selNode.image = String(e2.target?.result || "");
              persistAndNotify();
              render();
            };
            reader.readAsDataURL(f);
          };
        }
        const clearImg = containerEl.querySelector("#ncClearImgBtn");
        if (clearImg) clearImg.onclick = () => { selNode.image = ""; persistAndNotify(); render(); };

        const connBtn = containerEl.querySelector("#ncConnectFromSelBtn");
        if (connBtn) connBtn.onclick = () => { state.connectFromId = selNode.id; render(); };

        const delBtn = containerEl.querySelector("#ncDelNodeBtn");
        if (delBtn) {
          delBtn.onclick = () => {
            group.nodes = group.nodes.filter(x => x.id !== selNode.id);
            group.edges = group.edges.filter(e => e.from !== selNode.id && e.to !== selNode.id);
            state.selectedNodeId = null;
            persistAndNotify();
            render();
          };
        }
      }
    }

    render();
    return {
      getMarkdown: () => serializeGroupsToMarkdown(state.docTitle, state.groups),
      rerender: render
    };
  };

  window.__cosmosParseMdToNodeGroups = parseMarkdownToGroups;
})();
