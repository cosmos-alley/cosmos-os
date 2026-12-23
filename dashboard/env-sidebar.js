/*
 * Cosmos Office 左側可收合「環境與三引擎 Token 狀態列」（env-sidebar.js）
 * 顯示：本機工作區環境 ＋ 三引擎獨立 Token 百分比進度條（Gemini 4 / Claude Code / Codex）＋ 各 AI Agent 估算明細
 */
(function () {
  let collapsed = localStorage.getItem("cosmos_env_sidebar_collapsed") === "1";
  let compactThreshold = localStorage.getItem("cosmos_env_threshold") || "自動";
  let envData = null;
  let isLive = false;
  let expandedGroups = { agents: false, completed: true, skills: false, memory: false };

  function injectStyles() {
    if (document.getElementById("cosmosEnvSidebarStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosEnvSidebarStyle";
    style.textContent = `
      .cosmos-body-wrap {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: row;
        position: relative;
        overflow: hidden;
      }
      .cosmos-env-sidebar {
        width: 284px;
        flex-shrink: 0;
        background: #f8f7f3;
        color: #18181b;
        border-right: 1px solid #e4e2da;
        display: flex;
        flex-direction: column;
        overflow-y: auto;
        overflow-x: hidden;
        transition: width 0.22s ease, opacity 0.2s ease;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Inter", sans-serif;
        font-size: 13px;
        z-index: 25;
      }
      .cosmos-env-sidebar.collapsed {
        width: 0;
        border-right: none;
        opacity: 0;
        pointer-events: none;
      }
      .env-reopen-btn {
        background: #ffffff;
        color: #18181b;
        border: 1.5px solid #d4d1c7;
        border-radius: 999px;
        padding: 5px 10px;
        font-size: 11.5px;
        font-weight: 700;
        cursor: pointer;
        display: none;
        align-items: center;
        gap: 5px;
        white-space: nowrap;
        flex-shrink: 0;
        transition: all 0.14s ease;
      }
      .env-reopen-btn.show { display: inline-flex; }
      .env-reopen-btn:hover { background: #fbfaf7; border-color: #18181b; }
      .env-sec { padding: 14px 15px; border-bottom: 1px solid #e8e5dc; }
      .env-sec-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.04em;
        color: #71717a;
        margin-bottom: 10px;
      }
      .env-icon-btn {
        background: transparent;
        border: 1px solid transparent;
        color: #71717a;
        cursor: pointer;
        border-radius: 7px;
        padding: 2px 6px;
        font-size: 12px;
        transition: all 0.12s ease;
      }
      .env-icon-btn:hover { background: #eceae2; color: #18181b; }
      .env-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 6px;
        border-radius: 8px;
        color: #18181b;
        font-size: 12.5px;
        transition: background 0.12s ease;
      }
      .env-row.clickable { cursor: pointer; }
      .env-row.clickable:hover { background: #eceae2; }
      .env-row-left { display: flex; align-items: center; gap: 9px; min-width: 0; }
      .env-row-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .env-muted { color: #71717a; font-size: 11px; white-space: nowrap; font-variant-numeric: tabular-nums; }
      .env-switch {
        position: relative;
        width: 34px;
        height: 19px;
        border-radius: 999px;
        background: #d4d1c7;
        border: none;
        cursor: pointer;
        transition: background 0.18s;
        flex-shrink: 0;
      }
      .env-switch::after {
        content: "";
        position: absolute;
        top: 2.5px;
        left: 2.5px;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #fff;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.16);
        transition: transform 0.18s;
      }
      .env-switch.on { background: #22c55e; }
      .env-switch.on::after { transform: translateX(15px); }
      .env-bar-track {
        height: 6px;
        border-radius: 999px;
        background: #eceae2;
        display: flex;
        overflow: hidden;
        gap: 1.5px;
        margin: 6px 0 6px;
      }
      .env-bar-seg { height: 100%; border-radius: 999px; }
      .env-engine-meter {
        background: #ffffff;
        border: 1px solid #e4e2da;
        border-radius: 12px;
        padding: 9px 11px;
        margin-bottom: 8px;
        cursor: pointer;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.025);
        transition: border-color 0.15s, box-shadow 0.15s;
      }
      .env-engine-meter:hover { border-color: #18181b; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06); }
      .env-dual-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        margin-top: 7px;
      }
      .env-dual-box {
        background: #fbfaf7;
        border: 1px solid #eceae2;
        border-radius: 8px;
        padding: 6px 7px;
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .env-dual-lbl {
        font-size: 9.5px;
        font-weight: 800;
        color: #71717a;
        letter-spacing: 0.02em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .env-dual-val {
        font-size: 12px;
        font-weight: 800;
        color: #18181b;
        font-variant-numeric: tabular-nums;
      }
      .env-dual-sub {
        font-size: 9.5px;
        color: #71717a;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .env-quota-pill {
        margin-top: 6px;
        padding: 3px 7px;
        border-radius: 7px;
        background: #ecfdf5;
        border: 1px solid #a7f3d0;
        color: #065f46;
        font-size: 10px;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
      }
      .env-active-pill {
        margin-top: 6px;
        padding: 4px 7px;
        border-radius: 7px;
        background: #f0fdf4;
        border: 1px solid #86efac;
        color: #166534;
        font-size: 10.5px;
        font-weight: 800;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .env-done-item {
        display: flex;
        flex-direction: column;
        gap: 2px;
        padding: 6px 8px;
        border-radius: 9px;
        background: #fff;
        border: 1px solid #e8e5dc;
        cursor: pointer;
        transition: border-color 0.14s ease, background 0.14s ease;
      }
      .env-done-item:hover {
        border-color: #18181b;
        background: #fefce8;
      }
      .env-done-title {
        font-size: 11.5px;
        font-weight: 700;
        color: #18181b;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .env-done-sub {
        font-size: 10px;
        color: #71717a;
        display: flex;
        justify-content: space-between;
        gap: 6px;
      }
      .env-case-card {
        border: 1px solid #e4e2da;
        border-radius: 12px;
        padding: 10px 12px;
        background: #fbfaf7;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .env-case-card.running {
        background: #f0fdf4;
        border-color: #86efac;
      }
      .env-case-card.failed {
        background: #fef2f2;
        border-color: #fecaca;
      }
      .env-dot { width: 8px; height: 8px; border-radius: 2.5px; display: inline-block; flex-shrink: 0; }
      .env-agent-row {
        display: grid;
        grid-template-columns: 10px 1fr auto 42px;
        align-items: center;
        gap: 7px;
        padding: 4px 2px;
        font-size: 11.5px;
        font-variant-numeric: tabular-nums;
      }
      .env-sub-list {
        padding: 4px 0 4px 16px;
        font-size: 11px;
        color: #52525b;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .env-sub-item { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .env-select {
        background: #ffffff;
        color: #18181b;
        border: 1px solid #d4d1c7;
        border-radius: 8px;
        padding: 3px 8px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
    `;
    document.head.appendChild(style);
  }

  function formatTok(n) {
    const v = Number(n || 0);
    if (v >= 10000) return `${(v / 10000).toFixed(1)}萬`;
    return v.toLocaleString();
  }

  function mountShell() {
    injectStyles();
    const appShell = document.querySelector(".app-shell");
    const mainArea = document.querySelector(".main-area");
    if (!appShell || !mainArea || document.getElementById("cosmosEnvSidebar")) return;

    const wrap = document.createElement("div");
    wrap.className = "cosmos-body-wrap";
    appShell.insertBefore(wrap, mainArea);

    const aside = document.createElement("aside");
    aside.id = "cosmosEnvSidebar";
    aside.className = "cosmos-env-sidebar" + (collapsed ? " collapsed" : "");
    wrap.appendChild(aside);
    wrap.appendChild(mainArea);

    const reopen = document.createElement("button");
    reopen.id = "envReopenBtn";
    reopen.type = "button";
    reopen.className = "env-reopen-btn" + (collapsed ? " show" : "");
    reopen.innerHTML = "☰ 環境";
    reopen.title = "展開左側環境狀態列";
    reopen.onclick = () => toggleEnvSidebar(false);
    const brandLeft = document.querySelector(".topbar .brand-left") || document.querySelector(".topbar");
    if (brandLeft) {
      brandLeft.insertBefore(reopen, brandLeft.firstChild);
    } else {
      document.body.appendChild(reopen);
    }
  }

  window.toggleEnvSidebar = function (nextCollapsed) {
    collapsed = typeof nextCollapsed === "boolean" ? nextCollapsed : !collapsed;
    localStorage.setItem("cosmos_env_sidebar_collapsed", collapsed ? "1" : "0");
    const aside = document.getElementById("cosmosEnvSidebar");
    const reopen = document.getElementById("envReopenBtn");
    if (aside) aside.classList.toggle("collapsed", collapsed);
    if (reopen) reopen.classList.toggle("show", collapsed);
  };

  window.toggleEnvGroup = function (key) {
    expandedGroups[key] = !expandedGroups[key];
    renderSidebar();
  };

  window.pickEngineFromSidebar = function (engineId) {
    const btn = document.querySelector(`#engineMenu .engine-opt[data-engine="${engineId}"]`);
    if (btn) btn.click();
    if (typeof switchView === "function" && currentView !== "office") {
      switchView("office");
    }
  };

  window.toggleRemoteControl = async function () {
    if (!envData) return;
    envData.remote_control = !envData.remote_control;
    renderSidebar();
    try {
      await fetch("/api/state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ n8n: { enabled: envData.remote_control, webhook_url: envData.webhook_url || "" } })
      });
    } catch (e) {}
  };

  window.changeCompactThreshold = function (val) {
    compactThreshold = val;
    localStorage.setItem("cosmos_env_threshold", val);
  };

  window.openEnvDocPreview = function (title, content) {
    let modal = document.getElementById("envDocModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.className = "modal-backdrop";
      modal.id = "envDocModal";
      modal.innerHTML = `<div class="modal-box" style="max-width:680px;" id="envDocModalBody"></div>`;
      modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });
      document.body.appendChild(modal);
    }
    const safe = String(content || "（尚未讀取到內容）").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    document.getElementById("envDocModalBody").innerHTML = `
      <h3><span>📄 ${title}</span><button class="btn-px" onclick="closeModal('envDocModal')">關閉 ✕</button></h3>
      <pre style="white-space:pre-wrap;font-size:12px;line-height:1.65;max-height:58vh;overflow-y:auto;background:#fbfaf7;padding:14px;border:1px solid #e4e2da;border-radius:12px;color:#18181b;">${safe}</pre>
    `;
    openModal("envDocModal");
  };

  function getFallbackData() {
    return CosmosCrew.deepText({
      project_name: "cosmos-office",
      parent_path: "",
      git_branch: "local",
      remote_control: false,
      webhook_url: "",
      engines: [
        { id: "gemini", name: "Gemini 4", tag: "Neon / Hydrogen", color: "#3b82f6", limit: 1000000, shared_tokens: 6700, skill_tokens: 64700, runtime_tokens: 0, used_tokens: 71400, pct: 7.1, skills: 15, dispatches: 0 },
        { id: "claude", name: "Claude Code", tag: "Opus 5.5", color: "#a855f7", limit: 1000000, shared_tokens: 6700, skill_tokens: 5200, runtime_tokens: 0, used_tokens: 11900, pct: 1.2, skills: 9, dispatches: 0 },
        { id: "codex", name: "Codex", tag: "CLI", color: "#10b981", limit: 200000, shared_tokens: 6700, skill_tokens: 1600, runtime_tokens: 0, used_tokens: 8300, pct: 4.2, skills: 1, dispatches: 0 }
      ],
      agents: [
        { id: "cosmo", name: "Cosmo 總長", engine: "claude", total_tokens: 0, pct: 0 },
        { id: "polaris", name: "Polaris 策略", engine: "claude", total_tokens: 0, pct: 0 },
        { id: "orion", name: "Orion 情報", engine: "gemini", total_tokens: 0, pct: 0 },
        { id: "lyra", name: "Lyra 寫手", engine: "claude", total_tokens: 0, pct: 0 },
        { id: "vega", name: "Vega 數據", engine: "gemini", total_tokens: 0, pct: 0 },
        { id: "aura", name: "Aura 視覺", engine: "claude", total_tokens: 0, pct: 0 }
      ],
      counts: { skills: 24, memory: 3, agents: 9, todos: 0 },
      lists: {
        skills: ["brand-intel-triage", "brand-positioning-checkup", "copy-angle-generator"],
        memory: ["HANDOFF.md", "hub_summary.md"],
        agents: ["Cosmo 總長", "Polaris 策略", "Orion 情報", "Lyra 寫手", "Vega 數據", "Aura 視覺"]
      },
      previews: {
        instructions: "請透過 python3 server.py 啟動本機伺服器以即時檢視 AGENTS.md 內容。",
        memory: "請透過 python3 server.py 啟動本機伺服器以即時檢視 HANDOFF.md 內容。"
      }
    });
  }

  function renderSidebar() {
    const aside = document.getElementById("cosmosEnvSidebar");
    if (!aside) return;
    const d = envData || getFallbackData();
    const engines = d.engines || getFallbackData().engines;
    const agents = d.agents || getFallbackData().agents;

    const esc = (window.CosmosCore && window.CosmosCore.esc) || (s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
    const escJs = (window.CosmosCore && window.CosmosCore.escJs) || (s => String(s || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'"));
    const engineMeters = engines.map(eng => {
      const c = eng.cosmos || {};
      const n = eng.native || {};
      const activeCases = Array.isArray(eng.active_cases) ? eng.active_cases : [];
      const cToday = Number(c.today_tokens || 0);
      const cTotal = Number(c.total_tokens != null ? c.total_tokens : (eng.runtime_tokens || 0));
      const cRuns = Number(c.total_runs != null ? c.total_runs : (eng.dispatches || 0));

      const nToday = Number(n.today_tokens || 0);
      const nWeek = Number(n.week_tokens || 0);
      const nSess = Number(n.sessions_7d || 0);
      const nIoHint = (eng.id === "claude" && (n.today_io_tokens || n.week_io_tokens))
        ? `今日含快取 ${formatTok(nToday)}（純 I/O ${formatTok(n.today_io_tokens || 0)}）｜7日含快取 ${formatTok(nWeek)}（純 I/O ${formatTok(n.week_io_tokens || 0)}）`
        : `來源：${n.source || "本機 CLI 日誌"}`;
      const nSubText = nWeek > 0
        ? `7日 ${formatTok(nWeek)} · ${nSess} 會話`
        : (n.updated_at ? `上次 ${n.updated_at}` : "近 7 日無本機紀錄");

      const activeStrip = activeCases.length > 0
        ? `<div class="env-active-pill" title="${esc(activeCases[0].title)}">🟢 處理中 (${activeCases.length})：${esc(activeCases[0].title)}</div>`
        : "";

      return `
        <div class="env-engine-meter" onclick="openEngineCasesModal('${escJs(eng.id)}')" title="點此檢視 ${esc(eng.name)} 目前處理中的案子與近期派工紀錄">
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;">
            <span style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:12.5px;color:#18181b;">
              <span class="env-dot" style="background:${esc(eng.color)};border-radius:50%;"></span>${esc(eng.name)}
            </span>
            <span style="font-size:10px;color:#71717a;font-weight:700;" title="三引擎透過 Cosmos OS 派工時共用同一套完整 Skill 庫">共用 ${esc(eng.skills || 0)} Skills ▸</span>
          </div>
          <div style="font-size:10.5px;color:#71717a;margin-top:2px;">${esc(eng.tag || "")}</div>

          <div class="env-dual-grid">
            <div class="env-dual-box" title="透過 Cosmos OS 派工消耗的真實 Token（累計 ${formatTok(cTotal)}，${cRuns} 次派工）">
              <span class="env-dual-lbl">① Cosmos 派工</span>
              <span class="env-dual-val">今日 ${formatTok(cToday)}</span>
              <span class="env-dual-sub">累計 ${formatTok(cTotal)} · ${cRuns}次</span>
            </div>
            <div class="env-dual-box" title="${esc(nIoHint)}">
              <span class="env-dual-lbl">② 本機 CLI 總計</span>
              <span class="env-dual-val">今日 ${formatTok(nToday)}</span>
              <span class="env-dual-sub">${esc(nSubText)}</span>
            </div>
          </div>

          ${activeStrip}
          ${n.quota_label ? `<div class="env-quota-pill">⚡ 官方窗口：${esc(n.quota_label)}</div>` : ""}
        </div>`;
    }).join("");

    const completedList = Array.isArray(d.completed_tasks) ? d.completed_tasks : [];
    const completedRowsHtml = completedList.slice(0, 6).map(item => {
      const actionAttr = item.output_file
        ? `openOutputFromAnywhere('${escJs(item.output_file)}')`
        : (item.agent_id ? `openMemberProgress('${escJs(item.agent_id)}')` : `openCompletedTasksModal()`);
      return `
        <div class="env-done-item" onclick="${actionAttr}" title="${esc(item.title)}${item.output_file ? "（點擊直接開啟產出文件）" : ""}">
          <div class="env-done-title">✅ ${esc(item.title)}</div>
          <div class="env-done-sub">
            <span>${esc(item.agent_name || item.engine_label || "已完成")}${item.brand_name ? ` · ${esc(item.brand_name)}` : ""}</span>
            <span>${esc(item.finished_at ? item.finished_at.slice(5) : (item.source === "todo" ? "待辦" : ""))}</span>
          </div>
        </div>
      `;
    }).join("") || `<div style="font-size:11px;color:#71717a;padding:4px 2px;">尚無已完成任務</div>`;

    const engColorMap = { gemini: "#3b82f6", claude: "#a855f7", codex: "#10b981" };
    const agentRows = agents.map(a => `
      <div class="env-agent-row">
        <span class="env-dot" style="background:${engColorMap[a.engine] || "#a1a1aa"};"></span>
        <span style="color:#27272a;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${a.name}</span>
        <span class="env-muted" style="text-align:right;">${formatTok(a.total_tokens)}</span>
        <span style="text-align:right;color:#18181b;font-weight:700;">${Number(a.pct || 0).toFixed(1)}%</span>
      </div>`).join("");

    const renderGroup = (key, label, count, items) => {
      const open = !!expandedGroups[key];
      const sub = open
        ? `<div class="env-sub-list">${(items || []).slice(0, 8).map(it => `<div class="env-sub-item">• ${it}</div>`).join("")}</div>`
        : "";
      return `
        <div class="env-row clickable" onclick="toggleEnvGroup('${key}')">
          <div class="env-row-left">
            <span style="color:#71717a;font-size:10px;width:12px;">${open ? "▾" : "▸"}</span>
            <span class="env-row-label" style="color:#27272a;font-weight:600;">${label}</span>
          </div>
          <span class="env-muted">${count}</span>
        </div>${sub}`;
    };

    aside.innerHTML = `
      <div class="env-sec">
        <div class="env-sec-head">
          <span>環境 ${isLive ? "· 🟢即時" : "· ⚪離線"}</span>
          <div style="display:flex;gap:4px;">
            <button class="env-icon-btn" title="強制重新掃描最新數據" onclick="refreshEnvSidebar(true)">↻</button>
            <button class="env-icon-btn" title="收起側欄" onclick="toggleEnvSidebar(true)">◀</button>
          </div>
        </div>
        <div class="env-row">
          <div class="env-row-left"><span>💻</span><span class="env-row-label" style="font-weight:700;">${d.company_name || "Cosmos OS"}</span></div>
        </div>
        <div class="env-row">
          <div class="env-row-left"><span>📁</span><span class="env-row-label">${d.project_name} <span class="env-muted">· ${d.parent_path}</span></span></div>
        </div>
        <div class="env-row">
          <div class="env-row-left"><span>🌿</span><span class="env-row-label">${d.git_branch}</span></div>
          <span class="env-muted">工作樹</span>
        </div>
        <div class="env-row clickable" onclick="openEnvDocPreview('工作區指示（AGENTS.md）', (window.__cosmosEnvData && window.__cosmosEnvData.previews.instructions) || '')">
          <div class="env-row-left"><span>📋</span><span class="env-row-label">指示</span></div>
          <span class="env-muted">AGENTS.md</span>
        </div>
        <div class="env-row clickable" onclick="openEnvDocPreview('交接記憶（HANDOFF.md）', (window.__cosmosEnvData && window.__cosmosEnvData.previews.memory) || '')">
          <div class="env-row-left"><span>🧠</span><span class="env-row-label">記憶</span></div>
          <span class="env-muted">HANDOFF.md</span>
        </div>
        <div class="env-row clickable" onclick="if(typeof openConnectionsModal==='function') openConnectionsModal()">
          <div class="env-row-left"><span>🔑</span><span class="env-row-label">登入與 API 金鑰中心</span></div>
          <span class="env-muted">設定 ▶</span>
        </div>
        <div class="env-row">
          <div class="env-row-left"><span>🖥️</span><span class="env-row-label">Remote Control (n8n)</span></div>
          <button class="env-switch ${d.remote_control ? "on" : ""}" onclick="toggleRemoteControl()" title="切換雲端 n8n 聯動"></button>
        </div>
      </div>

      <div class="env-sec">
        <div class="env-sec-head">
          <span>三引擎即時 Token</span>
          <div style="display:flex;align-items:center;gap:4px;">
            <span class="env-muted">${d.refreshed_at ? `${esc(d.refreshed_at)}` : "即時"}</span>
            <button class="env-icon-btn" style="font-size:10px;padding:1px 5px;" title="歸零 Cosmos 派工累計統計（不影響本機 CLI 紀錄）" onclick="resetCosmosTokenStats(event)">↺ 歸零</button>
          </div>
        </div>
        ${engineMeters}
        <p style="font-size:10px;color:#71717a;line-height:1.45;margin-top:4px;">
          點擊上方任一引擎卡可看「正在處理中的案子」與近期派工。
        </p>
      </div>

      <div class="env-sec">
        <div class="env-sec-head" style="cursor:pointer;" onclick="toggleEnvGroup('completed')">
          <span>${expandedGroups.completed ? "▾" : "▸"} ✅ 完成任務</span>
          <div style="display:flex;align-items:center;gap:5px;">
            <span class="env-muted">${completedList.length} 筆</span>
            <button type="button" class="env-icon-btn" style="font-size:10px;padding:1px 5px;" onclick="event.stopPropagation(); openCompletedTasksModal();" title="展開全部完成任務清單">全部 ↗</button>
          </div>
        </div>
        ${expandedGroups.completed ? `<div style="display:flex;flex-direction:column;gap:5px;">${completedRowsHtml}</div>` : ""}
      </div>

      <div class="env-sec">
        <div class="env-sec-head" style="cursor:pointer;" onclick="toggleEnvGroup('agents')">
          <span>${expandedGroups.agents ? "▾" : "▸"} 各 AI Agent 佔比</span>
          <span class="env-muted">${agents.length} 位</span>
        </div>
        ${expandedGroups.agents ? agentRows : ""}
      </div>

      <div class="env-sec" style="border-bottom:none;">
        ${renderGroup("skills", "Skills 清單", d.counts.skills, d.lists.skills)}
        ${renderGroup("memory", "記憶與同步檔案", d.counts.memory, d.lists.memory)}
      </div>
    `;
  }

  let lastEnvFetchAt = 0;

  window.refreshEnvSidebar = async function (forceScan) {
    const now = Date.now();
    if (!forceScan && now - lastEnvFetchAt < 2000) return;
    lastEnvFetchAt = now;
    try {
      const url = forceScan ? "/api/env?force=1" : "/api/env";
      const r = await fetch(url, { cache: "no-store" });
      if (r.ok) {
        envData = await r.json();
        window.__cosmosEnvData = envData;
        isLive = true;
      }
    } catch (e) {
      isLive = false;
    }
    renderSidebar();
  };

  window.resetCosmosTokenStats = async function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    if (!window.confirm("確定要歸零「① Cosmos 派工統計」的歷史累計基準嗎？（不會刪除本機執行紀錄或 CLI 日誌）")) return;
    try {
      const r = await fetch("/api/token-usage/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      if (r.ok) {
        const d = await r.json();
        if (d.env) {
          envData = d.env;
          window.__cosmosEnvData = envData;
          isLive = true;
          renderSidebar();
        }
      }
    } catch (e) {}
  };

  function ensureEnvDetailModal() {
    let modal = document.getElementById("envDetailModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.className = "modal-backdrop";
      modal.id = "envDetailModal";
      modal.innerHTML = `<div class="modal-box" style="max-width:740px;" id="envDetailModalBody"></div>`;
      modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });
      document.body.appendChild(modal);
    }
    return modal;
  }

  window.openEngineCasesModal = function (engineId) {
    ensureEnvDetailModal();
    const esc = (window.CosmosCore && window.CosmosCore.esc) || (s => String(s || ""));
    const escJs = (window.CosmosCore && window.CosmosCore.escJs) || (s => String(s || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'"));
    const d = envData || getFallbackData();
    const eng = (d.engines || []).find(x => x.id === engineId);
    const body = document.getElementById("envDetailModalBody");
    if (!eng || !body) return;

    const active = Array.isArray(eng.active_cases) ? eng.active_cases : [];
    const recent = Array.isArray(eng.recent_cases) ? eng.recent_cases : [];

    const activeHtml = active.map(c => `
      <div class="env-case-card running">
        <div style="flex:1;min-width:220px;">
          <div style="font-size:13px;font-weight:800;color:#166534;">🟢 ${esc(c.title)}</div>
          <div style="font-size:11px;color:#52525b;margin-top:3px;">
            ${esc(c.agent_name || "執行中")}${c.brand_name ? ` · ${esc(c.brand_name)}` : ""}${c.started_at ? ` · 開始於 ${esc(c.started_at)}` : ""}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${c.agent_id ? `<button type="button" class="btn-px" style="font-size:11px;" onclick="closeModal('envDetailModal'); openMemberProgress && openMemberProgress('${escJs(c.agent_id)}')">🔎 進同事工作頁</button>` : ""}
          ${c.id && String(c.id).startsWith("run_") ? `<button type="button" class="btn-px" style="font-size:11px;color:#b91c1c;" onclick="cancelLocalRun && cancelLocalRun('${escJs(c.id)}'); setTimeout(()=>refreshEnvSidebar(true), 600);">🛑 中止</button>` : ""}
        </div>
      </div>
    `).join("") || `<div style="padding:14px;border-radius:11px;background:#fbfaf7;border:1px dashed #d4d1c7;color:#71717a;font-size:12px;">目前沒有正在用 ${esc(eng.name)} 執行中的案子。</div>`;

    const recentHtml = recent.map(c => {
      const isDone = c.status === "done";
      const isFail = c.status === "failed";
      const icon = isDone ? "✅" : (isFail ? "❌" : "⏸");
      const dur = c.duration_ms ? `${(c.duration_ms / 1000).toFixed(1)}s` : "";
      return `
        <div class="env-case-card ${isFail ? "failed" : ""}">
          <div style="flex:1;min-width:220px;">
            <div style="font-size:12.5px;font-weight:800;color:#18181b;">${icon} ${esc(c.title)}</div>
            <div style="font-size:11px;color:#71717a;margin-top:2px;">
              ${esc(c.agent_name || "")}${c.brand_name ? ` · ${esc(c.brand_name)}` : ""}${c.finished_at ? ` · ${esc(c.finished_at)}` : ""}${dur ? ` · ${dur}` : ""}${c.tokens_total ? ` · ${formatTok(c.tokens_total)} tok` : ""}
              ${c.error ? `<div style="color:#b91c1c;margin-top:3px;">⚠️ ${esc(c.error.slice(0, 120))}</div>` : ""}
            </div>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${c.output_file ? `<button type="button" class="btn-px dark" style="font-size:11px;" onclick="closeModal('envDetailModal'); openOutputFromAnywhere && openOutputFromAnywhere('${escJs(c.output_file)}')">📄 檢視成品</button>` : ""}
            ${c.agent_id ? `<button type="button" class="btn-px" style="font-size:11px;" onclick="closeModal('envDetailModal'); openMemberProgress && openMemberProgress('${escJs(c.agent_id)}')">👤 工作頁</button>` : ""}
          </div>
        </div>
      `;
    }).join("") || `<div style="padding:14px;border-radius:11px;background:#fbfaf7;color:#71717a;font-size:12px;">尚無此引擎的歷史派工紀錄。</div>`;

    body.innerHTML = `
      <h3>
        <span style="display:inline-flex;align-items:center;gap:8px;">
          <span class="env-dot" style="background:${esc(eng.color)};border-radius:50%;width:10px;height:10px;"></span>
          <span>${esc(eng.name)} · 處理中案件與派工明細</span>
        </span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn-px dark" style="font-size:11px;" onclick="pickEngineFromSidebar('${escJs(eng.id)}'); closeModal('envDetailModal');">⚙️ 設為目前派工引擎</button>
          <button type="button" class="btn-px" onclick="closeModal('envDetailModal')">關閉 ✕</button>
        </div>
      </h3>
      <div style="display:flex;flex-direction:column;gap:12px;max-height:66vh;overflow-y:auto;padding-right:2px;">
        <div>
          <div style="font-size:12px;font-weight:800;color:#166534;margin-bottom:6px;">🟢 目前處理中的案子（${active.length}）</div>
          <div style="display:flex;flex-direction:column;gap:7px;">${activeHtml}</div>
        </div>
        <div>
          <div style="font-size:12px;font-weight:800;color:#3f3f46;margin-bottom:6px;">📜 該引擎近期派工紀錄（${recent.length}）</div>
          <div style="display:flex;flex-direction:column;gap:7px;">${recentHtml}</div>
        </div>
      </div>
    `;
    if (typeof openModal === "function") openModal("envDetailModal");
  };

  let completedModalFilter = "all";
  let completedModalQuery = "";

  window.openCompletedTasksModal = function () {
    ensureEnvDetailModal();
    renderCompletedTasksModal();
    if (typeof openModal === "function") openModal("envDetailModal");
  };

  window.setCompletedModalFilter = function (f) {
    completedModalFilter = f || "all";
    renderCompletedTasksModal();
  };

  window.setCompletedModalQuery = function (q) {
    completedModalQuery = String(q || "");
    renderCompletedTasksModal();
  };

  function renderCompletedTasksModal() {
    const esc = (window.CosmosCore && window.CosmosCore.esc) || (s => String(s || ""));
    const escJs = (window.CosmosCore && window.CosmosCore.escJs) || (s => String(s || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'"));
    const body = document.getElementById("envDetailModalBody");
    if (!body) return;
    const d = envData || getFallbackData();
    const all = Array.isArray(d.completed_tasks) ? d.completed_tasks : [];
    const q = completedModalQuery.trim().toLowerCase();
    const filtered = all.filter(it => {
      if (completedModalFilter === "dispatch" && it.source !== "dispatch") return false;
      if (completedModalFilter === "todo" && it.source !== "todo") return false;
      if (!q) return true;
      return `${it.title} ${it.agent_name} ${it.brand_name} ${it.engine_label}`.toLowerCase().includes(q);
    });

    const rows = filtered.map(it => `
      <div class="env-case-card">
        <div style="flex:1;min-width:220px;">
          <div style="font-size:13px;font-weight:800;color:#18181b;">✅ ${esc(it.title)}</div>
          <div style="font-size:11px;color:#71717a;margin-top:2px;">
            ${esc(it.agent_name || "")}${it.brand_name ? ` · ${esc(it.brand_name)}` : ""}${it.engine_label ? ` · ${esc(it.engine_label)}` : ""}${it.finished_at ? ` · ${esc(it.finished_at)}` : ""}${it.tokens_total ? ` · ${formatTok(it.tokens_total)} tok` : ""}
          </div>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          ${it.output_file ? `<button type="button" class="btn-px dark" style="font-size:11px;" onclick="closeModal('envDetailModal'); openOutputFromAnywhere && openOutputFromAnywhere('${escJs(it.output_file)}')">📄 開啟成品</button>` : ""}
          ${it.agent_id ? `<button type="button" class="btn-px" style="font-size:11px;" onclick="closeModal('envDetailModal'); openMemberProgress && openMemberProgress('${escJs(it.agent_id)}')">👤 同事工作頁</button>` : ""}
        </div>
      </div>
    `).join("") || `<div style="padding:20px;text-align:center;color:#71717a;font-size:12.5px;">找不到符合條件的已完成任務。</div>`;

    const activeEl = document.activeElement?.id;
    const selPos = document.activeElement?.selectionStart;

    body.innerHTML = `
      <h3>
        <span>✅ 完成任務總清單（共 ${all.length} 筆）</span>
        <button type="button" class="btn-px" onclick="closeModal('envDetailModal')">關閉 ✕</button>
      </h3>
      <div style="display:flex;gap:6px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:10px;">
        <div style="display:flex;gap:5px;">
          <button type="button" class="f-pill ${completedModalFilter === "all" ? "active" : ""}" onclick="setCompletedModalFilter('all')">全部 (${all.length})</button>
          <button type="button" class="f-pill ${completedModalFilter === "dispatch" ? "active" : ""}" onclick="setCompletedModalFilter('dispatch')">🚀 AI 派工成品 (${all.filter(x => x.source === "dispatch").length})</button>
          <button type="button" class="f-pill ${completedModalFilter === "todo" ? "active" : ""}" onclick="setCompletedModalFilter('todo')">☑️ 已完成待辦 (${all.filter(x => x.source === "todo").length})</button>
        </div>
        <input id="completedModalSearch" type="text" value="${esc(completedModalQuery)}" oninput="setCompletedModalQuery(this.value)" placeholder="🔍 搜尋完成任務、同事或品牌..."
          style="border:1.5px solid #d4d1c7;border-radius:999px;padding:5px 11px;font-size:12px;width:220px;outline:none;" />
      </div>
      <div style="display:flex;flex-direction:column;gap:7px;max-height:60vh;overflow-y:auto;">${rows}</div>
    `;

    if (activeEl === "completedModalSearch") {
      const inp = document.getElementById("completedModalSearch");
      if (inp) { inp.focus(); if (typeof selPos === "number") inp.setSelectionRange(selPos, selPos); }
    }
  }

  // Subscribe to CosmosBus so sidebar auto-refreshes live on every dispatch completion or connection update
  if (window.CosmosBus && !window.__envSidebarBusBound) {
    window.__envSidebarBusBound = true;
    window.CosmosBus.on("runs:updated", ({ active, newlyFinished }) => {
      if ((newlyFinished && newlyFinished.length) || (active && active.length)) {
        window.refreshEnvSidebar(true);
      }
    });
    window.CosmosBus.on("engines:updated", () => window.refreshEnvSidebar(false));
    window.CosmosBus.on("approval:change", () => window.refreshEnvSidebar(false));
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - lastEnvFetchAt > 15000) {
      window.refreshEnvSidebar(false);
    }
  });

  mountShell();
  renderSidebar();
  refreshEnvSidebar(true);
})();
