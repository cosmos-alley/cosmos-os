/*
 * Cosmos OS 波次 C 效率強化模組（hub-cmd-ext.js）
 * 1. 00 HUB CEO 早安晨報：
 *    - 頂部全域快速交辦欄（不需先進辦公室即可指定同事開討論／派工）
 *    - 今日晨報雙卡：📌 待你拍板（直達預覽／核准／退回）＋ 📦 最近新產出文件（點擊直開閱讀器）
 *    - 動態更新 02 HOME 卡片真實習慣打卡數（取代靜態假數字）
 * 2. 全域 Cmd+K / Ctrl+K 命令面板：
 *    - 一鍵模糊搜尋並跳轉：頁面導覽 / 9 位宇宙同事 / 待拍板事項 / 輸出文件 / 100+ Skills
 *    - 支援 ↑↓ 鍵盤導覽、Enter 執行、Esc 關閉
 * 3. 核准連動待辦閉環：
 *    - 核准放行任何待確認事項時，自動比對並打勾 HUB 對應待辦（附 5.5 秒復原 Toast）
 */
(function () {
  const Core = window.CosmosCore || {};
  const Bus = window.CosmosBus;
  const esc = Core.esc || function (s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };
  const escJs = Core.escJs || esc;

  let cachedOutputs = [];
  let cachedOutputsTotal = 0;
  let lastOutputsFetchAt = 0;
  let cmdOpen = false;
  let cmdQuery = "";
  let cmdIndex = 0;
  let cmdItems = [];
  let lastAutoCheckedIds = [];
  let autoCheckTimer = null;
  let onboardingCfg = null;
  let forceShowOnboarding = false;

  function injectStyles() {
    if (document.getElementById("cosmosHubCmdStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosHubCmdStyle";
    style.textContent = `
      /* ================= 1. HUB QUICK COMMAND BAR ================= */
      .hub-quick-bar {
        display: flex;
        align-items: center;
        gap: 8px;
        background: #ffffff;
        border: 1.5px solid #e2dfd5;
        border-radius: 16px;
        padding: 9px 12px;
        margin-bottom: 18px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.035);
        flex-wrap: wrap;
        transition: border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .hub-quick-bar:focus-within {
        border-color: #18181b;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.07);
      }
      .hub-quick-sel {
        border: 1px solid #d4d1c7;
        background: #fbfaf7;
        color: #18181b;
        border-radius: 10px;
        padding: 7px 10px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        flex-shrink: 0;
      }
      .hub-quick-inp {
        flex: 1 1 260px;
        min-width: 180px;
        border: none;
        background: transparent;
        font-size: 13.5px;
        color: #18181b;
        padding: 6px 6px;
        outline: none;
      }
      .hub-quick-inp::placeholder { color: #8c897f; }
      .hub-kbd-btn {
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border: 1px solid #d4d1c7;
        background: #fbfaf7;
        color: #52525b;
        border-radius: 999px;
        padding: 5px 10px;
        font-size: 11.5px;
        font-weight: 700;
        white-space: nowrap;
        transition: all 0.14s ease;
      }
      .hub-kbd-btn:hover { border-color: #18181b; color: #18181b; background: #fff; }
      .hub-kbd-chip {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        font-weight: 800;
        background: #eceae2;
        color: #18181b;
        padding: 1px 5px;
        border-radius: 5px;
      }

      /* ================= 2. HUB MORNING BRIEFING CARDS ================= */
      .hub-morning-grid {
        display: grid;
        grid-template-columns: 1.1fr 1fr;
        gap: 20px;
        margin-bottom: 20px;
      }
      @media (max-width: 920px) { .hub-morning-grid { grid-template-columns: 1fr; } }
      .hm-card {
        background: #ffffff;
        border: 1px solid #e4e2da;
        border-radius: 18px;
        padding: 18px 20px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.03);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .hm-card.has-pending {
        border-color: #fde047;
        box-shadow: 0 6px 20px rgba(202, 138, 4, 0.08);
      }
      .hm-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .hm-head h3 {
        font-size: 14.5px;
        font-weight: 800;
        color: #18181b;
        display: inline-flex;
        align-items: center;
        gap: 7px;
      }
      .hm-cnt {
        font-size: 10.5px;
        font-weight: 800;
        padding: 1px 7px;
        border-radius: 999px;
        background: #ef4444;
        color: #fff;
      }
      .hm-cnt.zero { background: #22c55e; }
      .hm-cnt.neutral { background: #eceae2; color: #3f3f46; }
      .hm-link-btn {
        cursor: pointer;
        border: none;
        background: transparent;
        color: #52525b;
        font-size: 11.5px;
        font-weight: 700;
        padding: 3px 6px;
        border-radius: 8px;
      }
      .hm-link-btn:hover { background: #f4f2ec; color: #18181b; }
      .hm-list {
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .hm-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 9px 11px;
        border-radius: 12px;
        background: #fbfaf7;
        border: 1px solid #eceae2;
        transition: all 0.14s ease;
      }
      .hm-row.clickable { cursor: pointer; }
      .hm-row:hover {
        background: #fff;
        border-color: #d4d1c7;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
      }
      .hm-row-main {
        min-width: 0;
        flex: 1;
      }
      .hm-row-title {
        font-size: 13px;
        font-weight: 700;
        color: #18181b;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .hm-row-sub {
        font-size: 11px;
        color: #71717a;
        margin-top: 2px;
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .hm-row-acts {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      .hm-mini-btn {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 999px;
        padding: 3px 9px;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
        transition: all 0.12s ease;
      }
      .hm-mini-btn:hover { border-color: #18181b; background: #f5f4f0; }
      .hm-mini-btn.ok { background: #18181b; color: #fff; border-color: #18181b; }
      .hm-mini-btn.ok:hover { opacity: 0.88; }
      .hm-empty {
        text-align: center;
        padding: 18px 12px;
        border-radius: 12px;
        background: #fbfaf7;
        color: #71717a;
        font-size: 12.5px;
      }

      /* Topbar Cmd+K Pill */
      .topbar-cmd-btn {
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 10px;
        border-radius: 999px;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #52525b;
        font-size: 11.5px;
        font-weight: 700;
        white-space: nowrap;
        transition: all 0.14s ease;
      }
      .topbar-cmd-btn:hover { border-color: #18181b; color: #18181b; background: #fbfaf7; }

      /* ================= 3. GLOBAL CMD+K COMMAND PALETTE ================= */
      .cmd-backdrop {
        position: fixed;
        inset: 0;
        z-index: 120;
        background: rgba(24, 24, 27, 0.38);
        backdrop-filter: blur(5px);
        -webkit-backdrop-filter: blur(5px);
        display: none;
        align-items: flex-start;
        justify-content: center;
        padding: 11vh 20px 24px;
      }
      .cmd-backdrop.open { display: flex; }
      .cmd-panel {
        width: 100%;
        max-width: 620px;
        background: #ffffff;
        border: 1.5px solid #18181b;
        border-radius: 20px;
        box-shadow: 0 28px 64px rgba(0, 0, 0, 0.22);
        overflow: hidden;
        display: flex;
        flex-direction: column;
        max-height: 72vh;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Inter", sans-serif;
      }
      .cmd-input-wrap {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 14px 16px;
        border-bottom: 1px solid #eceae2;
        background: #fbfaf7;
      }
      .cmd-input {
        flex: 1;
        border: none;
        background: transparent;
        font-size: 15px;
        font-weight: 600;
        color: #18181b;
        outline: none;
      }
      .cmd-input::placeholder { color: #8c897f; font-weight: 500; }
      .cmd-list {
        flex: 1;
        overflow-y: auto;
        padding: 8px;
      }
      .cmd-group-label {
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.06em;
        color: #71717a;
        padding: 8px 10px 4px;
      }
      .cmd-item {
        width: 100%;
        cursor: pointer;
        border: none;
        background: transparent;
        border-radius: 11px;
        padding: 9px 11px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        text-align: left;
        transition: background 0.1s ease;
      }
      .cmd-item:hover,
      .cmd-item.active {
        background: #f4f2ec;
      }
      .cmd-item.active {
        box-shadow: inset 0 0 0 1px #d4d1c7;
      }
      .cmd-item-left {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        flex: 1;
      }
      .cmd-item-icon {
        width: 28px;
        height: 28px;
        border-radius: 8px;
        background: #fbfaf7;
        border: 1px solid #e4e2da;
        display: grid;
        place-items: center;
        font-size: 14px;
        flex-shrink: 0;
      }
      .cmd-item-title {
        font-size: 13px;
        font-weight: 700;
        color: #18181b;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cmd-item-sub {
        font-size: 11px;
        color: #71717a;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cmd-item-tag {
        font-size: 10.5px;
        font-weight: 700;
        color: #71717a;
        background: #f5f4f0;
        border: 1px solid #e4e2da;
        border-radius: 999px;
        padding: 2px 8px;
        white-space: nowrap;
        flex-shrink: 0;
      }
      .cmd-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 8px 14px;
        border-top: 1px solid #eceae2;
        background: #fbfaf7;
        font-size: 11px;
        color: #71717a;
      }

      /* ================= 4. FIRST-RUN ROUTE-B ONBOARDING WIZARD CARD ================= */
      .onb-card {
        background: linear-gradient(135deg, #ffffff 0%, #fbfaf7 100%);
        border: 1.5px solid #18181b;
        border-radius: 18px;
        padding: 18px 20px;
        margin-bottom: 18px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.06);
      }
      .onb-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 14px;
      }
      .onb-steps {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 12px;
      }
      @media (max-width: 960px) { .onb-steps { grid-template-columns: 1fr; } }
      .onb-step {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 14px;
        padding: 13px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .onb-step.done { border-color: #86efac; background: #f0fdf4; }
      .onb-step-num {
        font-size: 11px;
        font-weight: 800;
        color: #52525b;
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .onb-inp {
        width: 100%;
        border: 1px solid #d4d1c7;
        border-radius: 9px;
        padding: 6px 9px;
        font-size: 12px;
        background: #fbfaf7;
        color: #18181b;
        outline: none;
      }
      .onb-inp:focus { border-color: #18181b; background: #fff; }
      .onb-cli-code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 10.5px;
        background: #f5f4f0;
        border: 1px solid #e4e2da;
        border-radius: 8px;
        padding: 5px 8px;
        color: #18181b;
        word-break: break-all;
      }
    `;
    document.head.appendChild(style);
  }

  function resolveAgentIdFromText(text, dept) {
    const hay = `${text || ""} ${dept || ""}`.toLowerCase();
    const rules = [
      { id: "orion",   keys: ["orion", "iris", "情報", "競品", "輿情", "seo", "受眾"] },
      { id: "polaris", keys: ["polaris", "策略", "定位", "目標"] },
      { id: "lyra",    keys: ["lyra", "maya", "寫手", "文案", "貼文", "電子報"] },
      { id: "vega",    keys: ["vega", "tess", "ada", "數據", "復盤", "品管", "報表"] },
      { id: "aura",    keys: ["aura", "leon", "視覺", "海報", "生圖", "簡報", "deck", "圖卡"] },
      { id: "nova",    keys: ["nova", "製片", "影音", "影片", "youtube", "字幕", "音樂"] },
      { id: "juno",    keys: ["juno", "jack", "業務", "kol", "網紅", "廣告", "報價", "客戶"] },
      { id: "atlas",   keys: ["atlas", "devin", "資訊", "工程", "程式", "資安", "銷售頁"] },
      { id: "cosmo",   keys: ["cosmo", "nora", "總長", "總控"] }
    ];
    for (const r of rules) {
      if (r.keys.some(k => hay.includes(k))) return r.id;
    }
    return "cosmo";
  }

  async function refreshOutputsCache(force) {
    const now = Date.now();
    if (!force && cachedOutputs.length > 0 && now - lastOutputsFetchAt < 12000) return;
    try {
      const r = await fetch("/api/outputs", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        cachedOutputs = Array.isArray(d.outputs) ? d.outputs : [];
        cachedOutputsTotal = Number(d.total || cachedOutputs.length || 0);
        lastOutputsFetchAt = Date.now();
        renderHubMorningCards();
        if (cmdOpen) renderCmdResults();
      }
    } catch (e) {}
  }

  /* ================= 1. HUB QUICK BAR + MORNING BRIEFING ================= */
  function updateLiveHomePortalBadges() {
    const badge = document.getElementById("hubHomeHabitBadge");
    if (!badge || typeof homeState === "undefined") return;
    const habits = Array.isArray(homeState.habits) ? homeState.habits : [];
    const accounts = Array.isArray(homeState.accounts) ? homeState.accounts : [];
    if (habits.length > 0) {
      let doneCnt = 0;
      let goalCnt = 0;
      habits.forEach(h => {
        const logs = h.logs || h.checks || {};
        doneCnt += Object.values(logs).filter(Boolean).length;
        goalCnt += Number(h.weekly_goal || h.goal || 3);
      });
      badge.textContent = `🏃 本週打卡 ${doneCnt}/${goalCnt} 次`;
    } else if (accounts.length > 0) {
      badge.textContent = `🏦 ${accounts.length} 個資產帳戶`;
    } else {
      badge.textContent = "🏠 習慣與生活同步";
    }
  }

  function mountHubSections() {
    const hubScroll = document.querySelector("#view-hub .hub-scroll");
    if (!hubScroll) return;

    const hero = hubScroll.querySelector(".hub-hero");
    const hubGrid = hubScroll.querySelector(".hub-grid");

    if (!document.getElementById("hubQuickCmdBar") && hero) {
      const bar = document.createElement("form");
      bar.id = "hubQuickCmdBar";
      bar.className = "hub-quick-bar";
      bar.innerHTML = `
        <select id="hubQuickAgentSel" class="hub-quick-sel" aria-label="選擇交辦對象">
          <option value="auto">👑 ${CosmosCrew.text("Cosmo 自動分流")}</option>
          <option value="polaris">🧭 ${CosmosCrew.text("Polaris 策略")}</option>
          <option value="orion">🔍 ${CosmosCrew.text("Orion 情報")}</option>
          <option value="lyra">✍️ ${CosmosCrew.text("Lyra 寫手")}</option>
          <option value="vega">📊 ${CosmosCrew.text("Vega 數據")}</option>
          <option value="aura">🎨 ${CosmosCrew.text("Aura 視覺")}</option>
          <option value="nova">🎬 ${CosmosCrew.text("Nova 製片")}</option>
          <option value="juno">🤝 ${CosmosCrew.text("Juno 業務")}</option>
          <option value="atlas">💻 ${CosmosCrew.text("Atlas 資訊")}</option>
        </select>
        <input id="hubQuickInp" class="hub-quick-inp" type="text" placeholder="今天想交辦什麼？輸入目標，直接帶你找同事開始討論..." autocomplete="off" />
        <button type="submit" class="btn-dark" style="padding:7px 14px;font-size:12px;border-radius:999px;">💬 開始討論</button>
        <button type="button" class="hub-kbd-btn" onclick="openCosmosCmdPalette()" title="全域快速搜尋同事、文件、待辦與 Skills">
          <span>🔍 搜尋</span><span class="hub-kbd-chip">⌘K</span>
        </button>
      `;
      bar.addEventListener("submit", (e) => {
        e.preventDefault();
        const inp = document.getElementById("hubQuickInp");
        const sel = document.getElementById("hubQuickAgentSel");
        const text = (inp && inp.value.trim()) || "";
        if (!text) {
          if (inp) inp.focus();
          return;
        }
        const picked = (sel && sel.value) || "auto";
        const agentId = picked === "auto" ? resolveAgentIdFromText(text, "") : picked;
        inp.value = "";

        if (typeof window.switchView === "function") window.switchView("office");
        if (typeof window.switchSpeaker === "function") window.switchSpeaker(agentId);
        if (typeof window.toggleRpgDockCollapsed === "function") window.toggleRpgDockCollapsed(false);

        setTimeout(() => {
          if (typeof window.handleOfficeDiscussSubmit === "function") {
            window.handleOfficeDiscussSubmit(text, agentId, "");
          } else {
            const rpgInp = document.getElementById("rpgInput");
            if (rpgInp) {
              rpgInp.value = text;
              rpgInp.focus();
            }
          }
        }, 60);
      });
      hero.insertAdjacentElement("afterend", bar);
    }

    if (!document.getElementById("hubMorningGrid") && hubGrid) {
      const mg = document.createElement("div");
      mg.id = "hubMorningGrid";
      mg.className = "hub-morning-grid";
      hubGrid.insertAdjacentElement("beforebegin", mg);
    }

    renderHubMorningCards();
    updateLiveHomePortalBadges();
    renderOnboardingCard();
  }

  async function refreshOnboardingConfig() {
    try {
      const r = await fetch("/api/config", { cache: "no-store" });
      if (r.ok) {
        onboardingCfg = await r.json();
        renderOnboardingCard();
      }
    } catch (e) {}
  }

  function renderOnboardingCard() {
    const hubScroll = document.querySelector("#view-hub .hub-scroll");
    if (!hubScroll) return;
    const existing = document.getElementById("hubOnboardingCard");

    if (!onboardingCfg && !forceShowOnboarding) {
      if (existing) existing.remove();
      return;
    }

    const owner = (onboardingCfg && onboardingCfg.owner_name) || "Founder";
    const company = (onboardingCfg && onboardingCfg.company_name) || "Cosmos OS";
    const engs = (onboardingCfg && onboardingCfg.engines_status) || {};
    const readyEngines = Object.values(engs).filter(e => e && e.ready);
    const dismissed = localStorage.getItem("cosmos_onboarding_dismissed") === "1";

    const needsBrand = owner === "Founder" || company === "Cosmos OS";
    const needsEngine = readyEngines.length === 0;
    const shouldShow = forceShowOnboarding || (!dismissed && (needsBrand || needsEngine));

    if (!shouldShow) {
      if (existing) existing.remove();
      return;
    }

    let card = existing;
    if (!card) {
      card = document.createElement("div");
      card.id = "hubOnboardingCard";
      card.className = "onb-card";
      const quickBar = document.getElementById("hubQuickCmdBar");
      if (quickBar) quickBar.insertAdjacentElement("beforebegin", card);
      else hubScroll.insertBefore(card, hubScroll.firstChild);
    }

    const cliBadges = ["claude", "codex", "gemini"].map(k => {
      const info = engs[k] || {};
      const ok = !!info.ready;
      return `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${ok ? "#dcfce7" : "#f4f2ec"};color:${ok ? "#166534" : "#52525b"};">${ok ? "🟢" : "⚪"} ${esc(info.name || k.toUpperCase())}</span>`;
    }).join(" ");

    card.innerHTML = `
      <div class="onb-head">
        <div>
          <div style="font-size:11px;font-weight:800;letter-spacing:0.06em;color:#71717a;">COSMOS OS · FIRST-RUN SETUP（路線 B：本機訂閱制 CLI）</div>
          <h3 style="font-size:16px;font-weight:800;margin-top:3px;color:#18181b;">🚀 3 分鐘開箱設定：免手改 JSON，立刻啟動你的個人 AI 公司</h3>
        </div>
        <button type="button" class="hm-mini-btn" onclick="dismissCosmosOnboarding()">稍後再說 ✕</button>
      </div>
      <div class="onb-steps">
        <form class="onb-step ${!needsBrand ? "done" : ""}" id="onbBrandForm">
          <div class="onb-step-num"><span>STEP 1 · 品牌大腦（免改 JSON）</span><span>${!needsBrand ? "✅ 已設定" : "填寫中"}</span></div>
          <input id="onbCompanyInp" class="onb-inp" type="text" placeholder="公司／品牌名稱（例：星光工作室）" value="${esc(company === "Cosmos OS" ? "" : company)}" required />
          <input id="onbOwnerInp" class="onb-inp" type="text" placeholder="你的稱呼（例：Alex）" value="${esc(owner === "Founder" ? "" : owner)}" required />
          <textarea id="onbSummaryInp" class="onb-inp" rows="2" placeholder="一句話介紹你的品牌、受眾或主打服務（AI 同事會自動讀取）"></textarea>
          <button type="submit" class="btn-dark" style="padding:6px 12px;font-size:11.5px;border-radius:999px;">💾 儲存品牌大腦</button>
          <div id="onbBrandMsg" style="font-size:11px;color:#15803d;"></div>
        </form>

        <div class="onb-step ${!needsEngine ? "done" : ""}">
          <div class="onb-step-num"><span>STEP 2 · 接通任一本機 CLI（路線 B）</span><span>${!needsEngine ? `✅ ${readyEngines.length} 個就緒` : "待連線"}</span></div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;">${cliBadges}</div>
          <div class="onb-cli-code">npm i -g @anthropic-ai/claude-code && claude login</div>
          <div style="font-size:11px;color:#71717a;line-height:1.45;">
            吃原本 Claude / ChatGPT / Google 訂閱免另買 API；也可點下方改貼免費 Gemini API Key。
          </div>
          <button type="button" class="hm-mini-btn ok" style="align-self:flex-start;padding:5px 11px;" onclick="if(typeof openConnectionsModal==='function') openConnectionsModal()">🔑 開啟登入與金鑰中心</button>
        </div>

        <div class="onb-step">
          <div class="onb-step-num"><span>STEP 3 · 試派第一項體驗任務</span><span>最後一步</span></div>
          <div style="font-size:12px;color:#52525b;line-height:1.55;">
            倉庫已內建 <strong>6 支 MIT 開源入門 Skills</strong>（涵蓋策略、競品、文案、數據、視覺、報價），且會自動收編你原本的 <code>~/.agents/skills</code>。
          </div>
          <button type="button" class="btn-dark" style="margin-top:auto;padding:7px 12px;font-size:11.5px;border-radius:999px;" onclick="runFirstSampleTask()">✨ 讓 ${CosmosCrew.short("cosmo")} 幫我做第一次品牌定位初檢</button>
          <button type="button" class="hm-mini-btn" style="padding:6px 11px;" onclick="switchView('sops')">🧭 選擇起點，建立自己的 SOP</button>
        </div>
      </div>
    `;

    const bf = document.getElementById("onbBrandForm");
    if (bf) {
      bf.onsubmit = async (e) => {
        e.preventDefault();
        const cVal = document.getElementById("onbCompanyInp").value.trim();
        const oVal = document.getElementById("onbOwnerInp").value.trim();
        const sVal = document.getElementById("onbSummaryInp").value.trim();
        const msgEl = document.getElementById("onbBrandMsg");
        try {
          const r = await fetch("/api/onboarding/setup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ company_name: cVal, owner_name: oVal, brand_name: cVal, brand_summary: sVal })
          });
          const d = await r.json();
          if (r.ok && d.ok) {
            if (msgEl) msgEl.textContent = "✅ 已寫入設定與 brand-profile.md！";
            await refreshOnboardingConfig();
            const heroH2 = document.querySelector(".hub-hero h2");
            if (heroH2) heroH2.textContent = `早安，${oVal}！先看今日全局再進場`;
          } else if (msgEl) {
            msgEl.style.color = "#dc2626";
            msgEl.textContent = "❌ " + (d.error || "儲存失敗");
          }
        } catch (err) {}
      };
    }
  }

  window.openCosmosOnboardingWizard = function () {
    forceShowOnboarding = true;
    if (typeof window.switchView === "function") window.switchView("hub");
    refreshOnboardingConfig();
    renderOnboardingCard();
  };

  window.dismissCosmosOnboarding = function () {
    forceShowOnboarding = false;
    try { localStorage.setItem("cosmos_onboarding_dismissed", "1"); } catch (e) {}
    const el = document.getElementById("hubOnboardingCard");
    if (el) el.remove();
  };

  window.runFirstSampleTask = function () {
    window.dismissCosmosOnboarding();
    if (typeof window.switchView === "function") window.switchView("office");
    if (typeof window.switchSpeaker === "function") window.switchSpeaker("cosmo");
    if (typeof window.toggleRpgDockCollapsed === "function") window.toggleRpgDockCollapsed(false);
    const prompt = "請根據我剛設定的品牌大腦，幫我做一次快速品牌定位初檢，並建議這週最值得先啟動的 3 個行動任務。";
    setTimeout(() => {
      if (typeof window.handleOfficeDiscussSubmit === "function") {
        window.handleOfficeDiscussSubmit(prompt, "cosmo", "");
      }
    }, 80);
  };

  function renderHubMorningCards() {
    const mg = document.getElementById("hubMorningGrid");
    if (!mg) return;

    const apList = (typeof approvals !== "undefined" && Array.isArray(approvals)) ? approvals : [];
    const apRows = apList.slice(0, 4).map(ap => {
      const aid = resolveAgentIdFromText(ap.title, ap.dept);
      return `
        <div class="hm-row">
          <div class="hm-row-main">
            <div class="hm-row-title" title="${esc(ap.title)}">${esc(ap.title)}</div>
            <div class="hm-row-sub">
              <span>📌 ${esc(ap.dept || "待確認")}</span>
              ${ap.desc ? `<span>· ${esc(String(ap.desc).slice(0, 42))}</span>` : ""}
            </div>
          </div>
          <div class="hm-row-acts">
            <button type="button" class="hm-mini-btn" onclick="openHubApprovalInDrawer('${esc(aid)}','${esc(ap.id)}')" title="進入待確認頁面檢視內容">檢視</button>
            <button type="button" class="hm-mini-btn ok" onclick="decideApproval('${esc(ap.id)}', true)" title="核准並自動勾選對應待辦">✅ 核准</button>
            <button type="button" class="hm-mini-btn" onclick="decideApproval('${esc(ap.id)}', false)" title="退回修改">✕</button>
          </div>
        </div>
      `;
    }).join("");

    const outRows = cachedOutputs.slice(0, 4).map(it => {
      const shortDate = String(it.updated_at || "").slice(5, 16);
      return `
        <div class="hm-row clickable" onclick="openOutputFromAnywhere('${escJs(it.path)}')" title="點擊直接閱讀《${esc(it.title)}》">
          <div class="hm-row-main">
            <div class="hm-row-title">${it.approval_id ? "🟡 " : "📄 "}${esc(it.title || it.filename)}</div>
            <div class="hm-row-sub">
              <span>${esc(it.agent_name || it.group || "輸出")}</span>
              ${it.brand_name ? `<span>· ${esc(it.brand_name)}</span>` : ""}
              ${shortDate ? `<span>· ${esc(shortDate)}</span>` : ""}
            </div>
          </div>
          <span style="font-size:11.5px;color:#71717a;font-weight:700;flex-shrink:0;">閱讀 →</span>
        </div>
      `;
    }).join("");

    mg.innerHTML = `
      <div class="hm-card ${apList.length > 0 ? "has-pending" : ""}">
        <div class="hm-head">
          <h3>
            <span>📌 今日待你拍板</span>
            <span class="hm-cnt ${apList.length === 0 ? "zero" : ""}">${apList.length}</span>
          </h3>
          <button type="button" class="hm-link-btn" onclick="openHubApprovalInDrawer('cosmo', null)">前往全部待確認 →</button>
        </div>
        <div class="hm-list">
          ${apRows || `<div class="hm-empty">🎉 目前沒有待拍板事項 — 所有任務暢通中！</div>`}
        </div>
      </div>

      <div class="hm-card">
        <div class="hm-head">
          <h3>
            <span>📦 最近新產出成品</span>
            <span class="hm-cnt neutral">${cachedOutputsTotal || cachedOutputs.length}</span>
          </h3>
          <button type="button" class="hm-link-btn" onclick="switchView('outputs')">全部輸出文件 →</button>
        </div>
        <div class="hm-list">
          ${outRows || `<div class="hm-empty">尚無新產出文件，透過上方快速交辦列派一個任務試試！</div>`}
        </div>
      </div>
    `;
  }

  window.openHubApprovalInDrawer = function (agentId, approvalId) {
    if (typeof window.switchView === "function") window.switchView("office");
    if (typeof window.setOfficeDrawerTab === "function") {
      window.setOfficeDrawerTab("pending", {
        agentId: agentId || "cosmo",
        scope: "all",
        highlightApprovalId: approvalId || null
      });
    } else if (typeof window.openModal === "function") {
      window.openModal("approvalModal");
    }
  };

  /* ================= 2. TOPBAR CMD+K TRIGGER + GLOBAL COMMAND PALETTE ================= */
  function mountTopbarCmdBtn() {
    const navRight = document.querySelector(".nav-right");
    if (!navRight || document.getElementById("topbarCmdKBtn")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "topbarCmdKBtn";
    btn.className = "topbar-cmd-btn";
    btn.title = "全域快速搜尋（Cmd+K / Ctrl+K）";
    btn.innerHTML = `<span>🔍</span><span class="hub-kbd-chip">⌘K</span>`;
    btn.onclick = () => window.openCosmosCmdPalette();
    const toolsWrap = document.getElementById("cosmosToolsWrap");
    if (toolsWrap) navRight.insertBefore(btn, toolsWrap);
    else navRight.appendChild(btn);
  }

  function ensureCmdPalette() {
    if (document.getElementById("cosmosCmdPalette")) return;
    const bd = document.createElement("div");
    bd.id = "cosmosCmdPalette";
    bd.className = "cmd-backdrop";
    bd.innerHTML = `
      <div class="cmd-panel" role="dialog" aria-modal="true" aria-label="Cosmos OS 全域命令面板">
        <div class="cmd-input-wrap">
          <span style="font-size:16px;">🔍</span>
          <input id="cosmosCmdInput" class="cmd-input" type="text" placeholder="搜尋同事、輸出文件、待拍板項目、Skills 或跳轉頁面..." autocomplete="off" />
          <span class="hub-kbd-chip">ESC</span>
        </div>
        <div id="cosmosCmdList" class="cmd-list"></div>
        <div class="cmd-foot">
          <span>↑↓ 移動 · Enter 執行 · Esc 關閉</span>
          <span>Cosmos OS 全域命令列</span>
        </div>
      </div>
    `;
    bd.addEventListener("click", (e) => {
      if (e.target === bd) window.closeCosmosCmdPalette();
    });
    document.body.appendChild(bd);

    const inp = document.getElementById("cosmosCmdInput");
    if (!inp) return;
    inp.addEventListener("input", () => {
      cmdQuery = inp.value;
      cmdIndex = 0;
      renderCmdResults();
    });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (cmdItems.length) {
          cmdIndex = (cmdIndex + 1) % cmdItems.length;
          renderCmdResults();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (cmdItems.length) {
          cmdIndex = (cmdIndex - 1 + cmdItems.length) % cmdItems.length;
          renderCmdResults();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const picked = cmdItems[cmdIndex];
        if (picked && typeof picked.run === "function") {
          window.closeCosmosCmdPalette();
          picked.run();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        window.closeCosmosCmdPalette();
      }
    });
  }

  function buildCmdCatalog(qRaw) {
    const q = String(qRaw || "").trim().toLowerCase();
    const match = (s) => !q || String(s || "").toLowerCase().includes(q);
    const groups = [];

    // 1. Navigation & System Actions
    const navActions = [
      { icon: "🏠", title: "總覽 HUB（早安晨報）", sub: "今日待拍板、最新產出與待辦總表", tag: "頁面", kw: "hub 總覽 首頁 晨報", run: () => switchView("hub") },
      { icon: "🏢", title: "宇宙辦公室（6 部門・9 位同事）", sub: "部門編制看板與 3D 空間舞台", tag: "頁面", kw: "office 辦公室 部門 同事", run: () => switchView("office") },
      { icon: "🧭", title: "我的 SOP（自建＋內建 12 條範本）", sub: "建立自己的 SOP，或直接用定位、競品、內容、復盤、會議、報價等範本", tag: "頁面", kw: "sop 我的 自建 建立 範本 行銷 產線 飛輪 比稿 廣告 會議 報價 定位 競品 轉換", run: () => switchView("sops") },
      { icon: "📣", title: "發文排程與官方直發（Threads / IG）", sub: "Meta / Threads 官方 API 直發、定時排程與 24h/7d 成效追蹤", tag: "頁面", kw: "publish threads ig instagram 發文 排程 直發 成效 追蹤 meta", run: () => window.openPublishSubTab ? window.openPublishSubTab("queue") : switchView("publish") },
      { icon: "🔗", title: "UTM 追蹤連結產生器與連結庫", sub: "統一 GA4 命名規範、一鍵插入貼文與匯出 CSV", tag: "工具", kw: "utm 追蹤 連結 ga4 link builder 網址 行銷", run: () => window.openPublishSubTab ? window.openPublishSubTab("utm") : switchView("publish") },
      { icon: "🖼️", title: "公開圖床與 Canva 視覺素材庫", sub: "拖拉上傳 PNG/JPG 自動轉 HTTPS 網址供 IG / Threads 直發", tag: "工具", kw: "canva image host imgbb cloudinary 圖床 圖片 上傳 素材", run: () => window.openPublishSubTab ? window.openPublishSubTab("media") : switchView("publish") },
      { icon: "📦", title: "輸出文件總表", sub: "集中閱覽、編輯與節點拖拉所有 AI 產出", tag: "頁面", kw: "outputs 輸出 文件 報告 檔案", run: () => switchView("outputs") },
      { icon: "📅", title: "日曆行程", sub: "同步 Google 日曆與本機排程", tag: "頁面", kw: "calendar 日曆 行程", run: () => switchView("calendar") },
      { icon: "🏡", title: "居家管家與財務規劃", sub: "記帳、預算、習慣打卡與採購清單", tag: "頁面", kw: "home finance 居家 管家 財務 記帳", run: () => switchView("home") },
      { icon: "📚", title: "Skills 對應總表（BYOS）", sub: "自動收編與部門改派", tag: "頁面", kw: "skills 技能 總表", run: () => switchView("skills") },
      { icon: "🔑", title: "連線與 API 金鑰中心", sub: "管理 Claude / Gemini / Codex 與雲端串接", tag: "設定", kw: "connections api key 連線 金鑰 登入", run: () => window.openConnectionsModal && window.openConnectionsModal() },
      { icon: "🚀", title: "首次開箱設定精靈（Setup Wizard）", sub: "網頁設定品牌大腦與本機 CLI 引擎（免改 JSON）", tag: "引導", kw: "onboarding setup wizard 開箱 設定 品牌 教學", run: () => window.openCosmosOnboardingWizard && window.openCosmosOnboardingWizard() },
      { icon: "⚡", title: "本機執行紀錄（Runs）", sub: "檢視所有執行耗時、Token 與成品", tag: "紀錄", kw: "runs 執行 紀錄 log token", run: () => window.openRunsHistoryModal && window.openRunsHistoryModal() }
    ].filter(x => match(`${x.title} ${x.sub} ${x.kw}`));
    if (navActions.length) groups.push({ label: "🧭 快速導覽與系統工具", items: navActions.slice(0, q ? 6 : 5) });

    // 2. Cosmic Crew Colleagues
    if (typeof OFFICE_AGENTS !== "undefined") {
      const crew = Object.values(OFFICE_AGENTS)
        .filter(a => match(`${a.id} ${a.name} ${a.dept} ${a.task?.title || ""}`))
        .map(a => ({
          icon: a.status === "running" ? "🟢" : (a.status === "waiting" ? "🟡" : "👩‍🚀"),
          title: a.name,
          sub: `${a.dept} · ${a.task?.title || "待命中"}`,
          tag: a.engine || "AUTO",
          run: () => {
            if (typeof switchView === "function") switchView("office");
            if (typeof openMemberProgress === "function") openMemberProgress(a.id);
          }
        }));
      if (crew.length) groups.push({ label: "👩‍🚀 宇宙同事（開啟工作抽屜）", items: crew.slice(0, q ? 9 : 4) });
    }

    // 3. Pending Approvals
    if (typeof approvals !== "undefined" && Array.isArray(approvals)) {
      const aps = approvals
        .filter(ap => match(`${ap.title} ${ap.dept} ${ap.desc || ""}`))
        .map(ap => {
          const aid = resolveAgentIdFromText(ap.title, ap.dept);
          return {
            icon: "📌",
            title: ap.title,
            sub: `${ap.dept || "待確認"}${ap.desc ? " · " + ap.desc : ""}`,
            tag: "待拍板",
            run: () => window.openHubApprovalInDrawer(aid, ap.id)
          };
        });
      if (aps.length) groups.push({ label: "📌 待你拍板", items: aps.slice(0, 5) });
    }

    // 4. Output Documents
    const outs = cachedOutputs
      .filter(it => match(`${it.title} ${it.filename} ${it.agent_name} ${it.brand_name}`))
      .map(it => ({
        icon: it.approval_id ? "🟡" : "📄",
        title: it.title || it.filename,
        sub: `${it.agent_name || it.group || "輸出"}${it.brand_name ? " · " + it.brand_name : ""}`,
        tag: "文件",
        run: () => window.openOutputFromAnywhere && window.openOutputFromAnywhere(it.path)
      }));
    if (outs.length) groups.push({ label: "📄 輸出文件（直接閱讀）", items: outs.slice(0, q ? 8 : 4) });

    // 5. Skills (shown when searching or top quick picks)
    if (q && typeof ALL_SKILLS !== "undefined" && Array.isArray(ALL_SKILLS)) {
      const sks = ALL_SKILLS
        .filter(s => match(`${s.name} ${s.id} ${s.desc || ""} ${s.dept || ""}`))
        .slice(0, 8)
        .map(s => ({
          icon: "📚",
          title: s.name || s.id,
          sub: s.desc || s.dept || s.id,
          tag: "派工 Skill",
          run: () => window.launchSkill && window.launchSkill(s.name, s.src, s.id, s.agent_id)
        }));
      if (sks.length) groups.push({ label: "📚 Skills 快捷派工", items: sks });
    }

    return groups;
  }

  function renderCmdResults() {
    const listEl = document.getElementById("cosmosCmdList");
    if (!listEl) return;
    const groups = buildCmdCatalog(cmdQuery);
    cmdItems = [];

    if (groups.length === 0) {
      listEl.innerHTML = `<div style="text-align:center;padding:28px 16px;color:#71717a;font-size:13px;">找不到符合「${esc(cmdQuery)}」的項目。</div>`;
      return;
    }

    let html = "";
    groups.forEach(g => {
      html += `<div class="cmd-group-label">${esc(g.label)}</div>`;
      g.items.forEach(it => {
        const idx = cmdItems.length;
        cmdItems.push(it);
        const active = idx === cmdIndex;
        html += `
          <button type="button" class="cmd-item ${active ? "active" : ""}" data-cmd-idx="${idx}">
            <div class="cmd-item-left">
              <span class="cmd-item-icon">${it.icon}</span>
              <div style="min-width:0;flex:1;">
                <div class="cmd-item-title">${esc(it.title)}</div>
                <div class="cmd-item-sub">${esc(it.sub)}</div>
              </div>
            </div>
            <span class="cmd-item-tag">${esc(it.tag)}</span>
          </button>
        `;
      });
    });

    listEl.innerHTML = html;
    listEl.querySelectorAll(".cmd-item").forEach(btn => {
      btn.addEventListener("mouseenter", () => {
        const idx = Number(btn.dataset.cmdIdx);
        if (!isNaN(idx) && idx !== cmdIndex) {
          cmdIndex = idx;
          listEl.querySelectorAll(".cmd-item").forEach(b => b.classList.toggle("active", Number(b.dataset.cmdIdx) === cmdIndex));
        }
      });
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.cmdIdx);
        const picked = cmdItems[idx];
        if (picked && typeof picked.run === "function") {
          window.closeCosmosCmdPalette();
          picked.run();
        }
      });
    });

    const activeEl = listEl.querySelector(".cmd-item.active");
    if (activeEl && typeof activeEl.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }

  window.openCosmosCmdPalette = function () {
    ensureCmdPalette();
    cmdOpen = true;
    cmdQuery = "";
    cmdIndex = 0;
    const bd = document.getElementById("cosmosCmdPalette");
    const inp = document.getElementById("cosmosCmdInput");
    if (bd) bd.classList.add("open");
    if (inp) {
      inp.value = "";
      setTimeout(() => inp.focus(), 20);
    }
    renderCmdResults();
    refreshOutputsCache(false);
  };

  window.closeCosmosCmdPalette = function () {
    cmdOpen = false;
    const bd = document.getElementById("cosmosCmdPalette");
    if (bd) bd.classList.remove("open");
  };

  /* ================= 3. AUTO-CHECK MATCHING TODO ON APPROVAL ================= */
  function extractSearchTokens(raw) {
    const clean = String(raw || "").replace(/^\[[^\]]+\]\s*/, "").trim().toLowerCase();
    const out = new Set();
    const words = clean.match(/[a-z0-9]{2,}/g) || [];
    words.forEach(w => out.add(w));
    const stop = new Set(["請幫", "幫我", "我做", "我想", "一個", "目前", "可以", "這個", "那個", "進行", "相關", "問題", "部分"]);
    const cjkRuns = clean.match(/[\u4e00-\u9fff]{2,}/g) || [];
    cjkRuns.forEach(run => {
      for (let i = 0; i < run.length - 1; i++) {
        const bg = run.slice(i, i + 2);
        if (!stop.has(bg)) out.add(bg);
      }
    });
    return Array.from(out);
  }

  function findMatchingUndoneTodos(approval) {
    if (!approval || typeof todos === "undefined" || !Array.isArray(todos)) return [];
    const hay = `${approval.title || ""} ${approval.dept || ""} ${approval.desc || ""} ${approval.file_path || ""}`.toLowerCase();
    const matched = [];
    for (const t of todos) {
      if (!t || t.done) continue;
      const tokens = extractSearchTokens(t.text);
      let score = 0;
      for (const tok of tokens) {
        if (hay.includes(tok)) {
          score += /^[a-z0-9]+$/.test(tok) ? 3 : 1;
        }
      }
      if (score >= 3) matched.push(t);
    }
    return matched;
  }

  function showAutoCheckToast(checkedTodos) {
    if (!checkedTodos.length) return;
    let el = document.getElementById("cosmosUndoToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "cosmosUndoToast";
      el.className = "cosmos-undo-toast";
      document.body.appendChild(el);
    }
    const first = String(checkedTodos[0].text || "").slice(0, 22);
    const extra = checkedTodos.length > 1 ? ` 等 ${checkedTodos.length} 項` : "";
    el.innerHTML = `<span>✅ 核准完成，已自動勾選待辦「${esc(first)}…」${esc(extra)}</span><button type="button" class="cosmos-undo-btn" onclick="undoAutoCheckTodos()">↩ 取消勾選</button>`;
    el.classList.add("show");
    clearTimeout(autoCheckTimer);
    autoCheckTimer = setTimeout(() => {
      el.classList.remove("show");
      lastAutoCheckedIds = [];
    }, 5500);
  }

  window.undoAutoCheckTodos = function () {
    if (!lastAutoCheckedIds.length || typeof todos === "undefined") return;
    lastAutoCheckedIds.forEach(id => {
      const t = todos.find(x => x.id === id);
      if (t) t.done = false;
    });
    lastAutoCheckedIds = [];
    clearTimeout(autoCheckTimer);
    const el = document.getElementById("cosmosUndoToast");
    if (el) el.classList.remove("show");
    if (typeof renderHub === "function") renderHub();
    if (typeof window.__cosmosSaveStateNow === "function") window.__cosmosSaveStateNow();
  };

  function handleApprovalChange({ approved, approval }) {
    renderHubMorningCards();
    if (!approved || !approval) return;
    const matched = findMatchingUndoneTodos(approval);
    if (matched.length > 0) {
      lastAutoCheckedIds = matched.map(t => t.id);
      matched.forEach(t => { t.done = true; });
      if (typeof renderHub === "function") renderHub();
      if (typeof window.__cosmosSaveStateNow === "function") window.__cosmosSaveStateNow();
      showAutoCheckToast(matched);
    }
  }

  function bindGlobalShortcut() {
    if (window.__cosmosCmdKeyBound) return;
    window.__cosmosCmdKeyBound = true;
    document.addEventListener("keydown", (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (cmdOpen) window.closeCosmosCmdPalette();
        else window.openCosmosCmdPalette();
      } else if (e.key === "Escape" && cmdOpen) {
        e.preventDefault();
        window.closeCosmosCmdPalette();
      }
    });
  }

  function init() {
    injectStyles();
    mountHubSections();
    mountTopbarCmdBtn();
    ensureCmdPalette();
    bindGlobalShortcut();

    if (Bus) {
      Bus.on("view:change", ({ view }) => {
        if (view === "hub") {
          mountHubSections();
          renderHubMorningCards();
          updateLiveHomePortalBadges();
          refreshOutputsCache(false);
        }
      });
      Bus.on("approval:change", handleApprovalChange);
      Bus.on("state:synced", () => {
        renderHubMorningCards();
        updateLiveHomePortalBadges();
      });
      Bus.on("runs:updated", ({ newlyFinished }) => {
        if (newlyFinished && newlyFinished.length > 0) {
          refreshOutputsCache(true);
        }
        renderHubMorningCards();
      });
    }

    refreshOutputsCache(true);
    refreshOnboardingConfig();
    setTimeout(() => {
      mountHubSections();
      mountTopbarCmdBtn();
      renderHubMorningCards();
      updateLiveHomePortalBadges();
    }, 800);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
