/*
 * Cosmos OS 員工完工主動回報通知中心（notifications-ext.js）
 * 1. 全站右上角浮動回報卡（Toast）：跨分頁顯示該同事頭像、完工摘要，附「📄 閱覽成品」「💬 去找他」
 * 2. macOS 桌面系統通知（Notification API）＋ 輕柔 Web Audio 提示音（叮咚雙音）
 * 3. 頂部未讀回報小鈴鐺（🔔）：收錄最近完工／失敗回報清單、未讀紅點、提示音與桌面通知開關
 */
(function () {
  const LS_ITEMS = "cosmos_notif_items_v1";
  const LS_SEEN = "cosmos_notif_seen_ids_v1";
  const LS_SOUND = "cosmos_notif_sound_on";

  let notifItems = [];
  let seenRunIds = new Set();
  let bellOpen = false;
  let soundEnabled = localStorage.getItem(LS_SOUND) !== "0";

  try {
    notifItems = JSON.parse(localStorage.getItem(LS_ITEMS) || "[]");
    if (!Array.isArray(notifItems)) notifItems = [];
  } catch (e) { notifItems = []; }

  try {
    const arr = JSON.parse(localStorage.getItem(LS_SEEN) || "[]");
    if (Array.isArray(arr)) arr.forEach(id => seenRunIds.add(id));
  } catch (e) {}

  const esc = (window.CosmosCore && window.CosmosCore.esc) || function (str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };

  function saveNotifs() {
    try {
      localStorage.setItem(LS_ITEMS, JSON.stringify(notifItems.slice(0, 25)));
      localStorage.setItem(LS_SEEN, JSON.stringify(Array.from(seenRunIds).slice(-120)));
    } catch (e) {}
  }

  function injectStyles() {
    if (document.getElementById("cosmosNotifStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosNotifStyle";
    style.textContent = `
      /* Topbar Notification Bell */
      .cosmos-bell-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .cosmos-bell-btn {
        cursor: pointer;
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 34px;
        border-radius: 999px;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        font-size: 14px;
        transition: all 0.15s;
      }
      .cosmos-bell-btn:hover,
      .cosmos-bell-btn.open {
        border-color: #18181b;
        background: #fbfaf7;
      }
      .cosmos-bell-badge {
        position: absolute;
        top: -4px;
        right: -4px;
        min-width: 17px;
        height: 17px;
        padding: 0 4px;
        border-radius: 999px;
        background: #ef4444;
        color: #fff;
        font-size: 10px;
        font-weight: 800;
        display: none;
        align-items: center;
        justify-content: center;
        border: 1.5px solid #fff;
      }
      .cosmos-bell-badge.show { display: inline-flex; }

      .cosmos-bell-menu {
        position: absolute;
        top: calc(100% + 8px);
        right: 0;
        width: 340px;
        max-width: 92vw;
        background: #fff;
        border: 1.5px solid #18181b;
        border-radius: 16px;
        box-shadow: 0 18px 40px rgba(0, 0, 0, 0.16);
        z-index: 85;
        display: none;
        flex-direction: column;
        overflow: hidden;
      }
      .cosmos-bell-menu.open { display: flex; }
      .bell-menu-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px;
        border-bottom: 1px solid #eceae2;
        background: #fbfaf7;
      }
      .bell-menu-list {
        max-height: 320px;
        overflow-y: auto;
        padding: 6px;
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .bell-item {
        display: flex;
        align-items: flex-start;
        gap: 9px;
        padding: 9px 10px;
        border-radius: 11px;
        background: #f8f7f3;
        border: 1px solid transparent;
        cursor: pointer;
        transition: all 0.13s;
      }
      .bell-item:hover { background: #fff; border-color: #18181b; }
      .bell-item.unread { background: #fefce8; border-color: #fde047; }
      .bell-avatar {
        width: 34px;
        height: 34px;
        border-radius: 9px;
        overflow: hidden;
        flex-shrink: 0;
        border: 1px solid #e4e2da;
        background: #fff;
      }
      .bell-avatar img, .bell-avatar svg { width: 100%; height: 100%; object-fit: cover; display: block; }
      .bell-menu-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 8px 12px;
        border-top: 1px solid #eceae2;
        background: #fbfaf7;
        flex-wrap: wrap;
      }
      .bell-mini-btn {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 999px;
        padding: 3px 9px;
        font-size: 10.5px;
        font-weight: 700;
      }
      .bell-mini-btn:hover { border-color: #18181b; }

      /* Global Floating Report Toast Stack */
      .cosmos-toast-stack {
        position: fixed;
        top: 66px;
        right: 18px;
        z-index: 95;
        display: flex;
        flex-direction: column;
        gap: 10px;
        width: 360px;
        max-width: calc(100vw - 32px);
        pointer-events: none;
      }
      .cosmos-toast {
        pointer-events: auto;
        background: #fff;
        border: 2px solid #18181b;
        border-radius: 16px;
        padding: 12px 14px;
        box-shadow: 0 16px 36px rgba(0, 0, 0, 0.18);
        display: flex;
        gap: 11px;
        align-items: flex-start;
        animation: toastSlideIn 0.32s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes toastSlideIn {
        from { opacity: 0; transform: translateX(30px) scale(0.96); }
        to   { opacity: 1; transform: translateX(0) scale(1); }
      }
      .cosmos-toast-avatar {
        width: 44px;
        height: 44px;
        border-radius: 11px;
        overflow: hidden;
        border: 1.5px solid #18181b;
        background: #fff;
        flex-shrink: 0;
      }
      .cosmos-toast-avatar img, .cosmos-toast-avatar svg { width: 100%; height: 100%; object-fit: cover; display: block; }
    `;
    document.head.appendChild(style);
  }

  function playGentleChime() {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      [587.33, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.11);
        gain.gain.setValueAtTime(0.001, now + i * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.11, now + i * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.36);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.11);
        osc.stop(now + i * 0.11 + 0.38);
      });
    } catch (e) {}
  }

  function fireDesktopNotification(item) {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    try {
      const n = new Notification(
        item.status === "done"
          ? `✅ ${item.agent_name} 交件了！`
          : `⚠️ ${item.agent_name} 任務未完成`,
        {
          body: `${item.task_text}（${item.meta_text}）`,
          silent: !soundEnabled
        }
      );
      n.onclick = () => {
        window.focus();
        openNotifItem(item.id, "file");
        n.close();
      };
    } catch (e) {}
  }

  function getAgentAvatarHTML(agentId) {
    if (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[agentId]) {
      const a = OFFICE_AGENTS[agentId];
      return typeof getSpriteHTML === "function" ? getSpriteHTML(a) : (a.svg || "✨");
    }
    return `<div style="width:100%;height:100%;display:grid;place-items:center;font-size:18px;background:#f4f2ec;">✨</div>`;
  }

  function showToastCard(item) {
    let stack = document.getElementById("cosmosToastStack");
    if (!stack) {
      stack = document.createElement("div");
      stack.id = "cosmosToastStack";
      stack.className = "cosmos-toast-stack";
      document.body.appendChild(stack);
    }
    const card = document.createElement("div");
    card.className = "cosmos-toast";
    card.id = `toast_${item.id}`;
    const isOk = item.status === "done";
    card.innerHTML = `
      <div class="cosmos-toast-avatar">${getAgentAvatarHTML(item.agent_id)}</div>
      <div style="flex:1;min-width:0;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:12.5px;color:#18181b;">${isOk ? "✅" : "❌"} ${esc(item.agent_name)} 回報完工</strong>
          <button type="button" style="cursor:pointer;border:none;background:transparent;color:#71717a;font-size:13px;font-weight:800;" onclick="this.closest('.cosmos-toast')?.remove()">✕</button>
        </div>
        <div style="font-size:12px;color:#3f3f46;margin:3px 0 4px;line-height:1.4;">${esc(item.task_text)}</div>
        <div style="font-size:10.5px;color:#71717a;margin-bottom:8px;">${esc(item.meta_text)}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${item.output_file ? `<button type="button" class="btn-dark" style="padding:4px 10px;font-size:11px;border-radius:999px;" onclick="openNotifItem('${esc(item.id)}','file'); this.closest('.cosmos-toast')?.remove();">📄 馬上閱覽成品</button>` : ""}
          <button type="button" class="ghost-btn" style="padding:4px 10px;font-size:11px;" onclick="openNotifItem('${esc(item.id)}','agent'); this.closest('.cosmos-toast')?.remove();">💬 去找他</button>
        </div>
      </div>
    `;
    stack.prepend(card);
    setTimeout(() => {
      if (card.parentNode) card.remove();
    }, 18000);
  }

  function renderBellUI() {
    const navRight = document.querySelector(".nav-right");
    if (!navRight) return;

    let wrap = document.getElementById("cosmosBellWrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "cosmosBellWrap";
      wrap.className = "cosmos-bell-wrap";
      const toolsWrap = document.getElementById("cosmosToolsWrap");
      if (toolsWrap) navRight.insertBefore(wrap, toolsWrap);
      else navRight.appendChild(wrap);

      document.addEventListener("click", (e) => {
        if (bellOpen && !wrap.contains(e.target)) {
          bellOpen = false;
          renderBellUI();
        }
      });
    }

    const unreadCnt = notifItems.filter(x => x.unread).length;
    const deskPerm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
    const deskBtnLabel = deskPerm === "granted"
      ? "🖥️ 桌面通知：已開啟"
      : (deskPerm === "denied" ? "🖥️ 桌面通知：被瀏覽器封鎖" : "🖥️ 開啟桌面通知");

    const listHTML = notifItems.length === 0
      ? `<div style="padding:18px 12px;text-align:center;font-size:12px;color:#71717a;">✨ 目前沒有新的完工回報<br/><span style="font-size:11px;">員工做完任務會第一時間跳通知跟你說！</span></div>`
      : notifItems.map(it => `
          <div class="bell-item ${it.unread ? "unread" : ""}" onclick="openNotifItem('${esc(it.id)}', '${it.output_file ? "file" : "agent"}')">
            <div class="bell-avatar">${getAgentAvatarHTML(it.agent_id)}</div>
            <div style="flex:1;min-width:0;">
              <div style="display:flex;justify-content:space-between;gap:6px;font-size:12px;">
                <strong>${it.status === "done" ? "✅" : "❌"} ${esc(it.agent_name)}</strong>
                <span style="font-size:10px;color:#71717a;white-space:nowrap;">${esc(it.time_str || "")}</span>
              </div>
              <div style="font-size:11.5px;color:#3f3f46;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(it.task_text)}</div>
              <div style="font-size:10px;color:#71717a;margin-top:2px;">${esc(it.meta_text)}</div>
            </div>
          </div>
        `).join("");

    wrap.innerHTML = `
      <button type="button" class="cosmos-bell-btn ${bellOpen ? "open" : ""}" onclick="toggleCosmosBell(event)" title="員工完工回報通知中心">
        <span>🔔</span>
        <span class="cosmos-bell-badge ${unreadCnt > 0 ? "show" : ""}">${unreadCnt}</span>
      </button>
      <div class="cosmos-bell-menu ${bellOpen ? "open" : ""}">
        <div class="bell-menu-head">
          <strong style="font-size:12.5px;">🔔 員工完工回報（${unreadCnt} 未讀）</strong>
          ${unreadCnt > 0 ? `<button type="button" class="bell-mini-btn" onclick="markAllNotifsRead(event)">全部已讀</button>` : ""}
        </div>
        <div class="bell-menu-list">${listHTML}</div>
        <div class="bell-menu-foot">
          <button type="button" class="bell-mini-btn" onclick="toggleNotifSound(event)">${soundEnabled ? "🔊 提示音：開" : "🔇 提示音：關"}</button>
          <button type="button" class="bell-mini-btn" onclick="requestDesktopNotifPerm(event)">${deskBtnLabel}</button>
        </div>
      </div>
    `;
  }

  window.toggleCosmosBell = function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    bellOpen = !bellOpen;
    renderBellUI();
  };

  window.markAllNotifsRead = function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    notifItems.forEach(x => { x.unread = false; });
    saveNotifs();
    renderBellUI();
  };

  window.toggleNotifSound = function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    soundEnabled = !soundEnabled;
    try { localStorage.setItem(LS_SOUND, soundEnabled ? "1" : "0"); } catch (e) {}
    if (soundEnabled) playGentleChime();
    renderBellUI();
  };

  window.requestDesktopNotifPerm = async function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    if (typeof Notification === "undefined") return;
    try {
      await Notification.requestPermission();
      renderBellUI();
    } catch (e) {}
  };

  window.openNotifItem = function (id, mode) {
    const it = notifItems.find(x => x.id === id);
    if (!it) return;
    it.unread = false;
    bellOpen = false;
    saveNotifs();
    renderBellUI();

    if (mode === "file" && it.output_file && typeof window.openRunArtifact === "function") {
      window.openRunArtifact(it.output_file);
      return;
    }
    if (typeof window.switchView === "function") window.switchView("office");
    if (it.agent_id && typeof window.openMemberProgress === "function") {
      setTimeout(() => window.openMemberProgress(it.agent_id), 60);
    }
  };

  window.notifyCosmosRunFinished = function (run) {
    if (!run || !run.id || seenRunIds.has(run.id)) return;
    if (run.status !== "done" && run.status !== "error") return;
    seenRunIds.add(run.id);

    const dur = run.duration_ms ? `${(run.duration_ms / 1000).toFixed(1)}s` : "";
    const tok = run.tokens_total ? `${Number(run.tokens_total).toLocaleString()} tok` : "";
    const meta = [run.engine_label || run.engine_actual || "", dur, tok].filter(Boolean).join(" · ");
    const timeStr = new Intl.DateTimeFormat("zh-TW", {
      timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false
    }).format(new Date());

    const item = {
      id: run.id,
      agent_id: run.agent_id || "cosmo",
      agent_name: run.agent_name || run.agent_id || "宇宙同事",
      status: run.status,
      task_text: run.status === "done"
        ? (run.task_text || "任務已完成")
        : `執行失敗：${run.error || run.task_text || "請查看執行紀錄"}`,
      output_file: run.output_file || "",
      meta_text: meta || "剛才完成",
      time_str: timeStr,
      unread: true
    };

    notifItems.unshift(item);
    notifItems = notifItems.slice(0, 25);
    saveNotifs();
    renderBellUI();
    showToastCard(item);
    playGentleChime();
    fireDesktopNotification(item);
  };

  function handleRunsUpdated({ runs, newlyFinished, initialSeed }) {
    if (initialSeed) {
      // Mark already-finished historical runs as seen so page load never spams
      (runs || []).forEach(x => {
        if (x && x.id && x.status !== "running") seenRunIds.add(x.id);
      });
      saveNotifs();
      return;
    }
    (newlyFinished || []).forEach(finished => {
      if (finished) window.notifyCosmosRunFinished(finished);
    });
  }

  function init() {
    injectStyles();
    renderBellUI();
    if (window.CosmosBus) {
      window.CosmosBus.on("runs:updated", handleRunsUpdated);
    }
    setTimeout(renderBellUI, 750);
  }

  init();
})();
