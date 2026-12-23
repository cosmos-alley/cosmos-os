/*
 * Cosmos OS 方案 A：每位同事獨立對話室 ＋ 可捲動多輪對話串（含日期分隔、話題歸檔與還原）
 * - 每個同事擁有獨立持久化對話檔（dashboard/data/chats/<agent_id>.json），不限 24 則、保留完整日期
 * - 底部 8-bit 對話框升級為可往上滑的獨立對話串（自動加上「── YYYY-MM-DD ── / ── 今天 ──」分隔線），
 *   搭配上方拖拉手把可隨時拉高回顧昨天溝通進度；「🆕 開新話題」自動歸檔舊對話，隨時可從「📜 過往話題」切回接續
 * - 預設「💬 先討論再立項」模式：討論不進跑馬燈與待辦，AI 提煉乾淨任務名稱後按「🚀 確認立項並開跑」才執行
 */
(function () {
  const STORAGE_KEY = "cosmos_chat_mode";
  let chatMode = localStorage.getItem(STORAGE_KEY) || "discuss"; // "discuss" | "direct"
  window.__cosmosChatMode = chatMode;

  const sessionCache = {}; // { [agentId]: { thread_id, thread_title, messages: [], proposal: null, archived_threads: [], today } }
  let isChatBusy = false;
  let thinkingStatus = ""; // live thinking / transient notice shown at bottom of office thread
  let openDrawerAgentId = null;
  let archiveMenuOpen = false;

  const esc = (window.CosmosCore && window.CosmosCore.esc) || function (str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };

  function getActiveAgentId() {
    return (typeof activeSpeakerId !== "undefined" && activeSpeakerId) ? activeSpeakerId : "cosmo";
  }

  function getTodayTwStr() {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(new Date());
      const y = parts.find(p => p.type === "year")?.value;
      const m = parts.find(p => p.type === "month")?.value;
      const d = parts.find(p => p.type === "day")?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch (e) {}
    return new Date().toISOString().slice(0, 10);
  }

  function formatDateBadge(dateStr, todayStr) {
    if (!dateStr) return "";
    if (dateStr === todayStr) return `今天（${dateStr.slice(5)}）`;
    return dateStr;
  }

  function formatTextReadable(raw, role) {
    if (role === "assistant" && typeof window.formatReadableParagraphs === "function") {
      return window.formatReadableParagraphs(raw);
    }
    return String(raw || "");
  }

  function buildThreadMessagesHTML(msgs, agentName, todayStr, extraTransient) {
    const today = todayStr || getTodayTwStr();
    const parts = [];
    let lastDate = "";

    if (!msgs || msgs.length === 0) {
      const greeting = (typeof chatLogs !== "undefined" && chatLogs[getActiveAgentId()])
        || `你好！我是 ${agentName}，直接把想法告訴我，我們先討論清楚再立項開跑。`;
      parts.push(`
        <div class="rpg-msg-row assistant">
          <div class="rpg-msg-bubble assistant">
            <div class="rpg-msg-body">${esc(formatTextReadable(greeting, "assistant"))}</div>
            <div class="rpg-msg-meta">${esc(agentName)} · 獨立對話室（所有對話皆按日期保留）</div>
          </div>
        </div>
      `);
    } else {
      for (const m of msgs) {
        const mDate = m.date || "";
        if (mDate && mDate !== lastDate) {
          parts.push(`<div class="rpg-date-div"><span>${esc(formatDateBadge(mDate, today))}</span></div>`);
          lastDate = mDate;
        }
        const role = m.role === "user" ? "user" : (m.role === "system" ? "system" : "assistant");
        const body = formatTextReadable(m.text, role);
        const metaPieces = [];
        if (role === "assistant") {
          metaPieces.push(agentName.split(" ")[0]);
          if (m.engine) metaPieces.push(m.engine);
        }
        if (m.at) metaPieces.push(m.at);
        const metaStr = metaPieces.join(" · ");

        parts.push(`
          <div class="rpg-msg-row ${role}">
            <div class="rpg-msg-bubble ${role}">
              <div class="rpg-msg-body">${esc(body)}</div>
              ${metaStr ? `<div class="rpg-msg-meta">${esc(metaStr)}</div>` : ""}
            </div>
          </div>
        `);
      }
    }

    if (extraTransient) {
      parts.push(`
        <div class="rpg-msg-row system">
          <div class="rpg-msg-bubble system thinking">${esc(extraTransient)}</div>
        </div>
      `);
    }

    return parts.join("");
  }

  function injectStyles() {
    if (document.getElementById("cosmosDiscussExtStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosDiscussExtStyle";
    style.textContent = `
      /* Mode toggle & thread archive toolbar inside .rpg-dialog-col */
      .cosmos-chat-mode-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin: 0;
        flex-shrink: 0;
      }
      .cosmos-mode-seg {
        display: inline-flex;
        align-items: center;
        background: #eceae2;
        border: 1.5px solid #d4d1c7;
        border-radius: 999px;
        padding: 2px;
        gap: 2px;
      }
      .cosmos-mode-btn {
        cursor: pointer;
        border: none;
        background: transparent;
        color: #52525b;
        font-size: 11px;
        font-weight: 800;
        padding: 2.5px 9px;
        border-radius: 999px;
        transition: all 0.14s ease;
        white-space: nowrap;
      }
      .cosmos-mode-btn:hover { color: #18181b; }
      .cosmos-mode-btn.active {
        background: #18181b;
        color: #fff;
      }
      .cosmos-chat-meta-acts {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        color: #71717a;
        flex-wrap: wrap;
      }
      .cosmos-chat-mini-btn {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #27272a;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 10.5px;
        font-weight: 700;
        white-space: nowrap;
      }
      .cosmos-chat-mini-btn:hover {
        border-color: #18181b;
        background: #f5f4f0;
      }

      /* Archived Threads Popover */
      .cosmos-archive-pop {
        position: absolute;
        bottom: calc(100% + 6px);
        right: 0;
        width: 310px;
        max-height: 280px;
        overflow-y: auto;
        background: #fff;
        border: 2px solid #18181b;
        border-radius: 12px;
        box-shadow: 0 14px 32px rgba(0, 0, 0, 0.18);
        padding: 8px;
        z-index: 65;
        display: none;
        flex-direction: column;
        gap: 5px;
      }
      .cosmos-archive-pop.open { display: flex; }
      .cosmos-arch-item {
        cursor: pointer;
        border: 1px solid #e4e2da;
        background: #fbfaf7;
        border-radius: 9px;
        padding: 7px 9px;
        text-align: left;
        transition: all 0.12s;
      }
      .cosmos-arch-item:hover {
        border-color: #18181b;
        background: #fefce8;
      }

      /* Scrollable Per-Colleague Multi-Turn Chat Stream inside .rpg-text-line */
      .rpg-text-line.thread-mode {
        display: flex !important;
        flex-direction: column;
        gap: 7px;
        padding: 8px 10px;
        background: #fbfaf7;
        border: 1.5px solid #e4e2da;
        border-radius: 10px;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif;
        font-size: 13px;
        font-weight: 500;
      }
      .rpg-text-line.thread-mode > #rpgText,
      .rpg-text-line.thread-mode > .blink-caret {
        display: none !important;
      }
      .rpg-chat-thread {
        display: flex;
        flex-direction: column;
        gap: 7px;
        width: 100%;
      }
      .rpg-date-div {
        display: flex;
        align-items: center;
        justify-content: center;
        margin: 2px 0;
      }
      .rpg-date-div span {
        font-size: 10px;
        font-weight: 800;
        color: #71717a;
        background: #eceae2;
        padding: 1.5px 9px;
        border-radius: 999px;
        letter-spacing: 0.03em;
      }
      .rpg-msg-row {
        display: flex;
        width: 100%;
      }
      .rpg-msg-row.user { justify-content: flex-end; }
      .rpg-msg-row.assistant { justify-content: flex-start; }
      .rpg-msg-row.system { justify-content: center; }
      .rpg-msg-bubble {
        max-width: 92%;
        padding: 8px 12px;
        border-radius: 11px;
        font-size: 12.8px;
        line-height: 1.62;
        word-break: break-word;
        box-sizing: border-box;
      }
      .rpg-msg-body {
        white-space: pre-wrap;
        word-break: break-word;
      }
      .rpg-msg-bubble.user {
        background: #18181b;
        color: #fff;
        border-bottom-right-radius: 3px;
      }
      .rpg-msg-bubble.assistant {
        width: 100%;
        max-width: 100%;
        background: #fff;
        color: #18181b;
        border: 1px solid #e4e2da;
        border-bottom-left-radius: 3px;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.03);
      }
      .rpg-msg-bubble.system {
        background: #fef9c3;
        color: #713f12;
        border: 1px solid #fde047;
        font-size: 11.5px;
        font-weight: 700;
        text-align: center;
        padding: 4px 10px;
      }
      .rpg-msg-bubble.thinking {
        background: #f4f4f5;
        color: #52525b;
        border: 1px dashed #a1a1aa;
      }
      .rpg-msg-meta {
        font-size: 10px;
        opacity: 0.62;
        margin-top: 3px;
      }

      /* Task Proposal Confirmation Bar sitting cleanly right above .rpg-dock */
      .cosmos-proposal-bar {
        display: none;
        margin: 0 14px 6px;
        padding: 10px 14px;
        background: linear-gradient(180deg, #fffbeb 0%, #fef9e7 100%);
        border: 2px solid #18181b;
        border-radius: 12px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
        z-index: 42;
        flex-shrink: 0;
      }
      .cosmos-proposal-bar.show {
        display: block;
        animation: cosmosPropSlideIn 0.18s ease-out;
      }
      @keyframes cosmosPropSlideIn {
        from { opacity: 0; transform: translateY(6px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .cosmos-prop-top {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .cosmos-prop-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #18181b;
        color: #fef08a;
        font-size: 11px;
        font-weight: 800;
        padding: 3px 9px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .cosmos-prop-title-inp {
        flex: 1 1 220px;
        min-width: 180px;
        border: 1.5px solid #18181b;
        background: #fff;
        border-radius: 8px;
        padding: 5px 10px;
        font-size: 13px;
        font-weight: 800;
        color: #18181b;
      }
      .cosmos-prop-agent-sel {
        border: 1.5px solid #d4d1c7;
        background: #fff;
        border-radius: 8px;
        padding: 5px 8px;
        font-size: 12px;
        font-weight: 700;
        color: #18181b;
      }
      .cosmos-prop-todo-chk {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11.5px;
        font-weight: 700;
        color: #422006;
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
      }
      .cosmos-prop-launch-btn {
        cursor: pointer;
        border: 1.5px solid #18181b;
        background: #18181b;
        color: #fef08a;
        border-radius: 8px;
        padding: 6px 13px;
        font-size: 12px;
        font-weight: 800;
        white-space: nowrap;
        transition: transform 0.1s ease, opacity 0.15s ease;
      }
      .cosmos-prop-launch-btn:hover { opacity: 0.92; }
      .cosmos-prop-launch-btn:active { transform: scale(0.97); }
      .cosmos-prop-launch-btn:disabled { opacity: 0.55; cursor: wait; }
      .cosmos-prop-dismiss-btn {
        cursor: pointer;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #52525b;
        border-radius: 8px;
        padding: 5px 9px;
        font-size: 11.5px;
        font-weight: 700;
        white-space: nowrap;
      }
      .cosmos-prop-dismiss-btn:hover {
        border-color: #18181b;
        color: #18181b;
      }
      .cosmos-prop-sub {
        margin-top: 6px;
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 11.5px;
        color: #713f12;
        line-height: 1.45;
      }
      .cosmos-prop-skill-tag {
        background: #fde68a;
        color: #422006;
        font-size: 10.5px;
        font-weight: 800;
        padding: 1px 7px;
        border-radius: 999px;
        white-space: nowrap;
      }

      /* Work Drawer Discussion Log Box */
      .owd-chat-box {
        display: flex;
        flex-direction: column;
        gap: 8px;
        max-height: 280px;
        overflow-y: auto;
        padding: 6px 4px;
        background: #fbfaf7;
        border: 1px solid #e4e2da;
        border-radius: 10px;
      }
    `;
    document.head.appendChild(style);
  }

  function renderBottomChatThread(scrollToBottom = true) {
    const textLine = document.querySelector(".rpg-dialog-col .rpg-text-line");
    if (!textLine) return;

    const isOffice = typeof currentView !== "undefined" && currentView === "office";
    let threadEl = document.getElementById("rpgChatThread");
    if (!isOffice) {
      textLine.classList.remove("thread-mode");
      if (threadEl) threadEl.style.display = "none";
      return;
    }

    textLine.classList.add("thread-mode");
    if (!threadEl) {
      threadEl = document.createElement("div");
      threadEl.id = "rpgChatThread";
      threadEl.className = "rpg-chat-thread";
      textLine.appendChild(threadEl);
    }
    threadEl.style.display = "flex";

    const aid = getActiveAgentId();
    const sess = sessionCache[aid] || { messages: [], proposal: null, archived_threads: [], today: getTodayTwStr() };
    const agentName = (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[aid]?.name) || aid;

    threadEl.innerHTML = buildThreadMessagesHTML(sess.messages || [], agentName, sess.today, thinkingStatus);
    if (scrollToBottom) {
      requestAnimationFrame(() => {
        textLine.scrollTop = textLine.scrollHeight;
      });
    }
  }

  function ensureModeBar() {
    const col = document.querySelector(".rpg-dialog-col");
    const textLine = col?.querySelector(".rpg-text-line");
    if (!col || !textLine) return;

    let row = document.getElementById("cosmosChatModeRow");
    if (!row) {
      row = document.createElement("div");
      row.id = "cosmosChatModeRow";
      row.className = "cosmos-chat-mode-row";
      col.insertBefore(row, textLine);
    }

    const isOffice = typeof currentView !== "undefined" && currentView === "office";
    row.style.display = isOffice ? "flex" : "none";
    if (!isOffice) return;

    const aid = getActiveAgentId();
    const sess = sessionCache[aid] || { messages: [], proposal: null, archived_threads: [] };
    const msgCount = (sess.messages || []).length;
    const archList = sess.archived_threads || [];
    const lastDayHint = sess.last_date && sess.last_date !== (sess.today || getTodayTwStr())
      ? `<span style="color:#a16207;font-weight:800;">上次：${esc(sess.last_date.slice(5))}</span>`
      : "";

    const archItemsHTML = archList.length
      ? archList.map(th => `
          <button type="button" class="cosmos-arch-item" data-restore-id="${esc(th.id)}">
            <div style="display:flex;justify-content:space-between;gap:6px;align-items:center;">
              <strong style="font-size:12px;color:#18181b;">${esc(th.title)}</strong>
              <span style="font-size:10px;color:#71717a;white-space:nowrap;">${th.message_count || 0} 則</span>
            </div>
            <div style="font-size:10.5px;color:#71717a;margin-top:2px;">${esc(th.created_at || "")}${th.archived_at ? ` · 歸檔於 ${esc(th.archived_at)}` : ""}</div>
            ${th.preview ? `<div style="font-size:11px;color:#52525b;margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(th.preview)}</div>` : ""}
          </button>
        `).join("")
      : `<div style="font-size:11.5px;color:#71717a;padding:8px 4px;text-align:center;">尚無歸檔話題。按「🆕 開新話題」會把目前對話存進這裡，隨時可切回來續聊！</div>`;

    row.innerHTML = `
      <div class="cosmos-mode-seg" role="group" aria-label="對談或直接派工模式">
        <button type="button" class="cosmos-mode-btn ${chatMode === "discuss" ? "active" : ""}" data-mode="discuss" title="先與同事對談討論，確定任務名稱後再按立項開跑（不進跑馬燈與待辦）">💬 先討論再立項</button>
        <button type="button" class="cosmos-mode-btn ${chatMode === "direct" ? "active" : ""}" data-mode="direct" title="送出即直接派工開跑（系統仍會自動淨化任務名稱）">⚡ 直接開跑</button>
      </div>
      <div class="cosmos-chat-meta-acts">
        ${lastDayHint}
        <span>共 ${msgCount} 則</span>
        <button type="button" class="cosmos-chat-mini-btn" id="cosmosNewTopicBtn" title="將目前對話歸檔保存，開一個清爽的新話題">🆕 開新話題</button>
        <button type="button" class="cosmos-chat-mini-btn" id="cosmosArchiveToggleBtn" title="查看並切換回這位同事的過往歸檔話題">📜 過往話題 (${archList.length})</button>
        <button type="button" class="cosmos-chat-mini-btn" id="cosmosOpenChatDrawerBtn" title="開啟同事工作頁檢視">🗂️ 工作頁</button>
        <div class="cosmos-archive-pop ${archiveMenuOpen ? "open" : ""}" id="cosmosArchivePop">
          <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 4px 4px;border-bottom:1px solid #eceae2;">
            <strong style="font-size:11.5px;color:#18181b;">📜 過往歸檔話題（點擊立即切回）</strong>
            <button type="button" style="cursor:pointer;border:none;background:transparent;font-size:12px;color:#71717a;" id="cosmosArchiveCloseBtn">✕</button>
          </div>
          ${archItemsHTML}
        </div>
      </div>
    `;

    row.querySelectorAll(".cosmos-mode-btn").forEach(btn => {
      btn.onclick = () => setChatMode(btn.dataset.mode || "discuss");
    });

    const newTopicBtn = document.getElementById("cosmosNewTopicBtn");
    if (newTopicBtn) {
      newTopicBtn.onclick = () => window.archiveCurrentColleagueChat(aid);
    }

    const archToggleBtn = document.getElementById("cosmosArchiveToggleBtn");
    if (archToggleBtn) {
      archToggleBtn.onclick = (e) => {
        e.stopPropagation();
        archiveMenuOpen = !archiveMenuOpen;
        ensureModeBar();
      };
    }

    const archCloseBtn = document.getElementById("cosmosArchiveCloseBtn");
    if (archCloseBtn) {
      archCloseBtn.onclick = (e) => {
        e.stopPropagation();
        archiveMenuOpen = false;
        ensureModeBar();
      };
    }

    row.querySelectorAll("[data-restore-id]").forEach(btn => {
      btn.onclick = () => {
        archiveMenuOpen = false;
        window.restoreArchivedColleagueChat(aid, btn.dataset.restoreId);
      };
    });

    const drawerBtn = document.getElementById("cosmosOpenChatDrawerBtn");
    if (drawerBtn) {
      drawerBtn.onclick = () => {
        if (typeof window.openMemberProgress === "function") {
          window.openMemberProgress(getActiveAgentId());
        }
      };
    }

    syncInputHints();
  }

  function syncInputHints() {
    const inp = document.getElementById("rpgInput");
    const sendBtn = document.querySelector("#rpgForm .rpg-send-btn");
    const isOffice = typeof currentView !== "undefined" && currentView === "office";
    if (!isOffice) {
      if (sendBtn) sendBtn.textContent = "送出 ▶";
      return;
    }
    if (inp) {
      inp.placeholder = chatMode === "discuss"
        ? "接續跟同事討論或回覆待確認事項（Enter 送出 · Shift+Enter 換行）..."
        : "直接派工給同事（自動淨化任務名稱 · Enter 送出 · Shift+Enter 換行）...";
    }
    if (sendBtn) {
      sendBtn.textContent = isChatBusy
        ? "思考中..."
        : (chatMode === "discuss" ? "討論 ▶" : "派工 ▶");
      sendBtn.disabled = isChatBusy;
    }
  }

  function setChatMode(nextMode) {
    chatMode = nextMode === "direct" ? "direct" : "discuss";
    window.__cosmosChatMode = chatMode;
    localStorage.setItem(STORAGE_KEY, chatMode);
    ensureModeBar();
  }

  function ensureProposalBar() {
    const viewSpatial = document.getElementById("view-spatial");
    const dock = viewSpatial?.querySelector("footer.rpg-dock");
    if (!viewSpatial || !dock) return null;
    let bar = document.getElementById("cosmosTaskProposalBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "cosmosTaskProposalBar";
      bar.className = "cosmos-proposal-bar";
      viewSpatial.insertBefore(bar, dock);
    }
    return bar;
  }

  function renderProposalBar() {
    const bar = ensureProposalBar();
    if (!bar) return;

    const isOffice = typeof currentView !== "undefined" && currentView === "office";
    const aid = getActiveAgentId();
    const sess = sessionCache[aid];
    const prop = isOffice && sess ? sess.proposal : null;

    if (!prop || !prop.title) {
      bar.classList.remove("show");
      bar.innerHTML = "";
      return;
    }

    const agentsObj = typeof OFFICE_AGENTS !== "undefined" ? OFFICE_AGENTS : {};
    const agentOptions = Object.values(agentsObj).map(a =>
      `<option value="${esc(a.id)}" ${a.id === prop.agent_id ? "selected" : ""}>${esc(a.name)}</option>`
    ).join("");

    const briefPreview = String(prop.brief || "").replace(/\s+/g, " ").slice(0, 110);

    bar.innerHTML = `
      <div class="cosmos-prop-top">
        <span class="cosmos-prop-badge">📋 建議立項任務</span>
        <input id="tpTitleInp" class="cosmos-prop-title-inp" type="text" value="${esc(prop.title)}" maxlength="48" placeholder="確認或微調正式任務名稱..." />
        <select id="tpAgentSel" class="cosmos-prop-agent-sel" title="指派執行同事">${agentOptions}</select>
        <label class="cosmos-prop-todo-chk" title="立項開跑時是否同步寫入待辦清單">
          <input id="tpAddTodo" type="checkbox" checked />
          <span>加入待辦</span>
        </label>
        <button type="button" class="cosmos-prop-launch-btn" id="tpConfirmBtn">🚀 確認立項並開跑</button>
        <button type="button" class="cosmos-prop-dismiss-btn" id="tpDismissBtn" title="暫不立項，繼續討論">✕ 略過</button>
      </div>
      <div class="cosmos-prop-sub">
        ${prop.skill_id ? `<span class="cosmos-prop-skill-tag">🧩 Skill: ${esc(prop.skill_id)}</span>` : ""}
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(prop.brief || "")}">
          執行規格：${esc(briefPreview)}${(prop.brief || "").length > 110 ? "…" : ""}
        </span>
      </div>
    `;
    bar.classList.add("show");

    const confirmBtn = document.getElementById("tpConfirmBtn");
    const dismissBtn = document.getElementById("tpDismissBtn");
    const titleInp = document.getElementById("tpTitleInp");
    const agentSel = document.getElementById("tpAgentSel");
    const addTodoChk = document.getElementById("tpAddTodo");

    if (confirmBtn) {
      confirmBtn.onclick = async () => {
        const finalTitle = (titleInp?.value || "").trim() || prop.title;
        const targetId = (agentSel?.value || prop.agent_id || aid).trim();
        const targetObj = agentsObj[targetId] || { id: targetId, name: prop.agent_name || targetId };
        const addTodo = Boolean(addTodoChk?.checked);

        confirmBtn.disabled = true;
        confirmBtn.textContent = "🚀 立項啟動中...";

        try {
          const res = await fetch("/api/dispatch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              map: "office",
              speaker_id: aid,
              target_id: targetId,
              target_name: targetObj.name,
              engine: typeof selectedEngine !== "undefined" ? selectedEngine : "auto",
              skill_id: prop.skill_id || "",
              brand_id: window.__cosmosActiveBrandId || "",
              task_title: finalTitle,
              text: prop.brief || finalTitle,
              add_todo: addTodo,
              from_chat_agent_id: aid,
              run_local: true
            })
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            thinkingStatus = `❌ 無法啟動任務：${data.error || "請檢查本機 AI 引擎連線"}`;
            renderBottomChatThread(true);
            confirmBtn.disabled = false;
            confirmBtn.textContent = "🚀 確認立項並開跑";
            return;
          }

          thinkingStatus = "";
          if (sessionCache[aid]) sessionCache[aid].proposal = null;
          renderProposalBar();
          await fetchChatSession(aid, true);

          if (data.run && data.run.id && typeof window.cosmosTrackRunId === "function") {
            window.cosmosTrackRunId(data.run.id);
          }
          if (typeof window.cosmosSyncRunsAndPoll === "function") {
            await window.cosmosSyncRunsAndPoll();
          }
          if (typeof window.renderOfficeBoard === "function") window.renderOfficeBoard();
        } catch (err) {
          thinkingStatus = "❌ 無法連線本機伺服器，請確認 server.py 正在執行。";
          renderBottomChatThread(true);
          confirmBtn.disabled = false;
          confirmBtn.textContent = "🚀 確認立項並開跑";
        }
      };
    }

    if (dismissBtn) {
      dismissBtn.onclick = async () => {
        try {
          await fetch("/api/chat/clear", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ agent_id: aid, proposal_only: true })
          });
        } catch (e) {}
        if (sessionCache[aid]) sessionCache[aid].proposal = null;
        renderProposalBar();
      };
    }
  }

  function renderDrawerChatSection(agentId) {
    const sh = document.getElementById("officeFocusShell");
    const dr = document.getElementById("officeWorkDrawer");
    if (!sh || !sh.classList.contains("open") || !dr || !dr.innerHTML.trim()) return;
    if (openDrawerAgentId && openDrawerAgentId !== agentId) return;
    const cols = dr.querySelectorAll(".owd-body .owd-col");
    if (!cols.length) return;
    const targetCol = cols[cols.length - 1];

    let panel = document.getElementById("owdDiscussPanel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "owdDiscussPanel";
      panel.className = "owd-panel-box";
      targetCol.insertBefore(panel, targetCol.firstChild);
    }

    const sess = sessionCache[agentId] || { messages: [], proposal: null, archived_threads: [], today: getTodayTwStr() };
    const msgs = sess.messages || [];
    const archList = sess.archived_threads || [];
    const agentName = (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[agentId]?.name) || agentId;

    const archSelect = archList.length
      ? `<select id="owdArchSel" style="border:1px solid #d4d1c7;border-radius:999px;padding:2px 8px;font-size:10.5px;background:#fff;max-width:165px;">
           <option value="">📜 過往話題 (${archList.length})</option>
           ${archList.map(th => `<option value="${esc(th.id)}">${esc(th.created_at)} · ${esc(th.title)} (${th.message_count})</option>`).join("")}
         </select>`
      : "";

    panel.innerHTML = `
      <div class="owd-sec-title" style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
        <span>💬 與 ${esc(agentName)} 獨立對話（${msgs.length} 則）</span>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;">
          ${archSelect}
          ${msgs.length ? `<button type="button" class="cosmos-chat-mini-btn" id="owdNewTopicBtn">🆕 開新話題</button>` : ""}
        </div>
      </div>
      <div class="owd-chat-box" id="owdChatScroll">${buildThreadMessagesHTML(msgs, agentName, sess.today, "")}</div>
    `;

    const sc = document.getElementById("owdChatScroll");
    if (sc) sc.scrollTop = sc.scrollHeight;

    const newBtn = document.getElementById("owdNewTopicBtn");
    if (newBtn) newBtn.onclick = () => window.archiveCurrentColleagueChat(agentId);

    const archSel = document.getElementById("owdArchSel");
    if (archSel) {
      archSel.onchange = () => {
        if (archSel.value) window.restoreArchivedColleagueChat(agentId, archSel.value);
      };
    }
  }

  window.refreshDrawerDiscussPanel = function (agentId) {
    renderDrawerChatSection(agentId);
  };

  window.archiveCurrentColleagueChat = async function (agentId) {
    const aid = agentId || getActiveAgentId();
    const sess = sessionCache[aid];
    if (!sess || !(sess.messages || []).length) {
      thinkingStatus = "ℹ️ 目前對話還是空的，直接開始聊就可以囉！";
      renderBottomChatThread(true);
      setTimeout(() => { thinkingStatus = ""; renderBottomChatThread(false); }, 2200);
      return;
    }
    try {
      const r = await fetch("/api/chat/archive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_id: aid })
      });
      if (r.ok) {
        const d = await r.json();
        sessionCache[aid] = d;
        thinkingStatus = "✅ 舊對話已安全歸檔到「📜 過往話題」，現在已開啟全新話題！";
        ensureModeBar();
        renderProposalBar();
        renderBottomChatThread(true);
        renderDrawerChatSection(aid);
        setTimeout(() => { thinkingStatus = ""; renderBottomChatThread(false); }, 2800);
      }
    } catch (e) {}
  };

  window.restoreArchivedColleagueChat = async function (agentId, threadId) {
    const aid = agentId || getActiveAgentId();
    if (!threadId) return;
    try {
      const r = await fetch("/api/chat/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agent_id: aid, thread_id: threadId })
      });
      if (r.ok) {
        const d = await r.json();
        sessionCache[aid] = d;
        thinkingStatus = "";
        ensureModeBar();
        renderProposalBar();
        renderBottomChatThread(true);
        renderDrawerChatSection(aid);
      }
    } catch (e) {}
  };

  async function fetchChatSession(agentId, scrollToBottom = true) {
    try {
      const r = await fetch(`/api/chat?agent_id=${encodeURIComponent(agentId)}`, { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      if (!d.ok) return;
      const resolvedAid = d.agent_id || agentId;
      // Avoid clobbering optimistic user message while an active /api/chat turn is in flight
      if (isChatBusy && resolvedAid === getActiveAgentId()) return;
      sessionCache[resolvedAid] = d;
      ensureModeBar();
      renderProposalBar();
      renderBottomChatThread(scrollToBottom);
      renderDrawerChatSection(resolvedAid);
    } catch (e) {}
  }

  window.handleOfficeDiscussSubmit = async function (text, agentId, skillId) {
    if (isChatBusy) return;
    const aid = agentId || getActiveAgentId();
    const agentObj = (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[aid]) || { id: aid, name: aid };

    // Optimistically show the user's message immediately inside the scrollable thread!
    if (!sessionCache[aid]) {
      sessionCache[aid] = { messages: [], proposal: null, archived_threads: [], today: getTodayTwStr() };
    }
    const nowTime = new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false
    }).format(new Date());
    const optimisticList = [...(sessionCache[aid].messages || [])];
    optimisticList.push({ role: "user", text, date: getTodayTwStr(), at: nowTime, engine: "" });
    sessionCache[aid].messages = optimisticList;

    isChatBusy = true;
    thinkingStatus = `💬 【${agentObj.name}】正在思考回覆（對談中，不會進跑馬燈或待辦）...`;
    syncInputHints();
    renderBottomChatThread(true);
    renderDrawerChatSection(aid);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent_id: aid,
          text,
          engine: typeof selectedEngine !== "undefined" ? selectedEngine : "auto",
          skill_id: skillId || "",
          brand_id: window.__cosmosActiveBrandId || ""
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        thinkingStatus = `❌ 【${agentObj.name}】暫時無法回覆：${data.error || "請確認本機 AI 引擎連線設定"}`;
        renderBottomChatThread(true);
        return;
      }

      const resolvedAid = data.agent_id || aid;
      sessionCache[resolvedAid] = data;
      thinkingStatus = "";

      ensureModeBar();
      renderProposalBar();
      renderBottomChatThread(true);
      renderDrawerChatSection(resolvedAid);
      if (typeof window.refreshEnvSidebar === "function") window.refreshEnvSidebar();
    } catch (err) {
      thinkingStatus = "❌ 無法連線本機伺服器，請確認 server.py 正在執行。";
      renderBottomChatThread(true);
    } finally {
      isChatBusy = false;
      syncInputHints();
    }
  };

  function hookLifecycle() {
    // Close archive popover on outside click
    document.addEventListener("click", (e) => {
      if (archiveMenuOpen && !e.target.closest("#cosmosArchivePop") && !e.target.closest("#cosmosArchiveToggleBtn")) {
        archiveMenuOpen = false;
        ensureModeBar();
      }
    });

    // Keep system/engine switch sayRPG announcements visible as a brief subtle notice in office thread mode
    const origSay = window.sayRPG;
    if (typeof origSay === "function" && !window.__discussSayWrapped) {
      window.sayRPG = function (msg) {
        const res = origSay.apply(this, arguments);
        if (typeof currentView !== "undefined" && currentView === "office" && !isChatBusy && msg) {
          const s = String(msg);
          if (s.startsWith("已切換") || s.startsWith("✅") || s.startsWith("⚡") || s.startsWith("❌") || s.startsWith("🚀") || s.startsWith("已掛載")) {
            thinkingStatus = s;
            renderBottomChatThread(true);
            setTimeout(() => {
              if (thinkingStatus === s) {
                thinkingStatus = "";
                renderBottomChatThread(false);
              }
            }, 4200);
          }
        }
        return res;
      };
      window.__discussSayWrapped = true;
    }

    if (window.CosmosBus) {
      window.CosmosBus.on("speaker:change", ({ agentId }) => {
        archiveMenuOpen = false;
        thinkingStatus = "";
        const aid = agentId || getActiveAgentId();
        ensureModeBar();
        renderProposalBar();
        renderBottomChatThread(true);
        if (typeof currentView !== "undefined" && currentView === "office") {
          fetchChatSession(aid, true);
        }
      });

      window.CosmosBus.on("view:change", ({ view }) => {
        archiveMenuOpen = false;
        ensureModeBar();
        renderProposalBar();
        renderBottomChatThread(true);
        if (view === "office") {
          fetchChatSession(getActiveAgentId(), true);
        }
      });

      window.CosmosBus.on("drawer:open", ({ agentId }) => {
        openDrawerAgentId = agentId || null;
        if (typeof currentView !== "undefined" && currentView === "office" && agentId) {
          setTimeout(() => {
            renderDrawerChatSection(agentId);
            fetchChatSession(agentId, true);
          }, 30);
        }
      });

      window.CosmosBus.on("drawer:close", () => {
        openDrawerAgentId = null;
      });
    }
  }

  function init() {
    injectStyles();
    ensureModeBar();
    ensureProposalBar();
    hookLifecycle();
    setTimeout(() => {
      ensureModeBar();
      renderBottomChatThread(true);
      if (typeof currentView !== "undefined" && currentView === "office") {
        fetchChatSession(getActiveAgentId(), true);
      }
    }, 450);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
