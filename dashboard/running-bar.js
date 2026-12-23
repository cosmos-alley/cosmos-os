/*
 * Cosmos Office 頂部「⚡ 確認執行中任務」跑馬燈狀態欄（running-bar.js）
 * - 固定於頂部導覽列下方，跨所有分頁（00 HUB / 01 OFFICE / 02 HOME / 財務 / 日曆 / SKILLS）常駐顯示
 * - 嚴格只顯示 status === "running" 的確認執行中任務（暫停中與已完成不會出現在跑馬燈）
 * - 滑鼠移上自動暫停捲動，點擊任務膠囊可直接開啟該成員進度摘要；右側可一鍵管理（暫停／恢復／完成／新增）
 */
(function () {
  let tasks = [];
  let isLocal = false;
  let scrollPaused = false;
  let activeTab = "running"; // running | paused | done

  const AGENT_OPTIONS = [
    { id: "cosmo", name: "Cosmo 總長", engine: "CLAUDE CODE" },
    { id: "polaris", name: "Polaris 策略", engine: "CLAUDE CODE" },
    { id: "orion", name: "Orion 情報", engine: "GEMINI API" },
    { id: "lyra", name: "Lyra 寫手", engine: "CLAUDE CODE" },
    { id: "vega", name: "Vega 數據", engine: "GEMINI API" },
    { id: "aura", name: "Aura 視覺", engine: "CLAUDE CODE" },
    { id: "nova", name: "Nova 製片", engine: "CLAUDE CODE" },
    { id: "juno", name: "Juno 業務", engine: "CLAUDE CODE" },
    { id: "atlas", name: "Atlas 資訊", engine: "CLAUDE CODE" }
  ].map(CosmosCrew.deepText);

  function injectStyles() {
    if (document.getElementById("cosmosRunningBarStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosRunningBarStyle";
    style.textContent = `
      .rt-bar {
        height: 36px;
        flex-shrink: 0;
        background: #202024;
        color: #f4f4f5;
        border-bottom: 1px solid #2e2e32;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 0 14px;
        font-size: 12px;
        z-index: 28;
        position: relative;
        overflow: hidden;
        transition: height 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease, border-width 0.18s ease;
      }
      /* Zero running tasks -> auto-hide completely to liberate +36px vertical workspace */
      .rt-bar.empty {
        height: 0;
        border-bottom-width: 0;
        opacity: 0;
        pointer-events: none;
        padding-top: 0;
        padding-bottom: 0;
      }
      .rt-lead {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-weight: 800;
        font-size: 11px;
        letter-spacing: 0.06em;
        padding: 3px 9px;
        border-radius: 999px;
        background: rgba(34, 197, 94, 0.16);
        color: #4ade80;
        border: 1px solid rgba(74, 222, 128, 0.35);
        white-space: nowrap;
        flex-shrink: 0;
      }
      .rt-bar.empty .rt-lead {
        background: #e4e2da;
        color: #71717a;
        border-color: #d4d1c7;
      }
      .rt-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #22c55e;
        box-shadow: 0 0 8px #22c55e;
        animation: rtPulse 1.5s ease-in-out infinite;
      }
      .rt-bar.empty .rt-dot {
        background: #a1a1aa;
        box-shadow: none;
        animation: none;
      }
      @keyframes rtPulse {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.4; transform: scale(0.82); }
      }
      .rt-viewport {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        position: relative;
        height: 100%;
        display: flex;
        align-items: center;
        mask-image: linear-gradient(to right, transparent, #000 18px, #000 calc(100% - 18px), transparent);
        -webkit-mask-image: linear-gradient(to right, transparent, #000 18px, #000 calc(100% - 18px), transparent);
      }
      .rt-track {
        display: inline-flex;
        align-items: center;
        gap: 28px;
        white-space: nowrap;
        will-change: transform;
        animation: rtMarquee 26s linear infinite;
        padding-left: 12px;
      }
      .rt-bar.paused-scroll .rt-track,
      .rt-viewport:hover .rt-track {
        animation-play-state: paused;
      }
      @keyframes rtMarquee {
        0% { transform: translateX(0); }
        100% { transform: translateX(-50%); }
      }
      .rt-pill {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 3px 10px;
        border-radius: 999px;
        background: #27272a;
        border: 1px solid #3f3f46;
        color: #fafafa;
        cursor: pointer;
        transition: border-color 0.15s, background 0.15s;
        font-size: 11.5px;
      }
      .rt-pill:hover {
        background: #323238;
        border-color: #facc15;
      }
      .rt-agent {
        color: #fde047;
        font-weight: 800;
      }
      .rt-title {
        font-weight: 700;
        max-width: 340px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .rt-eng {
        font-family: ui-monospace, Menlo, monospace;
        font-size: 10px;
        color: #a1a1aa;
        background: #18181b;
        padding: 1px 6px;
        border-radius: 5px;
      }
      .rt-pct {
        font-family: ui-monospace, Menlo, monospace;
        font-size: 10.5px;
        font-weight: 800;
        color: #4ade80;
      }
      .rt-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .rt-btn {
        cursor: pointer;
        border: 1px solid #3f3f46;
        background: #27272a;
        color: #e4e4e7;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 9px;
        border-radius: 999px;
        transition: all 0.15s;
      }
      .rt-btn:hover { background: #3f3f46; color: #fff; }
      .rt-bar.empty .rt-btn {
        background: #fff;
        color: #18181b;
        border-color: #d4d1c7;
      }
      .rt-bar.empty .rt-btn:hover { border-color: #18181b; }
    `;
    document.head.appendChild(style);
  }

  function esc(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function mountBar() {
    injectStyles();
    const topbar = document.querySelector(".topbar");
    if (!topbar || document.getElementById("cosmosRunningBar")) return;

    const bar = document.createElement("div");
    bar.id = "cosmosRunningBar";
    bar.className = "rt-bar empty";
    topbar.insertAdjacentElement("afterend", bar);

    if (!document.getElementById("runningTasksModal")) {
      const modal = document.createElement("div");
      modal.className = "modal-backdrop";
      modal.id = "runningTasksModal";
      modal.innerHTML = `<div class="modal-box" style="max-width:640px;" id="runningTasksModalBody"></div>`;
      modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });
      document.body.appendChild(modal);
    }
  }

  function getActiveTasks() {
    return tasks.filter(t => t.status === "running");
  }

  function renderBar() {
    const bar = document.getElementById("cosmosRunningBar");
    if (!bar) return;
    const active = getActiveTasks();
    bar.classList.toggle("empty", active.length === 0);
    bar.classList.toggle("paused-scroll", scrollPaused);

    if (active.length === 0) {
      bar.innerHTML = "";
      bar.setAttribute("aria-hidden", "true");
      return;
    }
    bar.removeAttribute("aria-hidden");

    const buildItem = (t) => `
      <span class="rt-pill" onclick="inspectRunningTask('${esc(t.id)}')" title="點擊查看詳情或切換暫停／完成">
        <span class="rt-agent">⚡ ${esc(t.agent_name)}</span>
        <span class="rt-title">${esc(t.title)}</span>
        <span class="rt-eng">${esc(t.engine)}</span>
        <span class="rt-pct">${Number(t.pct || 0)}%</span>
      </span>
    `;

    // Duplicate items seamlessly so CSS translateX(-50%) loops continuously with marquee feel
    const singleGroup = active.map(buildItem).join("");
    const repeatCount = active.length === 1 ? 3 : 2;
    const halfTrack = Array(repeatCount).fill(singleGroup).join("");
    const durationSec = Math.max(18, active.length * 14);

    bar.innerHTML = `
      <span class="rt-lead"><span class="rt-dot"></span>確認執行中 · ${active.length}</span>
      <div class="rt-viewport" title="滑鼠移上自動暫停，點擊可查看任務進度">
        <div class="rt-track" style="animation-duration:${durationSec}s;">
          ${halfTrack}${halfTrack}
        </div>
      </div>
      <div class="rt-actions">
        <button class="rt-btn" onclick="toggleMarqueeScroll()" title="暫停或繼續跑馬燈捲動">${scrollPaused ? "▶ 捲動" : "⏸ 定格"}</button>
        <button class="rt-btn" onclick="openRunningTasksModal('running')">📋 管理 (${tasks.length})</button>
      </div>
    `;
  }

  window.toggleMarqueeScroll = function () {
    scrollPaused = !scrollPaused;
    renderBar();
  };

  window.inspectRunningTask = function (tid) {
    const t = tasks.find(x => x.id === tid);
    if (!t) return openRunningTasksModal("running");
    if (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[t.agent_id] && typeof openMemberProgress === "function") {
      // Sync live title/pct onto agent card so #memberModalContent reflects exact running task
      const a = OFFICE_AGENTS[t.agent_id];
      a.status = "running";
      a.engine = t.engine || a.engine;
      if (a.task) {
        a.task.title = t.title;
        a.task.pct = Number(t.pct || a.task.pct || 35);
      }
      openMemberProgress(t.agent_id);
      return;
    }
    openRunningTasksModal("running");
  };

  async function postAction(payload) {
    if (isLocal) {
      try {
        const r = await fetch("/api/running-tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (r.ok) {
          const d = await r.json();
          if (Array.isArray(d.running_tasks)) tasks = d.running_tasks;
          renderBar();
          if (document.getElementById("runningTasksModal")?.classList.contains("open")) {
            renderModal();
          }
          return;
        }
      } catch (e) {}
    }
    // Offline fallback
    const act = payload.action;
    if (act === "start" || act === "add") {
      tasks.unshift({
        id: "rt_" + Date.now(),
        agent_id: payload.agent_id || "iris",
        agent_name: payload.agent_name || "Iris 情報",
        title: payload.title,
        engine: payload.engine || "GEMINI 4 HYDROGEN",
        pct: Number(payload.pct || 10),
        status: "running",
        started_at: "剛才",
        updated_at: "剛才"
      });
    } else if (act === "delete") {
      tasks = tasks.filter(x => x.id !== payload.id);
    } else {
      const target = tasks.find(x => x.id === payload.id);
      if (target) {
        if (act === "pause") target.status = "paused";
        if (act === "resume") target.status = "running";
        if (act === "complete" || act === "done") { target.status = "done"; target.pct = 100; }
        if (typeof payload.pct === "number") target.pct = payload.pct;
      }
    }
    renderBar();
    if (document.getElementById("runningTasksModal")?.classList.contains("open")) {
      renderModal();
    }
  }

  window.rtTaskAction = function (action, id, extra) {
    postAction(Object.assign({ action, id }, extra || {}));
  };

  function renderModal() {
    const body = document.getElementById("runningTasksModalBody");
    if (!body) return;

    const cntRun = tasks.filter(t => t.status === "running").length;
    const cntPause = tasks.filter(t => t.status === "paused").length;
    const cntDone = tasks.filter(t => t.status === "done").length;
    const list = tasks.filter(t => t.status === activeTab);

    const agentOpts = AGENT_OPTIONS.map(a => `<option value="${a.id}">${a.name}</option>`).join("");
    const rows = list.map(t => {
      let btns = "";
      if (t.status === "running") {
        btns = `
          <button class="btn-px" style="font-size:10.5px;" onclick="rtTaskAction('pause','${esc(t.id)}')">⏸ 暫停</button>
          <button class="btn-px dark" style="font-size:10.5px;" onclick="rtTaskAction('complete','${esc(t.id)}')">✅ 完成</button>
        `;
      } else if (t.status === "paused") {
        btns = `
          <button class="btn-px dark" style="font-size:10.5px;" onclick="rtTaskAction('resume','${esc(t.id)}')">▶ 恢復執行</button>
          <button class="btn-px" style="font-size:10.5px;" onclick="rtTaskAction('complete','${esc(t.id)}')">✅ 完成</button>
          <button class="btn-px" style="font-size:10.5px;" onclick="rtTaskAction('delete','${esc(t.id)}')">✕</button>
        `;
      } else {
        btns = `
          <button class="btn-px" style="font-size:10.5px;" onclick="rtTaskAction('resume','${esc(t.id)}')">↻ 重啟</button>
          <button class="btn-px" style="font-size:10.5px;" onclick="rtTaskAction('delete','${esc(t.id)}')">✕</button>
        `;
      }

      return `
        <div class="step-row ${t.status === "running" ? "running" : (t.status === "done" ? "done" : "")}" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div style="flex:1;min-width:200px;">
            <div style="font-size:12.5px;font-weight:800;">${esc(t.agent_name)} · ${esc(t.title)}</div>
            <div style="font-size:10.5px;color:#555;margin-top:2px;">
              引擎：${esc(t.engine)} ｜ 進度：
              <input type="number" min="0" max="100" value="${Number(t.pct || 0)}" style="width:48px;border:1.5px solid #111;padding:0 4px;font-size:10.5px;font-weight:700;"
                     onchange="rtTaskAction('update_pct','${esc(t.id)}',{pct:Number(this.value)})" />%
              ｜ 更新：${esc(t.updated_at || t.started_at || "")}
            </div>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">${btns}</div>
        </div>
      `;
    }).join("");

    body.innerHTML = `
      <h3>
        <span>⚡ 確認執行中任務管理（Running Only）</span>
        <button class="btn-px" onclick="closeModal('runningTasksModal')">關閉 ✕</button>
      </h3>
      <p style="font-size:11.5px;color:#555;margin-bottom:10px;line-height:1.5;">
        頂部跑馬燈只會播報「<strong>🟢 執行中</strong>」的任務；按「⏸ 暫停」會立刻從跑馬燈撤下但保留進度，之後隨時可按「▶ 恢復執行」。
      </p>
      <form id="rtAddForm" style="display:grid;grid-template-columns:110px 1fr 64px 82px;gap:6px;margin-bottom:12px;">
        <select id="rtAgentSel" style="border:2px solid #111;padding:5px;font-size:11.5px;">${agentOpts}</select>
        <input id="rtTitleInp" type="text" placeholder="輸入確認正在執行的任務（如：本月競品拆解）" style="border:2px solid #111;padding:5px 8px;font-size:11.5px;" />
        <input id="rtPctInp" type="number" min="0" max="100" value="25" placeholder="%" style="border:2px solid #111;padding:5px 6px;font-size:11.5px;" />
        <button type="submit" class="btn-px dark">＋ 開始執行</button>
      </form>
      <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap;">
        <button class="btn-px ${activeTab === "running" ? "dark" : ""}" onclick="openRunningTasksModal('running')">🟢 執行中 (${cntRun})</button>
        <button class="btn-px ${activeTab === "paused" ? "dark" : ""}" onclick="openRunningTasksModal('paused')">⏸ 已暫停 (${cntPause})</button>
        <button class="btn-px ${activeTab === "done" ? "dark" : ""}" onclick="openRunningTasksModal('done')">✅ 已完成 (${cntDone})</button>
      </div>
      <div style="max-height:280px;overflow-y:auto;">
        ${rows || `<p style="font-size:12px;color:#666;padding:8px 2px;">此分類目前沒有任務。</p>`}
      </div>
    `;

    const form = document.getElementById("rtAddForm");
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        const title = document.getElementById("rtTitleInp").value.trim();
        if (!title) return;
        const aid = document.getElementById("rtAgentSel").value;
        const meta = AGENT_OPTIONS.find(a => a.id === aid) || AGENT_OPTIONS[0];
        const pct = Number(document.getElementById("rtPctInp").value) || 10;
        activeTab = "running";
        postAction({
          action: "start",
          agent_id: meta.id,
          agent_name: meta.name,
          engine: meta.engine,
          title,
          pct
        });
      };
    }
  }

  window.openRunningTasksModal = function (tab) {
    if (tab) activeTab = tab;
    renderModal();
    openModal("runningTasksModal");
  };

  function hookOfficeDispatchAndComplete() {
    // Auto-complete matching running task when clicking "✅ 標記此任務完成" in memberModal
    if (typeof window.completeMemberTask === "function" && !window.__rtCompleteWrapped) {
      const orig = window.completeMemberTask;
      window.completeMemberTask = function (id) {
        const r = orig.apply(this, arguments);
        const match = tasks.find(t => t.agent_id === id && t.status === "running");
        if (match) postAction({ action: "complete", id: match.id });
        return r;
      };
      window.__rtCompleteWrapped = true;
    }
  }

  window.refreshRunningBar = async function () {
    try {
      const r = await fetch("/api/running-tasks", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        isLocal = true;
        tasks = Array.isArray(d.running_tasks) ? d.running_tasks : [];
      }
    } catch (e) {
      isLocal = false;
    }
    renderBar();
    if (document.getElementById("runningTasksModal")?.classList.contains("open")) {
      renderModal();
    }
  };

  async function init() {
    mountBar();
    hookOfficeDispatchAndComplete();
    await window.refreshRunningBar();
  }

  init();
})();
