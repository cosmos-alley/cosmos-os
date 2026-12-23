/*
 * Cosmos OS 前端共用核心（cosmos-core.js）
 * 1. CosmosCore：統一 HTML 跳脫（esc）、Markdown 預覽渲染（renderMarkdown）、智慧中文斷行、6 部門編制常數
 * 2. CosmosBus：統一事件匯流排（view:change / speaker:change / approval:change / runs:updated / engines:updated / modal:open / modal:close），
 *    取代過去 8 層 window.switchView 連環覆寫（monkey-patch 鏈），消除載入順序依賴與單點故障
 * 3. CosmosPoller：單一自適應輪詢器（有任務執行中 2.5s、全待命 20s、分頁隱藏時完全暫停、切回焦點立即同步），
 *    取代過去 4 支檔案各自跑 setInterval 的重複請求
 */
(function () {
  const DEPT_META = [
    { key: "exec",     title: "👑 總長辦公室", sub: "全局決策・跨部門統籌", dot: "#eab308", agents: ["cosmo"] },
    { key: "strategy", title: "🧭 策略情報部", sub: "情報轉策略・競品輿情", dot: "#22c55e", agents: ["polaris", "orion"] },
    { key: "mkt",      title: "🎨 行銷內容部", sub: "文案飛輪・數據復盤品管", dot: "#8b5cf6", agents: ["lyra", "vega"] },
    { key: "media",    title: "🎬 媒體製片部", sub: "視覺設計・短影音與 YT", dot: "#ec4899", agents: ["aura", "nova"] },
    { key: "biz",      title: "🤝 業務合作部", sub: "KOL 合作・報價與廣告", dot: "#f97316", agents: ["juno"] },
    { key: "it",       title: "💻 資訊工程部", sub: "系統開發・資安與轉換", dot: "#3b82f6", agents: ["atlas"] }
  ];

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** Safe string escaping for single-quoted JS arguments inside double-quoted HTML event attributes (onclick="fn('...')"). */
  function escJs(str) {
    return String(str || "")
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\r/g, "")
      .replace(/\n/g, "\\n")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtSize(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatInlineMd(raw) {
    let s = esc(raw);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    return s;
  }

  function renderMarkdown(mdText) {
    let text = String(mdText || "");
    let frontHtml = "";
    const fm = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/);
    if (fm) {
      const pairs = fm[1].split("\n").filter(Boolean).slice(0, 8).map(l => esc(l)).join(" · ");
      frontHtml = `<div style="font-size:11px;color:#71717a;background:#f5f4f0;padding:7px 11px;border-radius:8px;margin-bottom:14px;line-height:1.5;">${pairs}</div>`;
      text = text.slice(fm[0].length);
    }
    // Extraction markers such as <!-- PUBLISH:THREADS --> are for the backend, not for readers
    text = text.replace(/<!--[\s\S]*?-->/g, "");
    const lines = text.split("\n");
    const out = [];
    let inUl = false;
    let inTable = false;
    let tableRows = [];

    const flushUl = () => { if (inUl) { out.push("</ul>"); inUl = false; } };
    const flushTable = () => {
      if (!inTable) return;
      const valid = tableRows.filter(r => !/^[\s|:-]+$/.test(r));
      if (valid.length) {
        const parseRow = r => r.replace(/^\||\|$/g, "").split("|").map(c => c.trim());
        const head = parseRow(valid[0]);
        const body = valid.slice(1).map(parseRow);
        out.push(
          "<table><thead><tr>" + head.map(c => `<th>${formatInlineMd(c)}</th>`).join("") + "</tr></thead><tbody>" +
          body.map(r => "<tr>" + r.map(c => `<td>${formatInlineMd(c)}</td>`).join("") + "</tr>").join("") +
          "</tbody></table>"
        );
      }
      tableRows = [];
      inTable = false;
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
        flushUl();
        inTable = true;
        tableRows.push(line.trim());
        continue;
      } else {
        flushTable();
      }
      if (!line.trim()) { flushUl(); continue; }
      if (/^---+$/.test(line.trim())) {
        flushUl();
        out.push("<hr style='border:none;border-top:1px solid #e4e2da;margin:12px 0;'/>");
      } else if (line.startsWith("### ")) {
        flushUl(); out.push(`<h3>${formatInlineMd(line.slice(4))}</h3>`);
      } else if (line.startsWith("## ")) {
        flushUl(); out.push(`<h2>${formatInlineMd(line.slice(3))}</h2>`);
      } else if (line.startsWith("# ")) {
        flushUl(); out.push(`<h1>${formatInlineMd(line.slice(2))}</h1>`);
      } else if (line.startsWith("> ")) {
        flushUl(); out.push(`<blockquote>${formatInlineMd(line.slice(2))}</blockquote>`);
      } else if (/^\s*[-*]\s+/.test(line)) {
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push(`<li>${formatInlineMd(line.replace(/^\s*[-*]\s+/, ""))}</li>`);
      } else if (/^\s*\d+\.\s+/.test(line)) {
        if (!inUl) { out.push("<ul>"); inUl = true; }
        out.push(`<li>${formatInlineMd(line.replace(/^\s*\d+\.\s+/, ""))}</li>`);
      } else {
        flushUl(); out.push(`<p>${formatInlineMd(line)}</p>`);
      }
    }
    flushUl();
    flushTable();
    return frontHtml + (out.join("\n") || "<p style='color:#71717a;'>（空白文件）</p>");
  }

  function formatReadableParagraphs(raw) {
    let s = String(raw || "").replace(/\r\n?/g, "\n").trim();
    if (!s) return "";
    const outLines = [];
    for (const rawLine of s.split("\n")) {
      let line = rawLine.trim();
      if (!line) { outLines.push(""); continue; }
      line = line.replace(
        /([。！？])\s*(?=(?:第[一二三四五六七八九十\d]+[，,、：:\s]|首先[，,、]|其次[，,、]|最後[，,、]|另外[，,、：:]|總結[，,、：:]|補充[，,、：:]|建議[，,、：:]|[①②③④⑤⑥⑦⑧⑨⑩]|\d+[\.、\)）]\s*|[-•▪]\s+|📋|✅|⚠️|❌))/g,
        "$1\n"
      );
      for (const seg of line.split("\n")) {
        let cur = seg.trim();
        while (cur.length > 88) {
          let cut = -1;
          for (let idx = 50; idx < Math.min(cur.length - 12, 92); idx++) {
            if ("。！？".includes(cur[idx])) { cut = idx + 1; break; }
          }
          if (cut === -1) break;
          outLines.push(cur.slice(0, cut).trim());
          cur = cur.slice(cut).trim();
        }
        if (cur) outLines.push(cur);
      }
    }
    return outLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // ================= UNIFIED EVENT BUS =================
  const listeners = new Map();

  const CosmosBus = {
    on(event, fn) {
      if (typeof fn !== "function") return () => {};
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => CosmosBus.off(event, fn);
    },
    off(event, fn) {
      const set = listeners.get(event);
      if (set) set.delete(fn);
    },
    emit(event, detail) {
      const set = listeners.get(event);
      if (!set || set.size === 0) return;
      for (const fn of Array.from(set)) {
        try {
          fn(detail);
        } catch (err) {
          console.error(`[CosmosBus:${event}]`, err);
        }
      }
    }
  };

  const VALID_VIEWS = new Set(["hub", "office", "sops", "publish", "outputs", "skills", "calendar", "home"]);

  const CosmosRouter = {
    parseHash(rawHash) {
      const h = String(rawHash != null ? rawHash : (typeof location !== "undefined" ? location.hash : "")).replace(/^#\/?/, "").trim();
      if (!h) return { view: "", sub: "" };
      const [v, sub = ""] = h.split("/");
      const view = VALID_VIEWS.has(v) ? v : "";
      return { view, sub: decodeURIComponent(sub || "") };
    },
    getInitialView() {
      const parsed = this.parseHash();
      if (parsed.view) return parsed.view;
      try {
        const saved = sessionStorage.getItem("cosmos_last_view") || "";
        if (VALID_VIEWS.has(saved)) return saved;
      } catch (e) {}
      return "hub";
    },
    syncHash(view, sub) {
      if (typeof history === "undefined" || typeof location === "undefined") return;
      if (!VALID_VIEWS.has(view)) return;
      try { sessionStorage.setItem("cosmos_last_view", view); } catch (e) {}
      const cur = this.parseHash();
      const effSub = sub !== undefined ? String(sub || "") : (cur.view === view ? cur.sub : "");
      const nextHash = effSub ? `#${view}/${encodeURIComponent(effSub)}` : `#${view}`;
      if (location.hash !== nextHash) {
        try {
          history.replaceState(null, "", nextHash);
        } catch (e) {
          location.hash = nextHash;
        }
      }
    }
  };

  function installCoreHooks() {
    if (window.__cosmosCoreHooksInstalled) return;
    window.__cosmosCoreHooksInstalled = true;

    if (typeof window.switchView === "function") {
      const baseSwitchView = window.switchView;
      window.switchView = function (view) {
        const prevView = typeof currentView !== "undefined" ? currentView : "";
        const res = baseSwitchView.apply(this, arguments);
        CosmosRouter.syncHash(view);
        CosmosBus.emit("view:change", { view, prevView });
        return res;
      };
    }

    if (typeof window !== "undefined") {
      window.addEventListener("hashchange", () => {
        const parsed = CosmosRouter.parseHash();
        if (!parsed.view) return;
        if (typeof window.switchView === "function" && (typeof currentView === "undefined" || currentView !== parsed.view)) {
          window.switchView(parsed.view);
        } else {
          CosmosBus.emit("view:change", { view: parsed.view, prevView: parsed.view, sub: parsed.sub });
        }
      });
    }

    if (typeof window.switchSpeaker === "function") {
      const baseSwitchSpeaker = window.switchSpeaker;
      window.switchSpeaker = function (id, customMsg) {
        const prevAgentId = typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "";
        const res = baseSwitchSpeaker.apply(this, arguments);
        CosmosBus.emit("speaker:change", { agentId: id, prevAgentId, customMsg });
        return res;
      };
    }

    if (typeof window.decideApproval === "function") {
      const baseDecide = window.decideApproval;
      window.decideApproval = function (id, ok) {
        const snapshot = (typeof approvals !== "undefined" && Array.isArray(approvals))
          ? (approvals.find(a => a && a.id === id) || null)
          : null;
        const res = baseDecide.apply(this, arguments);
        CosmosBus.emit("approval:change", { id, approved: !!ok, approval: snapshot });
        return res;
      };
    }

    if (typeof window.openModal === "function") {
      const baseOpenModal = window.openModal;
      window.openModal = function (id) {
        CosmosBus.emit("modal:beforeOpen", { id });
        const res = baseOpenModal.apply(this, arguments);
        CosmosBus.emit("modal:open", { id });
        return res;
      };
    }

    if (typeof window.closeModal === "function") {
      const baseCloseModal = window.closeModal;
      window.closeModal = function (id) {
        const res = baseCloseModal.apply(this, arguments);
        CosmosBus.emit("modal:close", { id });
        return res;
      };
    }
  }

  // ================= UNIFIED ADAPTIVE POLLER =================
  const FAST_INTERVAL_MS = 2500;
  const IDLE_INTERVAL_MS = 20000;
  const ENGINE_TTL_MS = 25000;

  let pollTimer = null;
  let inFlight = false;
  let initialSeeded = false;
  let knownRunningIds = new Set();
  let lastRuns = [];
  let lastActive = [];
  let lastEnginesFetchAt = 0;

  function scheduleNext(hasActive) {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (typeof document !== "undefined" && document.hidden) return;
    const delay = hasActive ? FAST_INTERVAL_MS : IDLE_INTERVAL_MS;
    pollTimer = setTimeout(() => CosmosPoller.triggerNow(), delay);
  }

  const CosmosPoller = {
    trackRun(runId) {
      if (runId) knownRunningIds.add(runId);
      scheduleNext(true);
    },
    getRecentRuns() {
      return lastRuns;
    },
    getActiveRuns() {
      return lastActive;
    },
    async refreshEngines() {
      try {
        const r = await fetch("/api/engines", { cache: "no-store" });
        if (r.ok) {
          const ed = await r.json();
          lastEnginesFetchAt = Date.now();
          if (ed && ed.engines) {
            CosmosBus.emit("engines:updated", { engines: ed.engines });
          }
        }
      } catch (e) {}
    },
    async triggerNow(opts) {
      if (inFlight) return;
      const forceEngines = Boolean(opts && opts.includeEngines);
      const now = Date.now();
      const shouldFetchEngines = forceEngines || (now - lastEnginesFetchAt >= ENGINE_TTL_MS);

      inFlight = true;
      let hasActive = false;
      try {
        const reqs = [fetch("/api/runs", { cache: "no-store" })];
        if (shouldFetchEngines) reqs.push(fetch("/api/engines", { cache: "no-store" }));
        const results = await Promise.all(reqs);

        const runsRes = results[0];
        if (runsRes && runsRes.ok) {
          const rd = await runsRes.json();
          const runs = Array.isArray(rd.runs) ? rd.runs : [];
          const active = Array.isArray(rd.active) ? rd.active : [];
          const activeIds = new Set(active.map(r => r.id));
          hasActive = activeIds.size > 0;

          const newlyFinished = [];
          const wasInitial = !initialSeeded;
          if (!initialSeeded) {
            runs.forEach(r => {
              if (r.status === "running") knownRunningIds.add(r.id);
            });
            initialSeeded = true;
          } else {
            activeIds.forEach(id => knownRunningIds.add(id));
            for (const prevId of Array.from(knownRunningIds)) {
              if (!activeIds.has(prevId)) {
                knownRunningIds.delete(prevId);
                const fin = runs.find(r => r.id === prevId);
                if (fin) newlyFinished.push(fin);
              }
            }
          }

          lastRuns = runs;
          lastActive = active;
          CosmosBus.emit("runs:updated", {
            runs,
            active,
            newlyFinished,
            initialSeed: wasInitial
          });
        }

        if (shouldFetchEngines && results[1] && results[1].ok) {
          const ed = await results[1].json();
          lastEnginesFetchAt = Date.now();
          if (ed && ed.engines) {
            CosmosBus.emit("engines:updated", { engines: ed.engines });
          }
        }
      } catch (e) {
      } finally {
        inFlight = false;
        scheduleNext(hasActive);
      }
    },
    start() {
      if (this._started) return;
      this._started = true;
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", () => {
          if (document.hidden) {
            if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
          } else {
            this.triggerNow({ includeEngines: true });
          }
        });
      }
      if (typeof window !== "undefined") {
        window.addEventListener("focus", () => {
          if (typeof document === "undefined" || !document.hidden) {
            this.triggerNow({ includeEngines: true });
          }
        });
      }
      this.triggerNow({ includeEngines: true, initial: true });
    }
  };

  // ================= STATE SAVER =================
  /*
   * 網頁存檔只送「這個分頁自己改過的項目」，不再把整份清單寫回去。
   * 原因：整份寫回會蓋掉剛才由 AI 完工、其他分頁或指令新增的資料。
   * 用法：從伺服器拿到資料後 track(資料)，要存檔時 save(目前資料)。
   */
  function createStateSaver() {
    const base = {};
    const clone = v => JSON.parse(JSON.stringify(v));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    function diff(before, now) {
      if (Array.isArray(now)) {
        const old = new Map((before || []).map(x => [x.id, x]));
        const ids = now.map(x => x.id);
        const set = now.filter(x => !same(old.get(x.id), x));
        const remove = [...old.keys()].filter(id => !ids.includes(id));
        const moved = !same([...old.keys()].filter(id => ids.includes(id)), ids.filter(id => old.has(id)));
        return set.length || remove.length || moved ? { set, remove, order: ids } : null;
      }
      const prev = before || {};
      const set = {};
      Object.keys(now).forEach(k => { if (!same(prev[k], now[k])) set[k] = now[k]; });
      const remove = Object.keys(prev).filter(k => !(k in now));
      return Object.keys(set).length || remove.length ? { set, remove } : null;
    }

    return {
      track(state) {
        Object.entries(state || {}).forEach(([k, v]) => { if (v && typeof v === "object") base[k] = clone(v); });
      },
      async save(state) {
        const patch = {};
        const undo = {};
        Object.entries(state).forEach(([k, v]) => {
          if (!v || typeof v !== "object") return;
          const d = diff(base[k], v);
          if (!d) return;
          patch[k] = clone(d);
          undo[k] = [base[k], clone(v)];
          base[k] = undo[k][1];
        });
        if (!Object.keys(patch).length) return true;
        try {
          const r = await fetch("/api/state", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ patch })
          });
          if (r.ok) return true;
        } catch (e) {}
        // 沒存成功就退回原本的比對基準，下次存檔會再送一次。
        Object.entries(undo).forEach(([k, [old, sent]]) => { if (base[k] === sent) base[k] = old; });
        return false;
      }
    };
  }

  window.CosmosState = createStateSaver();
  window.CosmosCore = {
    createStateSaver,
    DEPT_META,
    esc,
    escJs,
    fmtSize,
    renderMarkdown,
    formatReadableParagraphs
  };
  window.CosmosBus = CosmosBus;
  window.CosmosPoller = CosmosPoller;
  window.CosmosRouter = CosmosRouter;
  window.formatReadableParagraphs = formatReadableParagraphs;

  installCoreHooks();
  if (typeof document !== "undefined" && document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => CosmosPoller.start());
  } else {
    CosmosPoller.start();
  }
})();
