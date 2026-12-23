/*
 * Cosmos OS 多品牌／客戶切換器 ＋「🧭 我的 SOP」工作台（內建 12 條範本＋使用者自建）＋ AlleyVerse 橋接卡片（sop-ext.js）
 * - 頂部品牌切換器：自用品牌 vs 接案客戶一鍵切換，語氣與產出資料夾自動隔離
 * - 「🧭 我的 SOP」分頁：橫向滑動選單（滑鼠滾輪／觸控板／拖拉／左右箭頭／數字快跳）切換 SOP，下方單一聚焦工作台 ＋ 右側即時產出紀錄
 * - AlleyVerse 橋接：創辦人本機直連免付費，開源公開版採 Pro 訂閱金鑰雲端驗權解鎖
 */
(function () {
  const Bus = window.CosmosBus;
  const Poller = window.CosmosPoller;
  let brandsState = { active_brand_id: "", active_brand: null, brands: [] };
  const SOP_ID_RX = /^(sop-(0[1-9]|1[0-2])|my-[0-9a-f]{8})$/;
  let sopState = null;
  let avState = null;
  let brandMenuOpen = false;
  let sopWatchActive = false;
  let selectedSopId = "sop-04";
  let runsFilterMode = "all"; // "all" | "current"
  let railScrollLeftMemo = 0;
  let toastMemo = { until: 0, html: "" }; // a re-render right after an action must not swallow its message
  let imeComposing = false;
  let renderAfterIme = false;
  document.addEventListener("compositionstart", () => { imeComposing = true; });
  document.addEventListener("compositionend", () => {
    imeComposing = false;
    if (renderAfterIme) {
      renderAfterIme = false;
      setTimeout(() => { if (document.getElementById("view-sops")?.classList.contains("active")) renderSopView(false); }, 0);
    }
  });
  let pendingRelay = null; // { targetSop, filePath, fromSop, label }

  try {
    const saved = localStorage.getItem("cosmos_active_sop_id");
    if (saved && SOP_ID_RX.test(saved)) selectedSopId = saved;
  } catch (e) {}

  // Per-brand SOP reusable preferences (never saves one-off transcripts / raw data / long briefs)
  const SOP_PREFS_STORAGE_KEY = "cosmos_sop_prefs_v1";
  const pref = (type, ...ids) => ids.map(id => (type === "checkbox-group" ? { name: id, type } : { id, type }));
  const SOP_PREF_FIELDS = {
    "sop-01": [...pref("select", "s1Focus", "s1Stage", "s1Price", "s1Budget"), ...pref("checkbox", "s1Rescue")],
    "sop-02": pref("checkbox-group", "s2plat"),
    "sop-03": [...pref("select", "s3Mode"), ...pref("text", "s3Aud"), ...pref("checkbox", "s3Visual")],
    "sop-04": [...pref("select", "s4Cadence", "s4Pillar", "s4Format", "s4Goal"), ...pref("checkbox-group", "s4plat"), ...pref("checkbox", "s4UseMem")],
    "sop-05": pref("select", "s5Type", "s5Traffic"),
    "sop-06": [...pref("select", "s6Audience"), ...pref("checkbox", "s6MetaAds", "s6SaveFlywheel")],
    "sop-07": [...pref("select", "s7Scene", "s7Style", "s7Size"), ...pref("checkbox", "s7Notes", "s7Verify")],
    "sop-08": [...pref("select", "s8Goal"), ...pref("text", "s8Budget"), ...pref("checkbox", "s8Diagnose", "s8SaveFlywheel")],
    "sop-09": [...pref("select", "s9Type"), ...pref("text", "s9Client"), ...pref("checkbox", "s9Followup")],
    "sop-10": [...pref("select", "s10Model", "s10Mile"), ...pref("text", "s10Budget", "s10Note"), ...pref("checkbox", "s10Naming")],
    "sop-11": [...pref("select", "s11Type", "s11Ratio"), ...pref("text", "s11Dur"), ...pref("checkbox", "s11Prompts", "s11Subs")],
    "sop-12": [...pref("select", "s12Mode"), ...pref("checkbox", "s12AiSeo", "s12Verify")]
  };

  function loadAllSopPrefs() {
    try {
      const raw = localStorage.getItem(SOP_PREFS_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveAllSopPrefs(map) {
    try {
      localStorage.setItem(SOP_PREFS_STORAGE_KEY, JSON.stringify(map || {}));
    } catch (e) {}
  }

  function prefKey(brandId, sopId) {
    return `${String(brandId || "default")}::${String(sopId || "")}`;
  }

  function getBrandSopPrefs(brandId, sopId) {
    const all = loadAllSopPrefs();
    const rec = all[prefKey(brandId, sopId)];
    return rec && typeof rec === "object" ? rec : null;
  }

  function updatePrefBarDom(brandId, brandName, sopId, hasSaved) {
    const bar = document.getElementById("sopPrefBar");
    if (!bar) return;
    if (hasSaved) {
      bar.className = "sop-pref-bar saved";
      bar.innerHTML = `
        <span>💾 已自動記憶【${esc(brandName)}】的常用偏好</span>
        <button type="button" class="sop-pref-reset" onclick="resetCurrentSopPrefs('${escJs(brandId)}','${escJs(sopId)}')">↺ 還原預設</button>
      `;
    } else {
      bar.className = "sop-pref-bar";
      bar.innerHTML = `<span>💡 調整下拉選單或勾選後，會自動為【${esc(brandName)}】記住偏好（不含單次貼文草稿）</span>`;
    }
  }

  function applyAndBindSopPrefs(form, brandId, brandName, sopId) {
    const specs = SOP_PREF_FIELDS[sopId];
    if (!form || !specs || !specs.length) return;
    const saved = getBrandSopPrefs(brandId, sopId);
    if (saved) {
      specs.forEach(sp => {
        const key = sp.id || sp.name;
        if (!(key in saved)) return;
        const val = saved[key];
        if (sp.type === "checkbox-group") {
          const arr = Array.isArray(val) ? val : [];
          form.querySelectorAll(`input[name="${sp.name}"]`).forEach(cb => {
            cb.checked = arr.includes(cb.value);
          });
        } else {
          const el = form.querySelector(`#${sp.id}`);
          if (!el) return;
          if (sp.type === "checkbox") {
            el.checked = !!val;
          } else if (sp.type === "select") {
            if (Array.from(el.options).some(o => o.value === String(val))) {
              el.value = String(val);
            }
          } else {
            el.value = String(val || "");
          }
        }
      });
    }
    updatePrefBarDom(brandId, brandName, sopId, !!saved);

    const persistNow = () => {
      const snap = {};
      specs.forEach(sp => {
        if (sp.type === "checkbox-group") {
          snap[sp.name] = Array.from(form.querySelectorAll(`input[name="${sp.name}"]:checked`)).map(cb => cb.value);
        } else {
          const el = form.querySelector(`#${sp.id}`);
          if (!el) return;
          snap[sp.id] = sp.type === "checkbox" ? !!el.checked : el.value;
        }
      });
      const all = loadAllSopPrefs();
      all[prefKey(brandId, sopId)] = snap;
      saveAllSopPrefs(all);
      updatePrefBarDom(brandId, brandName, sopId, true);
    };

    specs.forEach(sp => {
      if (sp.type === "checkbox-group") {
        form.querySelectorAll(`input[name="${sp.name}"]`).forEach(cb => cb.addEventListener("change", persistNow));
      } else {
        const el = form.querySelector(`#${sp.id}`);
        if (!el) return;
        el.addEventListener(sp.type === "text" ? "input" : "change", persistNow);
      }
    });
  }

  window.resetCurrentSopPrefs = function (brandId, sopId) {
    const all = loadAllSopPrefs();
    delete all[prefKey(brandId, sopId)];
    saveAllSopPrefs(all);
    const form = document.getElementById("activeSopForm");
    if (form) form.dataset.discard = "1";
    delete formDrafts[prefKey(brandId, sopId)];
    renderSopView(false);
    showSopToast(`↺ 已將此品牌的 ${String(sopId || "").toUpperCase()} 偏好設定還原預設值。`, false);
  };

  const esc = (window.CosmosCore && window.CosmosCore.esc) || function (str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };
  const escJs = (window.CosmosCore && window.CosmosCore.escJs) || function (str) {
    return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  };

  function injectStyles() {
    if (document.getElementById("cosmosSopExtStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosSopExtStyle";
    style.textContent = `
      /* Topbar Brand Switcher */
      .brand-sw-wrap { position: relative; display: inline-flex; align-items: center; }
      .brand-sw-btn {
        display: inline-flex; align-items: center; gap: 7px;
        background: #fff; color: #18181b; border: 1.5px solid #d4d1c7;
        border-radius: 999px; padding: 5px 11px; font-size: 12px; font-weight: 700;
        cursor: pointer; transition: all 0.15s; white-space: nowrap;
      }
      .brand-sw-btn:hover { border-color: #18181b; background: #fbfaf7; }
      .brand-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
      .brand-mode-pill {
        font-size: 10px; font-weight: 800; padding: 1px 6px; border-radius: 999px;
        background: #f4f2ec; color: #52525b;
      }
      .brand-mode-pill.client { background: #e8f5ee; color: #1f5c3a; }
      .brand-sw-menu {
        position: absolute; top: calc(100% + 6px); right: 0; width: 270px;
        background: #fff; border: 1.5px solid #18181b; border-radius: 14px;
        box-shadow: 0 14px 32px rgba(0,0,0,0.14); z-index: 60; padding: 8px;
        display: none; flex-direction: column; gap: 4px;
      }
      .brand-sw-menu.open { display: flex; }
      .brand-opt {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 7px 9px; border-radius: 9px; cursor: pointer; font-size: 12px;
        border: 1px solid transparent; background: transparent; width: 100%; text-align: left;
      }
      .brand-opt:hover { background: #f5f4f0; }
      .brand-opt.active { background: #18181b; color: #fff; }
      .brand-opt.active .brand-mode-pill { background: rgba(255,255,255,0.18); color: #fff; }
      .brand-menu-div { height: 1px; background: #eceae2; margin: 4px 2px; }

      /* SOP View Layout (Compact Brand Strip + 10-SOP Sliding Rail + Focused Workspace) */
      #view-sops { background: var(--canvas-bg, #f5f4f0); }
      .sop-scroll {
        height: 100%;
        overflow-y: auto;
        padding: 12px 24px 48px;
        width: 100%;
        min-width: 0;
        box-sizing: border-box;
        max-width: 1360px;
        margin: 0 auto;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .sop-brand-strip {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
        background: #fff;
        border: 1px solid #e4e2da;
        border-left: 4px solid #B87B6F;
        border-radius: 14px;
        padding: 10px 15px;
        box-shadow: 0 3px 10px rgba(0,0,0,0.025);
      }

      /* ===== 10-SOP Horizontal Sliding Carousel ===== */
      .sop-carousel-wrap {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 18px;
        padding: 12px 14px 14px;
        box-shadow: 0 4px 16px rgba(0,0,0,0.03);
      }
      .sop-carousel-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 10px;
      }
      .sop-num-dots {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-wrap: wrap;
      }
      .sop-num-dot {
        cursor: pointer;
        border: 1px solid #e4e2da;
        background: #fbfaf7;
        color: #71717a;
        font-size: 10.5px;
        font-weight: 800;
        min-width: 26px;
        height: 22px;
        padding: 0 6px;
        border-radius: 999px;
        transition: all 0.14s ease;
      }
      .sop-num-dot:hover { border-color: #18181b; color: #18181b; background: #fff; }
      .sop-num-dot.active { background: #18181b; color: #fff; border-color: #18181b; }

      .sop-rail-shell {
        position: relative;
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .sop-rail-arrow {
        flex-shrink: 0;
        width: 32px;
        height: 76px;
        border-radius: 12px;
        border: 1.5px solid #e4e2da;
        background: #fbfaf7;
        color: #18181b;
        font-size: 20px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: all 0.14s ease;
        user-select: none;
      }
      .sop-rail-arrow:hover { border-color: #18181b; background: #fff; box-shadow: 0 4px 12px rgba(0,0,0,0.06); }
      .sop-rail-arrow:active { transform: scale(0.96); }

      .sop-rail-track {
        flex: 1;
        min-width: 0;
        display: flex;
        gap: 10px;
        overflow-x: auto;
        scroll-behavior: smooth;
        scroll-snap-type: x proximity;
        padding: 4px 2px 8px;
        cursor: grab;
        scrollbar-width: thin;
        scrollbar-color: #d4d1c7 transparent;
      }
      .sop-rail-track.dragging {
        cursor: grabbing;
        scroll-behavior: auto;
        user-select: none;
      }
      .sop-rail-track::-webkit-scrollbar { height: 6px; }
      .sop-rail-track::-webkit-scrollbar-track { background: transparent; }
      .sop-rail-track::-webkit-scrollbar-thumb { background: #d4d1c7; border-radius: 999px; }
      .sop-rail-track::-webkit-scrollbar-thumb:hover { background: #a1a1aa; }

      .sop-slide-card {
        flex: 0 0 212px;
        scroll-snap-align: center;
        cursor: pointer;
        text-align: left;
        background: #fbfaf7;
        border: 1.5px solid #e4e2da;
        border-radius: 14px;
        padding: 11px 12px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        transition: border-color 0.15s ease, background 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease;
        font-family: inherit;
      }
      .sop-slide-card:hover {
        background: #fff;
        border-color: #a1a1aa;
        transform: translateY(-1px);
      }
      .sop-slide-card.active {
        background: #fff;
        border-color: #18181b;
        box-shadow: 0 8px 20px rgba(24, 24, 27, 0.09);
        transform: translateY(-2px);
      }
      .sop-slide-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .sop-slide-code {
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.05em;
        padding: 2px 7px;
        border-radius: 999px;
        background: #eceae2;
        color: #3f3f46;
      }
      .sop-slide-card.active .sop-slide-code {
        background: #18181b;
        color: #fff;
      }
      .sop-slide-tag {
        font-size: 10px;
        font-weight: 700;
        color: #71717a;
        white-space: nowrap;
      }
      .sop-slide-title {
        font-size: 13px;
        font-weight: 800;
        color: #18181b;
        line-height: 1.35;
        display: flex;
        align-items: center;
        gap: 5px;
      }
      .sop-slide-agent {
        font-size: 11px;
        font-weight: 700;
        color: #52525b;
        margin-top: auto;
      }

      /* ===== Focused Single-SOP Workspace + Right Live Runs ===== */
      .sop-workspace-grid {
        display: grid;
        grid-template-columns: minmax(0, 1.45fr) minmax(320px, 0.95fr);
        gap: 16px;
        align-items: start;
      }
      @media (max-width: 1020px) {
        .sop-workspace-grid { grid-template-columns: 1fr; }
      }

      .sop-card {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 18px;
        padding: 18px 20px;
        box-shadow: 0 6px 20px rgba(0,0,0,0.035);
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .sop-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
      .sop-code {
        display: inline-block; font-size: 10.5px; font-weight: 800; letter-spacing: 0.06em;
        padding: 2px 9px; border-radius: 999px; background: #18181b; color: #fff; margin-bottom: 6px;
      }
      .sop-agent-pill {
        display: inline-flex; align-items: center; gap: 5px;
        font-size: 11px; font-weight: 800; padding: 4px 10px;
        border-radius: 999px; background: #f4f2ec; color: #3f3f46;
      }
      .sop-field { display: flex; flex-direction: column; gap: 5px; }
      .sop-field label { font-size: 11.5px; font-weight: 800; color: #3f3f46; }
      .sop-input, .sop-select, .sop-textarea {
        width: 100%; border: 1.5px solid #d4d1c7; border-radius: 10px; padding: 9px 11px;
        font-size: 12.5px; font-family: inherit; background: #fbfaf7; color: #18181b; box-sizing: border-box;
      }
      .sop-input:focus, .sop-select:focus, .sop-textarea:focus { outline: none; border-color: #18181b; background: #fff; }
      .sop-textarea { min-height: 110px; resize: vertical; line-height: 1.6; }
      .sop-row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
      @media (max-width: 640px) { .sop-row-2 { grid-template-columns: 1fr; } }
      .sop-checks { display: flex; flex-wrap: wrap; gap: 8px 14px; font-size: 12px; align-items: center; }
      .sop-checks label { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; cursor: pointer; }
      .sop-mem-badge {
        font-size: 11.5px; padding: 8px 11px; border-radius: 10px;
        background: #f0fdf4; border: 1px solid #bbf7d0; color: #166534;
      }
      .sop-mem-badge.empty { background: #fafaf9; border-color: #e7e5e4; color: #71717a; }
      .sop-pref-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        font-size: 11px;
        color: #71717a;
        background: #fbfaf7;
        border: 1px dashed #e4e2da;
        border-radius: 9px;
        padding: 5px 10px;
      }
      .sop-pref-bar.saved {
        background: #f0f9ff;
        border: 1px solid #bae6fd;
        color: #0369a1;
        font-weight: 700;
      }
      .sop-pref-reset {
        cursor: pointer;
        border: 1px solid #7dd3fc;
        background: #fff;
        color: #0369a1;
        border-radius: 999px;
        padding: 2px 8px;
        font-size: 10.5px;
        font-weight: 800;
        font-family: inherit;
      }
      .sop-pref-reset:hover { background: #0369a1; color: #fff; border-color: #0369a1; }
      .sop-relay-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        font-size: 11.5px;
        font-weight: 700;
        color: #166534;
        background: #f0fdf4;
        border: 1.5px solid #86efac;
        border-radius: 10px;
        padding: 7px 10px;
      }
      .sop-relay-chip {
        cursor: pointer;
        border: 1px dashed #a1a1aa;
        background: #fff;
        color: #27272a;
        border-radius: 999px;
        padding: 3px 9px;
        font-size: 10.5px;
        font-weight: 700;
        white-space: nowrap;
      }
      .sop-relay-chip:hover { border-style: solid; border-color: #18181b; background: #18181b; color: #fff; }
      .sop-starter { display: flex; flex-direction: column; gap: 5px; text-align: left; padding: 16px; border: 1.5px solid #e4e2da; border-radius: 14px; background: #fbfaf7; cursor: pointer; font-size: 14px; color: #18181b; }
      .sop-starter:hover, .sop-starter:focus-visible { border-color: #18181b; background: #fff; }
      .sop-lib-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; padding: 9px 11px; border: 1px solid #e4e2da; border-radius: 10px; font-size: 12.5px; }
      .sop-lib-row > :first-child { flex: 1 1 260px; }
      .sop-ed-title { font-size: 12.5px; color: #18181b; }
      .sop-ed-row { display: flex; gap: 6px; align-items: center; }
      .sop-ed-row .sop-input, .sop-ed-row .sop-textarea { flex: 1; min-width: 0; }
      .sop-pub-btn:disabled { opacity: 0.35; cursor: default; }
      @media (max-width: 640px) { .sop-ed-row { flex-wrap: wrap; } .sop-ed-row .sop-input { flex-basis: 100%; } }
      .sop-hint { font-size: 11px; color: #71717a; font-weight: 500; }
      .sop-skill-line { font-size: 11.5px; color: #3f3f46; font-weight: 600; line-height: 1.5; }
      .sop-drop {
        position: relative; display: flex; flex-direction: column; align-items: center; gap: 3px;
        padding: 14px 12px; border: 1.5px dashed #d4d1c7; border-radius: 10px; background: #fbfaf7;
        font-size: 12px; font-weight: 700; color: #3f3f46; text-align: center;
      }
      .sop-drop.over, .sop-drop:hover, .sop-drop:focus-within { border-color: #18181b; background: #fff; }
      .sop-drop input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
      .sop-upload-item {
        display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 5px;
        padding: 7px 10px; border: 1px solid #bbf7d0; background: #f0fdf4; border-radius: 9px; font-size: 12px;
      }
      .sop-submit {
        margin-top: 4px; width: 100%; padding: 11px 16px; border-radius: 12px;
        background: #18181b; color: #fff; border: none; font-size: 13px; font-weight: 800;
        cursor: pointer; transition: opacity 0.15s;
      }
      .sop-submit:hover { opacity: 0.88; }
      .sop-submit:disabled { opacity: 0.5; cursor: not-allowed; }
      .sop-run-item {
        display: flex; flex-direction: column; gap: 8px;
        padding: 11px 13px; border: 1px solid #e4e2da; border-radius: 12px; background: #fbfaf7;
      }
      .sop-run-item:hover { background: #fff; border-color: #d4d1c7; }
      .sop-pub-btn {
        cursor: pointer; border: 1.5px solid #d4d1c7; background: #fff; color: #18181b;
        border-radius: 999px; padding: 4px 10px; font-size: 11px; font-weight: 700; white-space: nowrap;
      }
      .sop-pub-btn:hover { border-color: #18181b; background: #fbfaf7; }
      .sop-pub-btn.primary { background: #18181b; color: #fff; border-color: #18181b; }
      .sop-pub-btn.primary:hover { opacity: 0.88; }
      .sop-pub-btn.muted { border-color: #d4d1c7; color: #71717a; }
      .av-task-row {
        display: flex; justify-content: space-between; align-items: center; gap: 10px;
        padding: 7px 0; border-bottom: 1px dashed #eceae2; font-size: 12px;
      }
      .av-task-row:last-child { border-bottom: none; }
    `;
    document.head.appendChild(style);
  }

  function mountShell() {
    injectStyles();

    const navTabs = document.querySelector(".nav-tabs");
    if (navTabs && !document.querySelector('.nav-tab[data-view="sops"]')) {
      const btn = document.createElement("button");
      btn.className = "nav-tab";
      btn.dataset.view = "sops";
      btn.textContent = "🧭 我的 SOP";
      btn.onclick = () => window.switchView("sops");
      navTabs.appendChild(btn);
    }

    const mainArea = document.querySelector(".main-area");
    if (mainArea && !document.getElementById("view-sops")) {
      const sec = document.createElement("section");
      sec.className = "view-section";
      sec.id = "view-sops";
      sec.innerHTML = `<div class="sop-scroll" id="sopViewBody"><p style="color:#71717a;">載入 SOP 中...</p></div>`;
      mainArea.appendChild(sec);
    }

    const navRight = document.querySelector(".nav-right");
    if (navRight && !document.getElementById("brandSwitcherWrap")) {
      const wrap = document.createElement("div");
      wrap.id = "brandSwitcherWrap";
      wrap.className = "brand-sw-wrap";
      navRight.insertBefore(wrap, navRight.firstChild);
      document.addEventListener("click", (e) => {
        if (brandMenuOpen && !wrap.contains(e.target)) {
          brandMenuOpen = false;
          renderBrandSwitcher();
        }
      });
    }

    if (!document.getElementById("brandEditorModal")) {
      const m = document.createElement("div");
      m.className = "modal-backdrop";
      m.id = "brandEditorModal";
      m.innerHTML = `<div class="modal-box" style="max-width:560px;" id="brandEditorModalBody"></div>`;
      m.addEventListener("click", (e) => { if (e.target === m) m.classList.remove("open"); });
      document.body.appendChild(m);
    }

    if (Bus) {
      Bus.on("view:change", ({ view }) => {
        const sopSec = document.getElementById("view-sops");
        if (sopSec) sopSec.classList.toggle("active", view === "sops");
        document.querySelectorAll(".nav-tab").forEach(b => b.classList.toggle("active", b.dataset.view === view));
        if (view === "sops") {
          const parsed = window.CosmosRouter ? window.CosmosRouter.parseHash() : { view: "", sub: "" };
          if (parsed.view === "sops" && SOP_ID_RX.test(parsed.sub)) {
            selectedSopId = parsed.sub;
            try { localStorage.setItem("cosmos_active_sop_id", selectedSopId); } catch (e) {}
          }
          if (window.CosmosRouter) window.CosmosRouter.syncHash("sops", selectedSopId);
          refreshSopView();
        }
      });

      Bus.on("runs:updated", async ({ active, newlyFinished }) => {
        const sopActive = document.getElementById("view-sops")?.classList.contains("active");
        if (!sopWatchActive && !sopActive) return;
        if (!sopWatchActive && !(active && active.length) && !(newlyFinished && newlyFinished.length)) return;
        await refreshSopView();
        if (typeof window.refreshRunningBar === "function") window.refreshRunningBar();
        const hasRunning = (sopState?.recent_sop_runs || []).some(r => r.status === "running");
        if (!hasRunning) sopWatchActive = false;
      });
    }
  }

  function renderBrandSwitcher() {
    const wrap = document.getElementById("brandSwitcherWrap");
    if (!wrap) return;
    const active = brandsState.active_brand || { id: "default", name: "品牌載入中", mode: "self", color: "#B87B6F" };
    window.__cosmosActiveBrandId = active.id;

    const opts = (brandsState.brands || []).map(b => `
      <button type="button" class="brand-opt ${b.id === active.id ? "active" : ""}" onclick="selectCosmosBrand('${escJs(b.id)}')">
        <span style="display:flex;align-items:center;gap:7px;min-width:0;">
          <span class="brand-dot" style="background:${esc(b.color || "#2D5A3D")};"></span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;">${esc(b.name)}</span>
        </span>
        <span class="brand-mode-pill ${b.mode === "client" ? "client" : ""}">${b.mode === "self" ? "自用" : "接案"}</span>
      </button>
    `).join("");

    const avBtn = avState && (avState.unlocked || avState.enabled)
      ? `<button type="button" class="brand-opt" onclick="syncAlleyverseNow(true)"><span>🔄 同步 AlleyVerse 客戶</span><span style="font-size:10px;color:#71717a;">${avState.clients_count || 0} 家</span></button>`
      : "";

    wrap.innerHTML = `
      <button type="button" class="brand-sw-btn" onclick="toggleBrandMenu(event)" title="切換自用品牌或接案客戶，語氣與產出資料夾自動隔離">
        <span class="brand-dot" style="background:${esc(active.color || "#B87B6F")};"></span>
        <span>${esc(active.name)}</span>
        <span class="brand-mode-pill ${active.mode === "client" ? "client" : ""}">${active.mode === "self" ? "自用" : "接案"}</span>
        <span style="font-size:10px;color:#71717a;">▾</span>
      </button>
      <div class="brand-sw-menu ${brandMenuOpen ? "open" : ""}">
        <div style="font-size:10.5px;font-weight:800;color:#71717a;padding:3px 7px;">切換工作品牌（語氣與檔案隔離）</div>
        ${opts}
        <div class="brand-menu-div"></div>
        <button type="button" class="brand-opt" onclick="openEditBrandModal()"><span>✏️ 編輯目前品牌</span></button>
        <button type="button" class="brand-opt" onclick="openAddBrandModal()"><span>＋ 新增品牌／接案客戶</span></button>
        ${avBtn}
      </div>
    `;
  }

  window.toggleBrandMenu = function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    brandMenuOpen = !brandMenuOpen;
    renderBrandSwitcher();
  };

  window.selectCosmosBrand = async function (brandId) {
    brandMenuOpen = false;
    try {
      const r = await fetch("/api/brands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "select", brand_id: brandId })
      });
      if (r.ok) {
        brandsState = await r.json();
        renderBrandSwitcher();
        if (typeof sayRPG === "function") {
          const b = brandsState.active_brand;
          sayRPG(`🏷️ 已切換工作品牌為【${b.name}】（${b.mode === "self" ? "自用軌道・套用個人口吻" : "接案軌道・已隔離個人口吻"}）！`);
        }
        if (typeof currentView !== "undefined" && currentView === "sops") {
          refreshSopView();
        }
      }
    } catch (e) {}
  };

  window.openAddBrandModal = () => openBrandEditor(null);
  window.openEditBrandModal = () => openBrandEditor(brandsState.active_brand);

  async function openBrandEditor(brand) {
    brandMenuOpen = false;
    renderBrandSwitcher();
    const body = document.getElementById("brandEditorModalBody");
    if (!body) return;
    const CLIENT_RULE = "【接案客戶隔離】完全對齊客戶品牌調性，嚴禁套用個人創作者口吻。";
    const SELF_RULE = "套用自有品牌口吻與自然台灣口語。";
    const mode = brand ? brand.mode : "client";
    const bound = (brand && brand.voice_skills) || [];
    body.innerHTML = `
      <h3>
        <span>${brand ? "✏️ 編輯品牌" : "🏷️ 新增品牌／接案客戶檔"}</span>
        <button type="button" class="btn-px" onclick="closeModal('brandEditorModal')">關閉 ✕</button>
      </h3>
      <p style="font-size:11.5px;color:#555;margin-bottom:10px;">${brand
        ? "修改語氣、支柱與口吻 Skill 綁定；品牌背景檔內容不會被更動。"
        : "建立後會自動在 <code>brands/</code> 產生獨立背景檔（已列入 .gitignore，不會上傳到 GitHub）。"}</p>
      <form id="brandCreateForm" style="display:flex;flex-direction:column;gap:10px;">
        <div class="sop-row-2">
          ${fld("品牌／客戶名稱", `<input id="bfName" class="sop-input" required value="${esc(brand?.name || "")}" placeholder="例如：XX 選物品牌" />`)}
          ${fld("軌道類型（決定語氣隔離）", sel("bfMode", [["client", "接案客戶（關閉個人口吻）"], ["self", "自有品牌（自用軌道）"]], mode))}
        </div>
        ${fld("語氣與紅線規則", inp("bfVoice", "", brand ? brand.voice_rule : CLIENT_RULE))}
        ${fld("內容支柱（逗號分隔）", inp("bfPillars", "", brand ? (brand.pillars || []).join(", ") : "產品賣點, 使用場景, 信任證據, 檔期活動"))}
        <div class="sop-field">
          <label>🎙️ 綁定口吻 Skill（選填，最多 4 支）</label>
          <div id="bfVoiceHint" class="sop-hint"></div>
          <div id="bfVoiceList" class="sop-checks"><span class="sop-hint">偵測本機 Skill 中...</span></div>
        </div>
        ${brand ? "" : fld("品牌簡報背景（Markdown，之後可隨時編修）", area("bfBrief", "貼上客戶產品介紹、受眾輪廓、USP 與禁語..."))}
        <div id="bfError" role="alert" style="color:#991b1b;font-size:12px;"></div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn-px" onclick="closeModal('brandEditorModal')">取消</button>
          <button type="submit" class="btn-px dark">💾 ${brand ? "儲存" : "建立並切換"}</button>
        </div>
      </form>
    `;
    const modeEl = document.getElementById("bfMode");
    const voiceEl = document.getElementById("bfVoice");
    const syncMode = () => {
      const isSelf = modeEl.value === "self";
      document.getElementById("bfVoiceHint").textContent = isSelf
        ? "不勾選時，自動掛載偵測到的口吻 Skill；都沒有就用內建自然口語規範。"
        : "接案客戶預設不套用任何口吻 Skill，只有在這裡勾選才會掛載。請只選這位客戶專屬的口吻。";
      // Swap only the stock wording; never touch a rule the user wrote
      if (voiceEl.value === (isSelf ? CLIENT_RULE : SELF_RULE)) voiceEl.value = isSelf ? SELF_RULE : CLIENT_RULE;
    };
    modeEl.addEventListener("change", syncMode);
    syncMode();

    let voiceLoaded = false;
    document.getElementById("brandCreateForm").onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById("bfName").value.trim();
      if (!name) return;
      const errBox = document.getElementById("bfError");
      errBox.textContent = "";
      const payload = {
        name, mode: modeEl.value, voice_rule: voiceEl.value.trim(),
        pillars: document.getElementById("bfPillars").value.trim(), set_active: true
      };
      if (brand) payload.id = brand.id;
      if (voiceLoaded) payload.voice_skills = Array.from(document.querySelectorAll('input[name="bfVoiceSkill"]:checked')).map(x => x.value).slice(0, 4);
      try {
        const r = await fetch("/api/brands", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "upsert", brand: payload, brief_markdown: document.getElementById("bfBrief")?.value.trim() || null })
        });
        const d = await r.json();
        if (!r.ok || !d.ok) { errBox.textContent = d.error || "儲存失敗"; return; }
        brandsState = d;
        closeModal("brandEditorModal");
        renderBrandSwitcher();
        if (typeof currentView !== "undefined" && currentView === "sops") refreshSopView();
      } catch (err) {
        errBox.textContent = "無法連線本機伺服器";
      }
    };
    if (typeof openModal === "function") openModal("brandEditorModal");

    const listEl = document.getElementById("bfVoiceList");
    try {
      const r = await fetch("/api/skills", { cache: "no-store" });
      const all = (await r.json()).skills || [];
      const found = all.filter(s => s.capabilities && "voice" in s.capabilities);
      const extra = bound.filter(id => !found.some(s => s.id === id)).map(id => {
        const hit = all.find(s => s.id === id);
        return { id, name: hit ? hit.name : `${id}（本機未安裝）` };
      });
      const rows = [...found, ...extra];
      listEl.innerHTML = rows.map(s => grp("bfVoiceSkill", s.id, bound.includes(s.id), s.name)).join("")
        || `<span class="sop-hint">本機尚未偵測到口吻類 Skill（名稱或說明含 voice／tone／口吻／語氣／口語會自動出現在這裡）。</span>`;
      voiceLoaded = true;
    } catch (e) {
      listEl.innerHTML = `<span class="sop-hint">無法讀取 Skill 清單，本次儲存不會更動綁定。</span>`;
    }
  }

  function allSops() {
    return (sopState && sopState.sops) || [];
  }
  function getSopList() {
    return allSops().filter(s => !s.hidden);
  }
  function sopCode(sopId) {
    if (String(sopId).startsWith("my-")) return "我的 SOP";
    return String(sopId || "").toUpperCase();
  }

  window.relaySopToNext = function (targetSopId, filePath, fromSopCode, label) {
    if (!targetSopId || !filePath) return;
    pendingRelay = {
      targetSop: targetSopId,
      filePath,
      fromSop: sopCode(fromSopCode) || "前序 SOP",
      label: String(label || "前序產出").slice(0, 48)
    };
    window.selectActiveSop(targetSopId, true);
    showSopToast(`🔗 已將 ${pendingRelay.fromSop} 產出接力帶入 ${targetSopId.toUpperCase()}，補上重點即可一鍵啟動！`, false);
  };

  window.clearPendingRelay = function () {
    pendingRelay = null;
    renderSopView(false);
  };

  function buildActiveSopFormHtml(sop, ctx) {
    const { b, mem, pillarOpts, intelOpts, csvOpts, defaultPeriod } = ctx;
    const prefBarHtml = SOP_PREF_FIELDS[sop.id] ? `<div id="sopPrefBar" class="sop-pref-bar"></div>` : "";
    const relayHtml = (pendingRelay && pendingRelay.targetSop === sop.id)
      ? `<div class="sop-relay-banner">
           <span>🔗 跨 SOP 接力中：已自動承接來自 <strong>${esc(pendingRelay.fromSop)}</strong> 的產出《${esc(pendingRelay.label)}》</span>
           <button type="button" class="sop-pub-btn" style="padding:2px 8px;font-size:10.5px;" onclick="clearPendingRelay()">✕ 取消承接</button>
         </div>`
      : "";
    const head = `
      <div class="sop-card-head">
        <div>
          <span class="sop-code">${esc(sop.code)} · ${esc(sop.badge || "一鍵產線")}</span>
          <h3 style="font-size:17px;font-weight:800;margin:0;color:#18181b;">${esc(sop.icon || "")} ${esc(sop.name)}</h3>
          <p style="font-size:12px;color:#71717a;margin:4px 0 0;">${esc(sop.subtitle)}</p>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          <span class="sop-agent-pill">👩‍🚀 主責：${esc(sop.agent_label || sop.agent_id)}</span>
          ${sop.custom
            ? `<button type="button" class="sop-pub-btn" onclick="openSopEditor('${escJs(sop.id)}')">✏️ 編輯</button>`
            : `<button type="button" class="sop-pub-btn" onclick="openSopEditor('', '${escJs(sop.id)}')" title="帶入這條的名稱與步驟，另外建一條自己的">✨ 照這條建一條</button>`}
          <button type="button" class="sop-pub-btn" onclick="toggleSopHidden('${escJs(sop.id)}', true)" title="收進範本庫，隨時可以再打開">🙈 隱藏</button>
        </div>
      </div>
      <div id="sopSkillLine" class="sop-skill-line"></div>
      ${prefBarHtml}
      ${relayHtml}
    `;

    const footer = (label) => `<button type="submit" class="sop-submit" id="activeSopSubmitBtn">${esc(CosmosCrew.text(label))}</button></form>`;
    const open = `<form class="sop-card" id="activeSopForm" data-sop="${esc(sop.id)}" data-brand="${esc(b.id)}">${head}`;
    const srcSelect = (id, label) => fld(label || "承接前序 SOP 產出／情報檔（選填）", `<select id="${id}" class="sop-select">${intelOpts}</select>`);
    const csvSelect = (id) => fld("從本機選擇 CSV 報表（選填）", `<select id="${id}" class="sop-select">${csvOpts}</select>`);

    if (sop.custom) {
      const control = (f) => {
        const id = `cf_${f.key}`;
        const req = f.required ? " required" : "";
        const label = `${esc(f.label)}${f.required ? "（必填）" : "（選填）"}`;
        if (f.type === "url") return urlField(id, label).replace('type="url"', `type="url"${req}`);
        return fld(label, f.type === "textarea"
          ? `<textarea id="${id}" class="sop-textarea"${req}></textarea>`
          : `<input id="${id}" class="sop-input" maxlength="600"${req} />`);
      };
      return `${open}
        ${(sop.fields || []).map(control).join("")}
        ${uploadZone("這次要用到的資料")}
        ${srcSelect("cfSource")}
        <details class="sop-hint"><summary style="cursor:pointer;">會照這 ${sop.steps.length} 個步驟執行</summary>
          <ol style="margin:6px 0 0 18px;padding:0;line-height:1.7;">${sop.steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol></details>
        ${footer(`${esc(sop.icon)} 開始執行「${esc(sop.name)}」`)}`;
    }

    if (sop.id === "sop-01") {
      return `${open}
        <div class="sop-row-2">
          ${fld("健檢切入重點", sel("s1Focus", [
            ["完整商業目標拆解＋品牌定位健檢", "完整目標拆解＋定位健檢"],
            ["先判斷卡住的是定位本身還是執行策略", "定位 vs 執行診斷"],
            ["剛接手新案／新品牌快速建立 1 頁策略共識單", "新案 Intake 策略共識單"]
          ]))}
          ${fld("品牌階段", sel("s1Stage", [["zero_to_one", "從 0 到 1"], ["scaling", "成長放量"], ["rebrand", "品牌轉型"]]))}
        </div>
        <div class="sop-row-2">
          ${fld("客單價區間", sel("s1Price", ["", "NT$500 以下", "NT$500–1,500", "NT$1,500–5,000", "NT$5,000–30,000", "NT$30,000 以上"].map(x => [x, x || "未提供"])))}
          ${fld("月行銷預算級距", sel("s1Budget", ["", "NT$1 萬以下", "NT$1–5 萬", "NT$5–15 萬", "NT$15–50 萬", "NT$50 萬以上"].map(x => [x, x || "未提供"])))}
        </div>
        ${fld("季度／年度業績或成長目標", inp("s1Goal", "例：Q2 月營收從 20 萬拉到 40 萬、名單成長 50%"))}
        ${fld("品牌／客戶現況背景與目前卡點", area("s1Bg", "貼上現況、產品線、目前卡住的地方或人力條件..."))}
        ${uploadZone("客戶品牌書（Brand Book）與資訊檔")}
        ${srcSelect("s1Source")}
        <div class="sop-checks">${chk("s1Rescue", "🧯 預算／人力被綁死，一併產出救援方案", false)}</div>
        ${footer("🧭 一鍵啟動 SOP-01 目標與定位健檢（Polaris）")}`;
    }

    if (sop.id === "sop-02") {
      return `${open}
        ${fld("競品網址（1–5 個，一行一個，執行時會實際抓取頁面）", area("s2Urls", "https://competitor-a.com\nhttps://competitor-b.com/product", 78))}
        ${fld("競品名稱或補充描述", area("s2Comp", "例：競品 A、競品 B，想拆解他們怎麼打信任跟定價...", 78))}
        ${fld("想挖掘的社群輿情／受眾痛點主題", inp("s2Sent", "例：大家最常抱怨什麼？為什麼買了又退？"))}
        ${fld("台灣輿情來源", `<div class="sop-checks">${["Threads", "IG", "Dcard", "PTT", "Google 評論", "蝦皮／電商評論"].map(x => grp("s2plat", x, true)).join("")}</div>`)}
        ${uploadZone("競品素材／留言 CSV／報告檔")}
        ${srcSelect("s2Source")}
        ${footer("🔭 一鍵啟動 SOP-02 競品拆解與反打切角（Orion）")}`;
    }

    if (sop.id === "sop-03") {
      return `${open}
        ${fld("操作模式", sel("s3Mode", [["kol", "🤝 找創作者合作（KOL／KOC）"], ["owned", "🔥 品牌自主造話題（不找網紅）"]]))}
        ${fld("檔期活動主題與目標", area("s3Brief", "例：母親節新品主推，想做一波有記憶點的社群話題，目標 300 筆訂單..."))}
        <div class="sop-row-2">
          ${fld("檔期起日", `<input type="date" id="s3Start" class="sop-input" />`)}
          ${fld("檔期迄日", `<input type="date" id="s3End" class="sop-input" />`)}
        </div>
        <div class="sop-row-2">
          ${fld("總預算", inp("s3Budget", "例：NT$150,000"))}
          ${fld("目標受眾輪廓", inp("s3Aud", "例：30–42 歲上班族媽媽，在意省時與安全感"))}
        </div>
        ${uploadZone("活動商品 DM／過往檔期資料")}
        ${srcSelect("s3Source")}
        <div class="sop-checks">${chk("s3Visual", "🎨 含視覺記憶錨點、6 變數生圖 Prompt 與 Canva KV 字數規格", true)}</div>
        ${footer("🎪 一鍵啟動 SOP-03 檔期企劃（Lyra × Aura × Juno）")}`;
    }

    if (sop.id === "sop-04") {
      return `${open}
        <div class="sop-row-2">
          ${fld("產出節奏", sel("s4Cadence", [["daily", "每日單篇快產（Daily）"], ["weekly", "每週批次 3 篇（週一／三／五・不同支柱）"]]))}
          ${fld("內容支柱", `<select id="s4Pillar" class="sop-select">${pillarOpts}</select>`)}
        </div>
        <div class="sop-row-2">
          ${fld("Threads 發文型態", sel("s4Format", [["single", "單篇（≤ 480 字）"], ["thread", "3–6 則深度串文（每則 ≤ 450 字）"]]))}
          ${fld("本篇目的／導流 CTA", sel("s4Goal", [["engage", "純互動漲粉"], ["lead", "留言領資源・導電子報"], ["convert", "導產品或服務頁"]]))}
        </div>
        ${fld("一魚多吃目標平台", `<div class="sop-checks">${[["Threads", "Threads", 1], ["IG", "IG 圖卡", 1], ["電子報", "電子報", 1], ["方格子", "方格子", 0]].map(x => grp("s4plat", x[0], !!x[2], x[1])).join("")}</div>`)}
        ${fld("今日主題、靈感碎片或想拆解的事件", area("s4Topic", "例：分享行銷人怎麼減少發文前複製貼上的時間..."))}
        ${urlField("s4Ref", "參考文章／新聞網址（選填，會實際抓取內文供評論）")}
        ${fld("導流網址（選填，自動放進文末或串文末則）", `<input type="url" id="s4Link" class="sop-input" placeholder="https://..." />`)}
        ${uploadZone("靈感筆記／逐字稿")}
        ${srcSelect("s4SourceFile")}
        <div class="sop-mem-badge ${mem.exists ? "" : "empty"}">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:700;">
            <input type="checkbox" id="s4UseMem" data-nodraft ${mem.exists ? "checked" : ""} />
            ${mem.exists
              ? `🔁 已自動掛載【${esc(b.name)}】上期數據復盤記憶（更新：${esc(mem.updated_at)}）`
              : `🔁 尚無此品牌的復盤記憶（跑完 SOP-06 後會自動回灌）`}
          </label>
        </div>
        ${footer("🚀 一鍵啟動 SOP-04 內容飛輪（Lyra）")}`;
    }

    if (sop.id === "sop-05") {
      return `${open}
        ${urlField("s5Url", "待健診頁面網址（會實際抓取 Title／H1–H3／首屏／CTA）")}
        <div class="sop-row-2">
          ${fld("檢核頁面類型", sel("s5Type", [["salespage", "商品／服務銷售頁（四項轉換判準）"], ["homepage", "品牌官網首頁（六項動線判準）"]]))}
          ${fld("主要進站流量來源", sel("s5Traffic", [["meta_cold", "Meta 冷流量廣告"], ["social_warm", "社群暖流量"], ["google_search", "Google 搜尋"]]))}
        </div>
        ${fld("目前轉換卡點（選填）", inp("s5Goal", "例：廣告有點擊但跳出高、不知道為什麼沒人填單"))}
        ${fld("或貼上草稿文案／區塊大綱", area("s5Copy", "還沒上線？貼上首屏標題、各段落文案與 CTA...", 120))}
        ${uploadZone("未上線文案／Wireframe")}
        ${srcSelect("s5Source")}
        ${footer("🧪 一鍵啟動 SOP-05 銷售頁轉換健檢（Atlas）")}`;
    }

    if (sop.id === "sop-06") {
      return `${open}
        <div class="sop-row-2">
          ${fld("復盤期間", inp("s6Period", "", defaultPeriod))}
          ${fld("輸出受眾模式", sel("s6Audience", [["internal", "內部實戰診斷版（自用）"], ["client", "客戶月報溝通版（接案）"]], b.mode === "client" ? "client" : "internal"))}
        </div>
        <div class="sop-field">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <label for="s6RawData">貼文數據表或 Meta 廣告表現（CTR / CPA / ROAS）</label>
            <button type="button" class="sop-pub-btn" onclick="loadOfficialMetrics(this)">📥 一鍵載入 Cosmos 官方直發成效</button>
          </div>
          <textarea id="s6RawData" class="sop-textarea" style="min-height:130px;" placeholder="可點右上按鈕載入本品牌官方直發成效，或貼上 Threads / IG / Meta 後台數字..."></textarea>
        </div>
        ${uploadZone("CSV／TSV 報表")}
        ${csvSelect("s6CsvFile")}
        <div class="sop-mem-badge ${mem.exists ? "" : "empty"}" style="font-weight:700;">
          ${mem.exists
            ? `🔁 將自動驗收上期實驗假設（復盤記憶更新：${esc(mem.updated_at)}）`
            : "🔁 尚無上期復盤記憶，本次會作為基準線"}
        </div>
        <div class="sop-checks" style="flex-direction:column;align-items:flex-start;gap:7px;">
          ${chk("s6MetaAds", "📊 同步納入 Meta 廣告投放與素材疲乏診斷", true)}
          ${chk("s6SaveFlywheel", `🔁 完成後自動回寫為【${esc(b.name)}】下期飛輪記憶`, true)}
        </div>
        ${footer("📊 一鍵啟動 SOP-06 數據復盤（Vega）")}`;
    }

    if (sop.id === "sop-07") {
      return `${open}
        <div class="sop-row-2">
          ${fld("簡報情境", sel("s7Scene", [["pitch", "比稿提案 Deck"], ["report", "客戶月報成效簡報（接 SOP-06）"], ["strategy", "品牌全案策略簡報"], ["intro", "產品或課程介紹"]]))}
          ${fld("頁數規模", sel("s7Size", [["lean", "精簡 10–12 頁"], ["standard", "標準 18–22 頁"], ["deep", "深度 30+ 頁"]], "standard"))}
        </div>
        ${fld("視覺美學風格", sel("s7Style", [["magazine_html", "雜誌感 HTML"], ["swiss_grid", "瑞士極簡網格"], ["cinematic_black", "電影極簡黑"], ["business_pptx", "可編輯商務 PPTX"]]))}
        ${fld("客戶 Brief", area("s7Brief", "例：客戶是新創保養品牌，下個月要比稿，產品、受眾、預算與時程...（已上傳 RFP 可只補重點）"))}
        ${uploadZone("客戶 RFP／舊簡報")}
        ${srcSelect("s7SourceFile")}
        <div class="sop-checks" style="flex-direction:column;align-items:flex-start;gap:7px;">
          ${chk("s7Notes", "🎤 附每頁口語講稿（Speaker Notes）＋客戶尖銳 Q&A 防守題 3 題", false)}
          ${chk("s7Verify", "🔎 查證引用數據與案例來源", true)}
        </div>
        ${footer("🎤 一鍵啟動 SOP-07 簡報 Deck（Aura）")}`;
    }

    if (sop.id === "sop-08") {
      return `${open}
        <div class="sop-row-2">
          ${fld("投放目標階段", sel("s8Goal", [["leads", "名單收集（看 CPL）"], ["sales", "電商轉換（看 ROAS / CPA）"], ["traffic", "流量曝光（看 CTR / CPC）"]], "sales"))}
          ${fld("投放預算", inp("s8Budget", "例：每月 10 萬，測試期 2 週"))}
        </div>
        ${urlField("s8Url", "落地頁／商品頁網址（會實際抓取賣點與價格）")}
        ${fld("產品賣點與目標受眾", area("s8Brief", "例：主打成分透明的精華液，目標 25–35 歲在意成分的消費者..."))}
        ${uploadZone("Meta CSV 報表")}
        ${csvSelect("s8CsvFile")}
        ${fld("或貼上過往投放數據（CTR / CPA / ROAS / 頻率）", area("s8RawData", "可直接從 Meta 廣告後台複製數據貼上...", 78))}
        <div class="sop-checks" style="flex-direction:column;align-items:flex-start;gap:7px;">
          ${chk("s8Diagnose", "📊 含投放後數據與素材疲乏診斷", true)}
          ${chk("s8SaveFlywheel", `🔁 完成後自動回寫為【${esc(b.name)}】下期 SOP-04 飛輪記憶`, true)}
        </div>
        ${footer("🎯 一鍵啟動 SOP-08 廣告腳本與診斷（Juno）")}`;
    }

    if (sop.id === "sop-09") {
      return `${open}
        <div class="sop-row-2">
          ${fld("會議類型", sel("s9Type", [["discovery", "初次需求會"], ["proposal", "提案討論會"], ["weekly", "週會進度會"], ["closing", "結案續約會"]], "weekly"))}
          ${fld("客戶名稱", inp("s9Client", "例：XX 選物品牌"))}
        </div>
        ${uploadZone("逐字稿（SRT／VTT／TXT／DOCX／PDF）")}
        ${fld("或貼上會議逐字稿／筆記", area("s9Transcript", "貼上錄音逐字稿或手寫筆記...", 130))}
        ${srcSelect("s9SourceFile", "快速帶入既有逐字稿檔案（選填）")}
        <div class="sop-checks">${chk("s9Followup", "✉️ 同步草擬會後確認信", true)}</div>
        ${footer("📝 一鍵啟動 SOP-09 會議紀要轉執行清單（Juno）")}`;
    }

    if (sop.id === "sop-10") {
      return `${open}
        ${fld("定位方向／客戶詢價需求", area("s10Brief", "貼上定位方向或客戶詢價需求...（已上傳詢價信可只補重點）"))}
        <div class="sop-row-2">
          ${fld("客戶預算區間", inp("s10Budget", "例：NT$8–12 萬"))}
          ${fld("合作模式", sel("s10Model", [["project", "單次專案"], ["retainer", "月費顧問"], ["performance", "成效分潤"]]))}
        </div>
        <div class="sop-row-2">
          ${fld("請款里程碑", sel("s10Mile", ["50% / 50%", "40% / 30% / 30%", "30% / 40% / 30%", "每月月初請款", "100% 預付"].map(x => [x, x])))}
          ${fld("備註（選填）", inp("s10Note", "例：預計 6 週內上線、保留 2 次修改"))}
        </div>
        ${uploadZone("客戶詢價信／RFP")}
        ${srcSelect("s10Source")}
        <div class="sop-checks">${chk("s10Naming", "✨ 含品牌命名 3 組方向", true)}</div>
        ${footer("💼 一鍵啟動 SOP-10 命名與報價 SOW（Polaris）")}`;
    }

    if (sop.id === "sop-11") {
      return `${open}
        <div class="sop-mem-badge empty">📄 產出為可開拍／生片的腳本、分鏡、Prompt 與上架文案，<strong>非直接輸出 .mp4 影片檔</strong>。</div>
        <div class="sop-row-2">
          ${fld("影片型態", sel("s11Type", [["reel_short", "短影音（Reels / Shorts / TikTok）"], ["ai_music_mv", "AI 音樂影片／情境 MV"], ["code_typewriter", "程式碼／工具操作解說片"], ["promo_explainer", "品牌／產品動態介紹片"]]))}
          ${fld("畫面比例", sel("s11Ratio", [["9:16", "9:16 直式"], ["16:9", "16:9 橫式"], ["1:1", "1:1 方形"]]))}
        </div>
        ${fld("目標長度", inp("s11Dur", "例：30 秒、60 秒、3 分鐘 MV", "45–60 秒"))}
        ${fld("影片主題構想、對標節奏或音樂情緒", area("s11Concept", "例：把一人公司那篇貼文改拍成 45 秒短影音；或一首 Lo-Fi 深夜創作風 MV..."))}
        ${uploadZone("參考腳本／SRT 字幕／歌詞 TXT")}
        ${srcSelect("s11Source")}
        <div class="sop-checks">
          ${chk("s11Prompts", "🎥 附 Style Lock 與逐鏡通用生片 Prompt", true)}
          ${chk("s11Subs", "💬 附單行 18 字繁中字幕切分稿", true)}
        </div>
        ${footer("🎬 一鍵啟動 SOP-11 影音文字企劃包（Nova）")}`;
    }

    // sop-12
    return `${open}
      <div class="sop-row-2">
        ${fld("長內容／名單經營類型", sel("s12Mode", [["seo_geo_article", "SEO＋AI 搜尋長文"], ["newsletter_issue", "品牌電子報單期"], ["email_sequence", "培育／銷售信序列（3–5 封）"], ["seo_audit", "既有頁面 SEO＋AI 搜尋健診"]]))}
        ${fld("核心關鍵字或轉換目標", inp("s12Kw", "例：一人公司 AI 工具、訂閱名單導流"))}
      </div>
      <div id="s12UrlWrap">${urlField("s12Url", "目標待健診網址（會實際抓取 Title／Meta／H1–H3／Alt 缺漏／字數）")}</div>
      ${fld("主題大綱或想強調的觀點", area("s12Brief", "想寫的長文觀點、本月想放進電子報的 3 件事..."))}
      ${uploadZone("筆記／情報／多篇貼文")}
      ${srcSelect("s12Source")}
      <div class="sop-checks">
        ${chk("s12AiSeo", "🤖 含 AI 搜尋引用直答結構", true)}
        ${chk("s12Verify", "🔎 附事實與來源風險檢查表", true)}
      </div>
      ${footer("🔎 一鍵啟動 SOP-12 SEO 長文與電子報（Orion）")}`;
  }

  // ===== Form building blocks (labels/placeholders are static; dynamic values are escaped by the caller) =====
  function fld(label, control) {
    const id = (control.match(/\sid="([^"]+)"/) || [])[1];
    const target = id && !/^<div/.test(control) ? ` for="${id}"` : "";
    return `<div class="sop-field"><label${target}>${label}</label>${control}</div>`;
  }
  function sel(id, opts, def) {
    return `<select id="${id}" class="sop-select">${opts.map(([v, t]) => `<option value="${esc(v)}" ${v === def ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  }
  function inp(id, ph, val) {
    return `<input id="${id}" class="sop-input" placeholder="${esc(ph)}" value="${esc(val || "")}" />`;
  }
  function area(id, ph, minH) {
    return `<textarea id="${id}" class="sop-textarea" ${minH ? `style="min-height:${minH}px;"` : ""} placeholder="${esc(ph)}"></textarea>`;
  }
  function chk(id, labelHtml, on) {
    return `<label><input type="checkbox" id="${id}" ${on ? "checked" : ""} /> ${labelHtml}</label>`;
  }
  function grp(name, value, on, label) {
    return `<label><input type="checkbox" name="${name}" value="${esc(value)}" ${on ? "checked" : ""} /> ${esc(label || value)}</label>`;
  }
  function urlField(id, label) {
    return `<div class="sop-field"><label for="${id}">${label}</label>
      <div style="display:flex;gap:6px;"><input type="url" id="${id}" class="sop-input" placeholder="https://..." />
      <button type="button" class="sop-pub-btn" onclick="previewSopUrl('${id}', this)">🔍 試抓</button></div>
      <div id="${id}Preview" class="sop-hint" aria-live="polite"></div></div>`;
  }

  // ===== Shared upload component =====
  const UPLOAD_ACCEPT = ".md,.txt,.csv,.tsv,.json,.srt,.vtt,.docx,.pptx,.pdf";
  const UPLOAD_MAX_FILES = 5;
  const uploadsByForm = {}; // `${brand}::${sop}` → [{path, filename, char_count, preview}] (memory only)

  function uploadZone(label) {
    return `<div class="sop-field"><label for="sopFileInput">📎 上傳檔案：${esc(label)}（選填，最多 ${UPLOAD_MAX_FILES} 個）</label>
      <div class="sop-drop" id="sopDropZone">
        <input type="file" id="sopFileInput" multiple accept="${UPLOAD_ACCEPT}" />
        <span>拖拉檔案到這裡，或點擊選擇</span>
        <span class="sop-hint">MD・TXT・CSV・TSV・JSON・SRT・VTT・DOCX・PPTX・PDF，單檔 10 MB 內</span>
      </div>
      <div id="sopUploadList"></div></div>`;
  }

  function renderUploadList(key, busyText) {
    const box = document.getElementById("sopUploadList");
    const form = document.getElementById("activeSopForm");
    if (!box || !form || prefKey(form.dataset.brand, form.dataset.sop) !== key) return;
    const list = uploadsByForm[key] || [];
    box.innerHTML = list.map((u, i) => `
      <div class="sop-upload-item">
        <div style="min-width:0;"><strong>${esc(u.filename)}</strong> <span class="sop-hint">${Number(u.char_count || 0).toLocaleString()} 字${u.truncated ? "（過長已截斷）" : ""}</span>
          <div class="sop-hint" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(u.preview)}</div></div>
        <button type="button" class="sop-pub-btn" onclick="removeSopUpload('${escJs(key)}', ${i})" aria-label="移除 ${esc(u.filename)}">✕</button>
      </div>`).join("") + (busyText ? `<div class="sop-hint" role="status">⏳ ${esc(busyText)}</div>` : "");
  }

  window.removeSopUpload = function (key, idx) {
    (uploadsByForm[key] || []).splice(idx, 1);
    renderUploadList(key);
  };

  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("無法讀取檔案"));
      fr.readAsDataURL(file);
    });
  }

  async function handleSopFiles(files, key) {
    const errors = [];
    for (const file of Array.from(files || [])) {
      const list = uploadsByForm[key] || (uploadsByForm[key] = []);
      if (list.length >= UPLOAD_MAX_FILES) { errors.push(`最多上傳 ${UPLOAD_MAX_FILES} 個檔案`); break; }
      if (file.size > 10 * 1024 * 1024) { errors.push(`${file.name}：超過 10 MB 上限`); continue; }
      renderUploadList(key, `正在抽取 ${file.name}...`);
      try {
        const r = await fetch("/api/sops/upload-source", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: file.name, data_base64: await readAsDataUrl(file) })
        });
        const d = await r.json();
        if (r.ok && d.ok) list.push(d);
        else errors.push(`${file.name}：${d.error || "上傳失敗"}`);
      } catch (e) {
        errors.push(`${file.name}：上傳失敗，請確認本機伺服器仍在執行`);
      }
    }
    renderUploadList(key);
    if (errors.length) showSopToast(`❌ ${errors.join("；")}`, true);
  }

  function bindUploadZone(form) {
    const zone = form.querySelector("#sopDropZone");
    const input = form.querySelector("#sopFileInput");
    if (!zone || !input) return;
    const key = prefKey(form.dataset.brand, form.dataset.sop);
    input.addEventListener("change", async () => {
      const files = Array.from(input.files || []);
      input.value = "";
      await handleSopFiles(files, key);
    });
    ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add("over"); }));
    ["dragleave", "drop"].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove("over"); }));
    zone.addEventListener("drop", (e) => handleSopFiles(e.dataTransfer?.files, key));
    renderUploadList(key);
  }

  window.previewSopUrl = async function (inputId, btn) {
    const box = document.getElementById(`${inputId}Preview`);
    const url = document.getElementById(inputId)?.value.trim();
    if (!box) return;
    if (!url) { box.textContent = "請先輸入網址"; return; }
    btn.disabled = true;
    box.textContent = "⏳ 正在抓取頁面...";
    try {
      const r = await fetch("/api/sops/fetch-url", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url })
      });
      const d = await r.json();
      box.textContent = d.ok
        ? `${d.thin ? "⚠️ 可讀文字極少（疑似 JS 渲染）" : "✅ 抓取成功"}｜${d.title || "（無 Title）"}｜約 ${d.text_chars} 字｜H1 ${d.h1.length} 個｜CTA ${d.ctas.length} 個｜圖片缺 alt ${d.images_missing_alt}/${d.images_total}`
        : `⚠️ ${d.error || "抓取失敗"}。仍可執行，報告會標註未抓到完整頁面。`;
    } catch (e) {
      box.textContent = "❌ 無法連線本機伺服器";
    } finally {
      btn.disabled = false;
    }
  };

  window.loadOfficialMetrics = async function (btn) {
    const ta = document.getElementById("s6RawData");
    const brandId = document.getElementById("activeSopForm")?.dataset.brand;
    if (!ta || !brandId) return;
    btn.disabled = true;
    try {
      const r = await fetch("/api/sops/official-metrics", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ brand_id: brandId })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return showSopToast(`❌ ${d.error || "載入失敗"}`, true);
      if (!d.count) return showSopToast("ℹ️ 這個品牌還沒有透過 Cosmos 官方直發的貼文。", true);
      // Replace a previously loaded table instead of stacking duplicates; keep anything typed by hand
      const START = "【Cosmos 官方直發成效】", END = "【官方成效結束】";
      const rest = ta.value.replace(new RegExp(`${START}[\\s\\S]*?${END}\\n*`, "g"), "").trim();
      ta.value = `${START}\n${d.table}\n${END}${rest ? `\n\n${rest}` : ""}`;
      showSopToast(`✅ 已載入 ${d.count} 篇官方直發成效${d.untracked ? `，其中 ${d.untracked} 篇尚未追蹤（顯示為 —，可先到發文排程更新成效）` : ""}。`);
    } catch (e) {
      showSopToast("❌ 無法連線本機伺服器。", true);
    } finally {
      btn.disabled = false;
    }
  };

  // ===== In-memory drafts: background refreshes must never wipe what the user is typing =====
  const formDrafts = {};

  function draftFields(form) {
    return Array.from(form.querySelectorAll("input, select, textarea")).filter(el => el.type !== "file" && !("nodraft" in el.dataset) && (el.id || el.name));
  }
  function snapshotDraft(form) {
    if (!form || !form.dataset.brand) return;
    const snap = {};
    draftFields(form).forEach(el => {
      const k = el.id || `${el.name}=${el.value}`;
      snap[k] = el.type === "checkbox" ? el.checked : el.value;
    });
    formDrafts[prefKey(form.dataset.brand, form.dataset.sop)] = snap;
  }
  function restoreDraft(form) {
    const snap = formDrafts[prefKey(form.dataset.brand, form.dataset.sop)];
    if (!snap) return;
    draftFields(form).forEach(el => {
      const k = el.id || `${el.name}=${el.value}`;
      if (!(k in snap)) return;
      if (el.type === "checkbox") el.checked = snap[k];
      else if (el.tagName !== "SELECT" || Array.from(el.options).some(o => o.value === snap[k])) el.value = snap[k];
    });
  }

  // ===== Mounted Skill status line =====
  function activeCapabilityFilter(sopId) {
    const on = (id) => document.getElementById(id)?.checked !== false;
    const v = (id) => document.getElementById(id)?.value || "";
    const off = new Set();
    if (sopId === "sop-03" && v("s3Mode") === "owned") off.add("kol");
    if (sopId === "sop-06" && !on("s6MetaAds")) off.add("ads");
    if (sopId === "sop-07" && !on("s7Verify")) off.add("verify");
    if (sopId === "sop-08" && !on("s8Diagnose")) off.add("analytics");
    if (sopId === "sop-11" && !on("s11Subs")) off.add("subtitle");
    if (sopId === "sop-12") {
      off.add(["newsletter_issue", "email_sequence"].includes(v("s12Mode")) ? "seo" : "email");
      if (!on("s12Verify")) off.add("verify");
    }
    return off;
  }

  function updateSkillLine(sopId) {
    const el = document.getElementById("sopSkillLine");
    if (!el) return;
    const info = (sopState?.skill_mounts || {})[sopId] || { mounts: [], missing: [] };
    const off = activeCapabilityFilter(sopId);
    const ext = (info.mounts || []).filter(m => m.external && !off.has(m.capability)).slice(0, 5);
    el.textContent = ext.length
      ? `🧩 已自動掛載 ${ext.length} 支能力 Skill（${ext.map(m => m.name).join("、")}）`
      : "🧩 使用 Cosmos 內建標準產線（安裝外部 Skill 可自動增強）";
    if ((info.missing || []).length) el.textContent += `｜⚠️ 已綁定但本機未安裝：${info.missing.join("、")}`;
  }

  function collectActiveSopPayload(sopId, brandId) {
    const relayPath = (pendingRelay && pendingRelay.targetSop === sopId) ? pendingRelay.filePath : "";
    const uploads = (uploadsByForm[prefKey(brandId, sopId)] || []).map(u => u.path);
    const val = (id) => (document.getElementById(id)?.value || "").trim();
    const on = (id) => !!document.getElementById(id)?.checked;
    const picked = (name) => Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map(x => x.value);
    // Relay is explicit, so it always travels along even when a dropdown file is also chosen
    const withSource = (elId) => {
      const files = [val(elId), relayPath, ...uploads].filter(Boolean);
      return { source_file: files[0] || "", source_files: files.slice(1) };
    };
    const base = { sop_id: sopId, brand_id: brandId };

    const own = allSops().find(x => x.id === sopId && x.custom);
    if (own) {
      return { ...base, ...withSource("cfSource"), fields: Object.fromEntries((own.fields || []).map(f => [f.key, val(`cf_${f.key}`)])) };
    }

    switch (sopId) {
      case "sop-01":
        return { ...base, ...withSource("s1Source"), focus_mode: val("s1Focus"), brand_stage: val("s1Stage"), price_band: val("s1Price"), budget_band: val("s1Budget"), revenue_goal: val("s1Goal"), background: val("s1Bg"), include_rescue: on("s1Rescue") };
      case "sop-02":
        return { ...base, ...withSource("s2Source"), competitor_urls: val("s2Urls"), competitors: val("s2Comp"), sentiment_topic: val("s2Sent"), sentiment_platforms: picked("s2plat") };
      case "sop-03":
        return { ...base, ...withSource("s3Source"), campaign_mode: val("s3Mode"), campaign_brief: val("s3Brief"), date_start: val("s3Start"), date_end: val("s3End"), total_budget: val("s3Budget"), audience: val("s3Aud"), include_visual: on("s3Visual") };
      case "sop-04": {
        const plats = picked("s4plat");
        return { ...base, ...withSource("s4SourceFile"), cadence: val("s4Cadence"), pillar: val("s4Pillar"), threads_format: val("s4Format"), post_goal: val("s4Goal"), platforms: plats.length ? plats : ["Threads", "IG"], topic_or_source: val("s4Topic"), reference_url: val("s4Ref"), cta_url: val("s4Link"), use_review_memory: on("s4UseMem") };
      }
      case "sop-05":
        return { ...base, ...withSource("s5Source"), page_url: val("s5Url"), page_type: val("s5Type"), traffic_source: val("s5Traffic"), goal_note: val("s5Goal"), page_url_or_copy: val("s5Copy") };
      case "sop-06":
        return { ...base, ...withSource("s6CsvFile"), period: val("s6Period"), audience_mode: val("s6Audience"), raw_data: val("s6RawData"), include_meta_ads: on("s6MetaAds"), save_to_flywheel: on("s6SaveFlywheel") };
      case "sop-07":
        return { ...base, ...withSource("s7SourceFile"), deck_scene: val("s7Scene"), deck_style: val("s7Style"), deck_size: val("s7Size"), brief: val("s7Brief"), include_notes: on("s7Notes"), verify: on("s7Verify") };
      case "sop-08":
        return { ...base, ...withSource("s8CsvFile"), ad_goal: val("s8Goal"), budget: val("s8Budget"), landing_url: val("s8Url"), brief: val("s8Brief"), raw_data: val("s8RawData"), include_diagnosis: on("s8Diagnose"), save_to_flywheel: on("s8SaveFlywheel") };
      case "sop-09":
        return { ...base, ...withSource("s9SourceFile"), meeting_type: val("s9Type"), client_name: val("s9Client"), transcript: val("s9Transcript"), include_followup: on("s9Followup") };
      case "sop-10":
        return { ...base, ...withSource("s10Source"), brief: val("s10Brief"), budget_band: val("s10Budget"), coop_model: val("s10Model"), milestones: val("s10Mile"), note: val("s10Note"), include_naming: on("s10Naming") };
      case "sop-11":
        return { ...base, ...withSource("s11Source"), video_type: val("s11Type"), aspect_ratio: val("s11Ratio"), duration_sec: val("s11Dur"), concept_or_script: val("s11Concept"), include_prompts: on("s11Prompts"), include_subtitles: on("s11Subs") };
      default:
        return { ...base, ...withSource("s12Source"), content_mode: val("s12Mode"), keyword_or_goal: val("s12Kw"), audit_url: val("s12Mode") === "seo_audit" ? val("s12Url") : "", topic_brief: val("s12Brief"), include_ai_seo: on("s12AiSeo"), include_verify: on("s12Verify") };
    }
  }

  function bindCarouselInteractions(scrollSelectedIntoView) {
    const track = document.getElementById("sopRailTrack");
    if (!track) return;

    if (railScrollLeftMemo > 0 && !scrollSelectedIntoView) {
      track.scrollLeft = railScrollLeftMemo;
    }

    // Mouse-wheel vertical scroll glides the SOP cards horizontally on desktop
    track.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        track.scrollLeft += e.deltaY * 1.15;
        railScrollLeftMemo = track.scrollLeft;
      }
    }, { passive: false });

    track.addEventListener("scroll", () => {
      railScrollLeftMemo = track.scrollLeft;
    }, { passive: true });

    // Click-and-drag horizontal gliding (doesn't swallow normal clicks)
    let down = false;
    let dragged = false;
    let startX = 0;
    let startScroll = 0;

    track.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      down = true;
      dragged = false;
      startX = e.clientX;
      startScroll = track.scrollLeft;
    });
    track.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 6) {
        dragged = true;
        track.classList.add("dragging");
        track.scrollLeft = startScroll - dx;
      }
    });
    const endDrag = () => {
      if (!down) return;
      down = false;
      track.classList.remove("dragging");
      if (dragged) {
        setTimeout(() => { dragged = false; }, 40);
      }
    };
    track.addEventListener("pointerup", endDrag);
    track.addEventListener("pointercancel", endDrag);
    track.addEventListener("pointerleave", endDrag);

    track.querySelectorAll(".sop-slide-card").forEach(card => {
      card.addEventListener("click", (e) => {
        if (dragged) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        const sid = card.dataset.sopId;
        if (sid) window.selectActiveSop(sid, true);
      });
    });

    if (scrollSelectedIntoView) {
      const activeEl = track.querySelector(`.sop-slide-card[data-sop-id="${selectedSopId}"]`);
      if (activeEl && typeof activeEl.scrollIntoView === "function") {
        activeEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
    }
  }

  window.slideSopRail = function (dir) {
    const track = document.getElementById("sopRailTrack");
    if (!track) return;
    track.scrollBy({ left: dir * 460, behavior: "smooth" });
  };

  window.selectActiveSop = function (sopId, centerCard) {
    if (!sopId) return;
    selectedSopId = sopId;
    try { localStorage.setItem("cosmos_active_sop_id", sopId); } catch (e) {}
    if (window.CosmosRouter) window.CosmosRouter.syncHash("sops", sopId);
    renderSopView(!!centerCard);
  };

  window.setSopRunsFilter = function (mode) {
    runsFilterMode = mode === "current" ? "current" : "all";
    renderSopView(false);
  };

  function renderSopView(scrollSelectedIntoView) {
    const body = document.getElementById("sopViewBody");
    if (!body || !sopState) return;
    const oldForm = document.getElementById("activeSopForm");
    if (oldForm && !oldForm.dataset.discard) snapshotDraft(oldForm);
    const focused = oldForm && oldForm.contains(document.activeElement) ? document.activeElement : null;
    const focusMemo = focused && focused.id ? { id: focused.id, start: focused.selectionStart, end: focused.selectionEnd, top: focused.scrollTop } : null;
    const b = sopState.active_brand || brandsState.active_brand || { id: "default", name: "預設品牌", mode: "self", color: "#B87B6F", voice_rule: "", pillars: [] };
    const mem = sopState.review_memory || { exists: false };
    const qs = sopState.quick_sources || { intel_files: [], csv_files: [] };
    const isSelf = b.mode === "self";
    const pillars = (b.pillars && b.pillars.length ? b.pillars : ["實作紀錄", "方法心得", "觀點", "案例"]);

    const sopList = getSopList();
    const needsStarter = !sopState.starter;
    const activeSop = sopList.find(x => x.id === selectedSopId) || sopList.find(x => x.id === "sop-04") || sopList[0] || null;
    if (activeSop) selectedSopId = activeSop.id;

    const pillarOpts = `<option value="">自動判斷最適合的支柱</option>` + pillars.map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join("");
    const intelOpts = `<option value="">（選填）不匯入外部檔案，直接依下方說明產出</option>` +
      (qs.intel_files || []).map(f => `<option value="${esc(f.path)}">[${esc(f.tag)}] ${esc(f.name)}</option>`).join("");
    const csvOpts = `<option value="">（選填）從本機選擇後台匯出 CSV</option>` +
      (qs.csv_files || []).map(f => `<option value="${esc(f.path)}">[${esc(f.tag)}] ${esc(f.name)}</option>`).join("");

    const defaultPeriod = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(new Date()).replace("/", "-") + " 月報";

    const numDotsHtml = sopList.map((s, idx) => {
      const num = String(idx + 1).padStart(2, "0");
      return `<button type="button" class="sop-num-dot ${s.id === selectedSopId ? "active" : ""}" onclick="selectActiveSop('${escJs(s.id)}', true)" title="${esc(s.code)} ${esc(s.name)}">${num}</button>`;
    }).join("");

    const slideCardsHtml = sopList.map(s => `
      <button type="button" class="sop-slide-card ${s.id === selectedSopId ? "active" : ""}" data-sop-id="${esc(s.id)}">
        <div class="sop-slide-top">
          <span class="sop-slide-code">${esc(s.code)}</span>
          <span class="sop-slide-tag">${esc(s.badge || "")}</span>
        </div>
        <div class="sop-slide-title"><span>${esc(s.icon || "🧭")}</span><span>${esc(s.short_name || s.name)}</span></div>
        <div class="sop-slide-agent">👩‍🚀 ${esc(s.agent_label || s.agent_id)}</div>
      </button>
    `).join("");

    const allRuns = sopState.recent_sop_runs || [];
    const shownRuns = runsFilterMode === "current"
      ? allRuns.filter(r => r.sop_id === selectedSopId)
      : allRuns;

    const sopMap = Object.fromEntries(allSops().map(s => [s.id, s]));
    const runsHTML = shownRuns.map(r => {
      const badge = r.status === "running" ? "🟢 執行中" : (r.status === "done" ? "✅ 已完成" : (r.status === "cancelled" ? "⏸ 已取消" : "❌ 失敗"));
      const dur = r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : "進行中";
      const isSop04 = r.sop_id === "sop-04";
      const isSop09 = r.sop_id === "sop-09";
      const isSop12 = r.sop_id === "sop-12";
      const fp = escJs(r.output_file || "");
      const isMailRun = isSop12 && ["newsletter_issue", "email_sequence"].includes(r.sop_meta?.content_mode);
      const extraBtns = {
        "sop-01": `<button class="sop-pub-btn primary" onclick="writeBrandBrain('${fp}','${escJs(r.brand_name || r.brand_id)}','定案定位')">🏷️ 寫回本品牌大腦</button>`,
        "sop-02": `<button class="sop-pub-btn primary" onclick="writeBrandBrain('${fp}','${escJs(r.brand_name || r.brand_id)}','競品與反打切角')">🏷️ 同步寫進本品牌競品庫（品牌大腦）</button>`,
        "sop-05": `<button class="sop-pub-btn primary" onclick="publishSopArtifact('${fp}','hub_todos','','')">✅ P0 修改項匯入 HUB 待辦</button>`,
        "sop-09": r.sop_meta?.include_followup === false ? "" : `<button class="sop-pub-btn" onclick="copySopSection('${fp}','COPY:FOLLOWUP_EMAIL','會後確認信')">✉️ 複製會後確認信</button>`,
        "sop-10": `<button class="sop-pub-btn primary" onclick="copySopSection('${fp}','COPY:CLIENT_QUOTE','對外報價摘要')">📋 複製對外報價摘要</button>`,
        "sop-12": isMailRun ? `<button class="sop-pub-btn primary" onclick="copySopSection('${fp}','COPY:NEWSLETTER','電子報純淨信件')">✉️ 複製電子報純淨信件</button>` : ""
      }[r.sop_id] || "";
      // A weekly batch holds one marker group per post (Mon / Wed / Fri)
      const directBtns = (target, label, primary) => (r.sop_meta?.cadence === "weekly" ? ["週一", "週三", "週五"] : [""]).map((day, i) =>
        `<button class="sop-pub-btn ${primary ? "primary" : ""}" onclick="publishSopArtifact('${fp}','${target}','','',${i})" title="自動抽取純淨文案進官方排程器">${label}${day ? `・${day}` : ""}</button>`
      ).join("");
      const ranPlats = r.sop_meta?.platforms || ["Threads", "IG"];
      const metaDef = sopMap[r.sop_id] || {};
      const nextChips = (r.status === "done" && r.output_file && Array.isArray(metaDef.next_sops))
        ? metaDef.next_sops.filter(nid => sopMap[nid] && !sopMap[nid].hidden).slice(0, 2).map(nid => {
            const nxt = sopMap[nid];
            return `<button type="button" class="sop-relay-chip" onclick="relaySopToNext('${escJs(nid)}','${escJs(r.output_file)}','${escJs(r.sop_id)}','${escJs(r.task_text || r.sop_id)}')" title="把這份產出直接帶進 ${esc(nxt.code)} ${esc(nxt.short_name)}">➡️ 轉交 ${esc(nxt.code)}</button>`;
          }).join("")
        : "";
      const pubBtns = r.status === "done" && r.output_file ? `
        <button class="sop-pub-btn" onclick="openRunArtifact('${escJs(r.output_file)}')">📄 閱覽修改</button>
        <button class="sop-pub-btn" onclick="publishSopArtifact('${escJs(r.output_file)}','obsidian','${escJs(r.sop_meta?.pillar || "")}','${escJs((r.sop_meta?.platforms || []).join(","))}')">📝 存 Obsidian</button>
        ${isSop09 ? `<button class="sop-pub-btn primary" onclick="publishSopArtifact('${escJs(r.output_file)}','hub_todos','','')" title="自動解析 ② 我方待辦並匯入總覽 HUB 整合待辦總表">✅ 匯入 HUB 待辦</button>` : ""}
        ${(isSop04 || isSop12) && sopState.alleyverse_enabled
          ? `<button class="sop-pub-btn primary" onclick="publishSopArtifact('${escJs(r.output_file)}','alleyverse','${escJs(r.sop_meta?.pillar || "")}','${escJs((r.sop_meta?.platforms || []).join(","))}')">📌 推 AlleyVerse</button>`
          : (isSop04 ? `<button class="sop-pub-btn muted" onclick="window.openConnectionsModal && window.openConnectionsModal()" title="AlleyVerse Pro 訂閱解鎖功能">🔒 AlleyVerse (Pro)</button>` : "")}
        ${isSop04 && ranPlats.includes("Threads") ? directBtns("direct_publish_threads", "🧵 Threads 直發", true) : ""}
        ${isSop04 && ranPlats.includes("IG") ? directBtns("direct_publish_ig", "📸 IG 直發", false) : ""}
        ${extraBtns}
        ${nextChips}
      ` : (r.status === "running" ? `<button class="sop-pub-btn" onclick="cancelLocalRun('${escJs(r.id)}')">🛑 中止</button>` : "");

      return `
        <div class="sop-run-item">
          <div>
            <div style="font-size:12.5px;font-weight:800;color:#18181b;line-height:1.4;">
              ${badge} · ${esc(sopCode(r.sop_id))} [${esc(r.brand_name || r.brand_id)}]
            </div>
            <div style="font-size:12px;color:#3f3f46;margin-top:2px;">${esc(r.task_text)}</div>
            <div style="font-size:10.5px;color:#71717a;margin-top:3px;">
              ${esc(r.agent_name)} · ${esc(r.engine_label || r.engine_actual)} · ${dur} · ${(r.tokens_total || 0).toLocaleString()} tok
              ${r.error ? `<div style="color:#dc2626;margin-top:3px;">⚠️ ${esc(r.error)}</div>` : ""}
            </div>
          </div>
          ${pubBtns ? `<div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">${pubBtns}</div>` : ""}
        </div>
      `;
    }).join("") || `
      <div style="text-align:center;padding:28px 14px;color:#71717a;font-size:12.5px;background:#fbfaf7;border:1px dashed #d4d1c7;border-radius:12px;">
        ${runsFilterMode === "current" ? "這條 SOP 還沒有執行紀錄" : "還沒有執行紀錄"}，<br/>從左側填好資料就能開始。
      </div>
    `;

    const activeFormHtml = needsStarter ? starterHtml()
      : activeSop ? buildActiveSopFormHtml(activeSop, { b, mem, pillarOpts, intelOpts, csvOpts, defaultPeriod })
      : `<div class="sop-card" style="align-items:center;text-align:center;padding:36px 20px;">
          <h3 style="font-size:17px;font-weight:800;margin:0;">這裡還沒有 SOP</h3>
          <p class="sop-hint" style="margin:0;">把你平常重複在做的事寫成步驟，之後填資料就能讓 AI 同事照著做。</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            <button type="button" class="sop-pub-btn primary" onclick="openSopEditor()">＋ 建立我的第一條 SOP</button>
            <button type="button" class="sop-pub-btn" onclick="openSopLibrary()">📚 從範本庫挑</button>
          </div></div>`;

    body.innerHTML = `
      <div class="sop-brand-strip" style="border-left-color:${esc(b.color || "#B87B6F")};">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;">
          <span class="brand-dot" style="background:${esc(b.color || "#B87B6F")};"></span>
          <strong style="font-size:14px;color:#18181b;">鎖定品牌：${esc(b.name)}</strong>
          <span class="brand-mode-pill ${isSelf ? "" : "client"}">${isSelf ? "自用軌道" : "接案客戶・語氣隔離"}</span>
          <span style="font-size:11.5px;color:#71717a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:460px;" title="${esc(b.voice_rule || "")}">${esc(b.voice_rule || "依品牌檔自動套用")}</span>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="sop-pub-btn" onclick="openRunArtifact('${escJs(sopState.sop_doc_path || "")}')" title="內建範本的說明文件；修改文件不會改變執行內容">📖 內建範本說明</button>
          <button type="button" class="sop-pub-btn" onclick="toggleBrandMenu(event)">🏷️ 切換品牌／客戶</button>
        </div>
      </div>

      <!-- SOP HORIZONTAL SLIDING CAROUSEL -->
      <div class="sop-carousel-wrap" ${needsStarter ? "hidden" : ""}>
        <div class="sop-carousel-top">
          <div style="display:flex;align-items:center;gap:8px;">
            <strong style="font-size:13.5px;color:#18181b;">🧭 我的 SOP（${sopList.length} 條）</strong>
            <span style="font-size:11px;color:#71717a;">滾輪／觸控板左右滑、拖拉或點數字秒切</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <div class="sop-num-dots">${numDotsHtml}</div>
            <button type="button" class="sop-pub-btn" onclick="openSopLibrary()">📚 範本庫${allSops().length > sopList.length ? `（已隱藏 ${allSops().length - sopList.length}）` : ""}</button>
            <button type="button" class="sop-pub-btn primary" onclick="openSopEditor()">＋ 建立我的 SOP</button>
          </div>
        </div>
        <div class="sop-rail-shell" ${sopList.length ? "" : 'style="display:none;"'}>
          <button type="button" class="sop-rail-arrow" onclick="slideSopRail(-1)" title="往左滑動 SOP">‹</button>
          <div id="sopRailTrack" class="sop-rail-track">${slideCardsHtml}</div>
          <button type="button" class="sop-rail-arrow" onclick="slideSopRail(1)" title="往右滑動 SOP">›</button>
        </div>
      </div>

      <div id="sopToastArea" role="status">${Date.now() < toastMemo.until ? toastMemo.html : ""}</div>

      <!-- FOCUSED SINGLE SOP + RIGHT LIVE RUNS -->
      <div class="sop-workspace-grid">
        ${activeFormHtml}

        <div class="sop-card">
          <div class="sop-card-head" style="align-items:center;">
            <h3 style="font-size:14.5px;font-weight:800;margin:0;color:#18181b;">📜 近期產出與發布出口</h3>
            <div style="display:flex;gap:4px;align-items:center;">
              <button type="button" class="f-pill ${runsFilterMode === "all" ? "active" : ""}" style="font-size:11px;padding:3px 9px;" onclick="setSopRunsFilter('all')">全部 (${allRuns.length})</button>
              ${activeSop ? `<button type="button" class="f-pill ${runsFilterMode === "current" ? "active" : ""}" style="font-size:11px;padding:3px 9px;" onclick="setSopRunsFilter('current')">只看這條</button>` : ""}
              <button type="button" class="sop-pub-btn" onclick="refreshSopView()" title="重新整理執行紀錄">↻</button>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;gap:9px;max-height:520px;overflow-y:auto;">
            ${runsHTML}
          </div>
        </div>
      </div>
    `;

    bindCarouselInteractions(!!scrollSelectedIntoView);

    const form = document.getElementById("activeSopForm");
    if (form) {
      applyAndBindSopPrefs(form, b.id, b.name, activeSop.id);
      restoreDraft(form);
      bindUploadZone(form);
      const syncFormState = () => {
        updateSkillLine(activeSop.id);
        const urlWrap = document.getElementById("s12UrlWrap");
        if (urlWrap) urlWrap.style.display = document.getElementById("s12Mode")?.value === "seo_audit" ? "" : "none";
      };
      form.addEventListener("change", syncFormState);
      syncFormState();
      if (focusMemo) {
        const el = document.getElementById(focusMemo.id);
        if (el) {
          el.focus({ preventScroll: true });
          if (typeof focusMemo.start === "number" && el.setSelectionRange) {
            try { el.setSelectionRange(focusMemo.start, focusMemo.end); } catch (e) {}
          }
          el.scrollTop = focusMemo.top || 0;
        }
      }
      form.onsubmit = async (e) => {
        e.preventDefault();
        const sid = form.dataset.sop || selectedSopId;
        const btn = document.getElementById("activeSopSubmitBtn");
        const origText = btn ? btn.textContent : "";
        if (btn) {
          btn.disabled = true;
          btn.textContent = `⏳ 正在啟動 ${sopCode(sid)}（有網址時會先抓取頁面）...`;
        }
        try {
          const payload = collectActiveSopPayload(sid, b.id);
          const r = await fetch("/api/sops/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          const d = await r.json();
          if (!r.ok || !d.ok) {
            showSopToast(`❌ 啟動失敗：${d.error || "未知錯誤"}`, true);
          } else {
            if (pendingRelay && pendingRelay.targetSop === sid) pendingRelay = null;
            const key = prefKey(b.id, sid);
            const live = document.getElementById("activeSopForm");
            if (live && prefKey(live.dataset.brand, live.dataset.sop) === key) live.dataset.discard = "1";
            delete formDrafts[key];
            delete uploadsByForm[key];
            const warn = (d.warnings || []).length ? `｜⚠️ ${d.warnings.join("；")}` : "";
            showSopToast(`🚀 ${sopCode(sid)} 已啟動（${d.run.engine_label} · 品牌：${b.name}）！成品完成後會出現在右側清單與待確認白板${warn}`);
            startSopPolling(d.run?.id);
          }
        } catch (err) {
          showSopToast("❌ 無法連線本機伺服器。", true);
        } finally {
          if (btn) {
            btn.disabled = false;
            btn.textContent = origText;
          }
          refreshSopView();
          if (typeof window.refreshRunningBar === "function") window.refreshRunningBar();
        }
      };
    }
  }

  // ===== Starting point, template library, SOP editor =====
  const FIELD_TYPE_OPTS = [["text", "一行文字"], ["textarea", "長文字"], ["url", "網址（會實際抓取內容）"]];
  const MAX_FIELDS = 8, MAX_STEPS = 12;
  let editor = null; // working copy of the SOP being edited

  function starterHtml() {
    return `<div class="sop-card">
      <h3 style="font-size:17px;font-weight:800;margin:0;">你想從哪裡開始？</h3>
      <p class="sop-hint" style="margin:0;">先挑一個最接近你的，沒選到的範本會收進「範本庫」，之後隨時可以打開。</p>
      <div class="sop-row-2">${(sopState.starters || []).map(x => `
        <button type="button" class="sop-starter" onclick="chooseSopStarter('${escJs(x.id)}')">
          <strong>${esc(x.icon)} ${esc(x.name)}</strong><span class="sop-hint">${esc(x.desc)}</span>
        </button>`).join("")}</div></div>`;
  }

  async function postCustomSop(payload) {
    try {
      const r = await fetch("/api/sops/custom", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
      });
      const d = await r.json();
      if (r.ok && d.ok) return d;
      return { ok: false, error: d.error || "儲存失敗" };
    } catch (e) {
      return { ok: false, error: "無法連線本機伺服器" };
    }
  }

  async function applySopChange(payload, doneMsg) {
    const d = await postCustomSop(payload);
    if (d.ok) {
      await refreshSopView();
      if (d.open_id) window.selectActiveSop(d.open_id, true);
    }
    showSopToast(d.ok ? doneMsg : `❌ ${d.error}`, !d.ok);
    return d;
  }

  window.chooseSopStarter = async function (starter) {
    const d = await applySopChange({ action: "starter", starter }, "✅ 已設定好起點，之後可以在「範本庫」調整。");
    if (d.ok && starter === "blank") window.openSopEditor();
  };

  window.toggleSopHidden = async function (sopId, hidden) {
    const sop = allSops().find(x => x.id === sopId);
    await applySopChange({ action: "hide", sop_id: sopId, hidden }, `✅ 已${hidden ? "隱藏" : "顯示"}「${sop ? sop.name : sopId}」${hidden ? "，可在範本庫重新打開" : ""}。`);
    if (document.getElementById("sopLibraryModal")?.classList.contains("open")) renderSopLibrary();
  };

  function sopModal(id, maxWidth, closeOnBackdrop) {
    let m = document.getElementById(id);
    if (!m) {
      m = document.createElement("div");
      m.className = "modal-backdrop";
      m.id = id;
      m.innerHTML = `<div class="modal-box" style="max-width:${maxWidth}px;" id="${id}Body" role="dialog" aria-modal="true"></div>`;
      if (closeOnBackdrop) m.addEventListener("click", (e) => { if (e.target === m) m.classList.remove("open"); });
      document.body.appendChild(m);
    }
    return document.getElementById(`${id}Body`);
  }

  function renderSopLibrary() {
    const row = (s) => `<div class="sop-lib-row">
      <div style="min-width:0;"><strong>${esc(s.icon)} ${esc(s.name)}</strong><div class="sop-hint">${esc(s.custom ? "自建" : s.code)} · ${esc(s.agent_label)}${s.subtitle ? ` · ${esc(s.subtitle)}` : ""}</div></div>
      <div style="display:flex;gap:5px;flex-shrink:0;">
        <button type="button" class="sop-pub-btn" onclick="closeModal('sopLibraryModal');openSopEditor(${s.custom ? `'${escJs(s.id)}'` : `'', '${escJs(s.id)}'`})">${s.custom ? "✏️ 編輯" : "✨ 照這條建"}</button>
        <button type="button" class="sop-pub-btn ${s.hidden ? "primary" : ""}" onclick="toggleSopHidden('${escJs(s.id)}', ${!s.hidden})">${s.hidden ? "👁 顯示" : "🙈 隱藏"}</button>
      </div></div>`;
    const own = allSops().filter(s => s.custom), builtin = allSops().filter(s => !s.custom);
    sopModal("sopLibraryModal", 720, true).innerHTML = `
      <h3><span>📚 範本庫</span><button type="button" class="btn-px" onclick="closeModal('sopLibraryModal')">關閉 ✕</button></h3>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <strong style="font-size:12.5px;">我建立的（${own.length}）</strong>
        ${own.map(row).join("") || `<span class="sop-hint">還沒有自建的 SOP。</span>`}
        <strong style="font-size:12.5px;margin-top:8px;">內建範本（${builtin.length}）</strong>
        ${builtin.map(row).join("")}
      </div>`;
  }

  window.openSopLibrary = function () {
    renderSopLibrary();
    openModal("sopLibraryModal");
  };

  // Read what is typed back into the working copy before rows are added, moved or removed
  function readEditor() {
    const v = (id) => document.getElementById(id)?.value || "";
    Object.assign(editor, {
      icon: v("seIcon"), name: v("seName"), goal: v("seGoal"), agent_id: v("seAgent"), output: v("seOutput"),
      use_voice: !!document.getElementById("seVoice")?.checked,
      fields: editor.fields.map((f, i) => ({ ...f, label: v(`seFLabel${i}`), type: v(`seFType${i}`), required: !!document.getElementById(`seFReq${i}`)?.checked })),
      steps: editor.steps.map((_, i) => v(`seStep${i}`))
    });
  }

  function renderSopEditor(focusId) {
    const e = editor;
    const agents = (sopState.agents || []).map(a => [a.id, a.name]);
    sopModal("sopEditorModal", 680, false).innerHTML = `
      <h3><span>${e.id ? "✏️ 編輯 SOP" : "＋ 建立我的 SOP"}</span><button type="button" class="btn-px" onclick="closeSopEditor()">關閉 ✕</button></h3>
      <form id="sopEditorForm" style="display:flex;flex-direction:column;gap:12px;">
        <div style="display:grid;grid-template-columns:64px 1fr;gap:10px;">
          ${fld("圖示", `<input id="seIcon" class="sop-input" maxlength="8" value="${esc(e.icon)}" />`)}
          ${fld("SOP 名稱", `<input id="seName" class="sop-input" maxlength="40" required value="${esc(e.name)}" placeholder="例如：每週客戶進度信" />`)}
        </div>
        ${fld("這條 SOP 要達成什麼（選填）", `<input id="seGoal" class="sop-input" maxlength="160" value="${esc(e.goal)}" placeholder="例如：讓客戶 1 分鐘看懂本週進度" />`)}
        ${fld("由哪位 AI 同事負責", sel("seAgent", agents, e.agent_id))}

        <div class="sop-field"><strong class="sop-ed-title">每次執行前，要先填哪些資料？</strong>
          ${e.fields.map((f, i) => `<div class="sop-ed-row">
            <input id="seFLabel${i}" class="sop-input" maxlength="40" value="${esc(f.label)}" placeholder="例如：本週完成的事" aria-label="第 ${i + 1} 個欄位名稱" />
            <select id="seFType${i}" class="sop-select" style="width:auto;" aria-label="第 ${i + 1} 個欄位類型">${FIELD_TYPE_OPTS.map(([v, t]) => `<option value="${v}" ${v === f.type ? "selected" : ""}>${t}</option>`).join("")}</select>
            <label style="white-space:nowrap;"><input type="checkbox" id="seFReq${i}" ${f.required ? "checked" : ""} /> 必填</label>
            <button type="button" class="sop-pub-btn" onclick="editSopRow('fields','remove',${i})" aria-label="刪除第 ${i + 1} 個欄位">✕</button></div>`).join("")}
          ${e.fields.length < MAX_FIELDS ? `<button type="button" class="sop-pub-btn" style="align-self:flex-start;" onclick="editSopRow('fields','add')">＋ 加一個欄位</button>` : ""}
          <span class="sop-hint">上傳檔案和承接前一份產出會自動附上，不用另外加欄位。</span></div>

        <div class="sop-field"><strong class="sop-ed-title">AI 要照哪些步驟做？</strong>
          ${e.steps.map((x, i) => `<div class="sop-ed-row"><span class="sop-hint" style="min-width:16px;">${i + 1}</span>
            <textarea id="seStep${i}" class="sop-textarea" rows="2" style="min-height:44px;" maxlength="500" placeholder="例如：把完成事項依專案分組，每項一句話" aria-label="步驟 ${i + 1}">${esc(x)}</textarea>
            <button type="button" class="sop-pub-btn" ${i ? "" : "disabled"} onclick="editSopRow('steps','up',${i})" aria-label="步驟 ${i + 1} 往上移">↑</button>
            <button type="button" class="sop-pub-btn" onclick="editSopRow('steps','remove',${i})" aria-label="刪除步驟 ${i + 1}">✕</button></div>`).join("")}
          ${e.steps.length < MAX_STEPS ? `<button type="button" class="sop-pub-btn" style="align-self:flex-start;" onclick="editSopRow('steps','add')">＋ 加一個步驟</button>` : ""}</div>

        ${fld("最後要拿到什麼成品（選填）", `<textarea id="seOutput" class="sop-textarea" maxlength="1500" placeholder="例如：一封 300 字內、可以直接寄出的信，附下週 3 件事">${esc(e.output)}</textarea>`)}
        <div class="sop-checks">${chk("seVoice", "🎙️ 套用品牌口吻（接案客戶仍依客戶設定）", e.use_voice)}</div>
        <div id="seError" role="alert" style="color:#991b1b;font-size:12px;"></div>
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span>${e.id ? `<button type="button" class="btn-px" onclick="deleteCustomSop()">🗑 刪除</button>` : ""}</span>
          <span style="display:flex;gap:8px;"><button type="button" class="btn-px" onclick="closeSopEditor()">取消</button>
          <button type="submit" class="btn-px dark" id="seSave">💾 儲存</button></span>
        </div>
      </form>`;
    document.getElementById("sopEditorForm").onsubmit = saveSopEditor;
    if (focusId) document.getElementById(focusId)?.focus();
  }

  window.editSopRow = function (list, op, i) {
    readEditor();
    const rows = editor[list];
    if (op === "add") rows.push(list === "steps" ? "" : { label: "", type: "text", required: false });
    if (op === "remove") rows.splice(i, 1);
    if (op === "up" && i > 0) rows.splice(i - 1, 0, rows.splice(i, 1)[0]);
    renderSopEditor(op === "add" ? `${list === "steps" ? "seStep" : "seFLabel"}${rows.length - 1}` : "");
  };

  window.openSopEditor = function (sopId, fromId) {
    if (!sopState) return;
    const src = allSops().find(x => x.id === (sopId || fromId));
    if (sopId && src) {
      editor = JSON.parse(JSON.stringify(src));
    } else {
      // Built-in subtitles already read as "step → step → step"
      editor = {
        id: "", icon: src ? src.icon : "🧩", name: src ? `我的${src.short_name}` : "", goal: "",
        agent_id: src ? src.agent_id : "cosmo", output: "", use_voice: true,
        fields: [{ label: "背景與素材", type: "textarea", required: true }],
        steps: src ? src.subtitle.split("→").map(x => x.trim()).filter(Boolean) : ["", "", ""]
      };
    }
    renderSopEditor("");
    readEditor();
    editor.opened = JSON.stringify({ ...editor, opened: undefined });
    openModal("sopEditorModal");
    document.getElementById("seName")?.focus();
  };

  window.closeSopEditor = function () {
    readEditor();
    if (JSON.stringify({ ...editor, opened: undefined }) !== editor.opened && !confirm("還沒儲存，確定要關閉嗎？")) return;
    closeModal("sopEditorModal");
  };

  async function saveSopEditor(ev) {
    ev.preventDefault();
    readEditor();
    const btn = document.getElementById("seSave");
    btn.disabled = true;
    const { id, icon, name, goal, agent_id, fields, steps, output, use_voice } = editor;
    const d = await postCustomSop({ action: "upsert", sop: { id, icon, name, goal, agent_id, fields, steps, output, use_voice } });
    btn.disabled = false;
    if (!d.ok) { document.getElementById("seError").textContent = `❌ ${d.error}`; return; }
    closeModal("sopEditorModal");
    await refreshSopView();
    window.selectActiveSop(d.open_id, true);
    showSopToast(`✅ 已儲存「${name.trim()}」，填好資料就能執行。`);
  }

  window.deleteCustomSop = async function () {
    if (!confirm(`要刪除「${editor.name}」嗎？刪除後無法復原。\n\n已經產出的檔案會保留。`)) return;
    closeModal("sopEditorModal");
    await applySopChange({ action: "delete", sop_id: editor.id }, "✅ 已刪除這條 SOP，產出的檔案都還在。");
  };

  function showSopToast(msg, isErr) {
    toastMemo = { until: Date.now() + 10000, html: `<div style="padding:10px 14px;border-radius:12px;font-size:12.5px;font-weight:700;background:${isErr ? "#fef2f2" : "#f0fdf4"};border:1.5px solid ${isErr ? "#fca5a5" : "#86efac"};color:${isErr ? "#991b1b" : "#166534"};">${esc(msg)}</div>` };
    const area = document.getElementById("sopToastArea");
    if (area) area.innerHTML = toastMemo.html;
  }

  function startSopPolling(runId) {
    sopWatchActive = true;
    if (Poller) {
      if (runId) Poller.trackRun(runId);
      Poller.triggerNow();
    }
  }

  window.publishSopArtifact = async function (filePath, target, pillar, platsCsv, index) {
    if (target === "direct_publish" || target === "direct_publish_threads" || target === "direct_publish_ig") {
      if (typeof window.openPublishComposerFromFile === "function") {
        const plat = target === "direct_publish_ig" ? "instagram" : "threads";
        await window.openPublishComposerFromFile(filePath, plat, index || 0);
        return;
      }
    }
    const platforms = platsCsv ? platsCsv.split(",").filter(Boolean) : ["Threads", "IG"];
    try {
      const r = await fetch("/api/sops/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: filePath, target, pillar, platforms, status: "draft" })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        if (target === "hub_todos") {
          if (Array.isArray(d.todos) && typeof todos !== "undefined") {
            todos.splice(0, todos.length, ...d.todos);
            window.CosmosState.track({ todos });
            if (typeof renderHub === "function") renderHub();
          }
          showSopToast(`✅ ${d.message || "已匯入 HUB 整合待辦總表！"}`);
        } else if (target === "alleyverse") {
          showSopToast(`✅ 已安全推送到 AlleyVerse 內容看板（ID: ${d.item_id}，目前看板共 ${d.total_items} 則）！`);
        } else {
          showSopToast(`✅ ${d.message || "已成功存檔！"}`);
        }
      } else {
        showSopToast(`ℹ️ ${d.error || "操作未完成"}`, !d.reserved);
      }
    } catch (e) {
      showSopToast("❌ 發布請求連線失敗。", true);
    }
  };

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      // Some browsers drop the click permission after an awaited request
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (err) {}
      ta.remove();
      return ok;
    }
  }

  window.copySopSection = async function (filePath, marker, label) {
    try {
      const r = await fetch("/api/sops/extract-copy", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file_path: filePath, marker })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) return showSopToast(`ℹ️ ${d.error || "找不到可複製的內容"}`, true);
      if (await copyText(d.text)) showSopToast(`✅ 已複製${label}（${d.text.length.toLocaleString()} 字），可直接貼到 Gmail／LINE。`);
      else showSopToast("❌ 瀏覽器不允許寫入剪貼簿，請開啟全文手動複製。", true);
    } catch (e) {
      showSopToast("❌ 無法連線本機伺服器。", true);
    }
  };

  window.writeBrandBrain = async function (filePath, brandName, what) {
    if (!confirm(`要把這份產出的「${what}」寫進【${brandName}】的品牌檔嗎？\n\n之後這個品牌的所有 SOP 都會讀到。重複寫入只會更新同一個區塊，不會動到你手寫的內容。`)) return;
    try {
      const r = await fetch("/api/sops/update-brand-brain", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file_path: filePath })
      });
      const d = await r.json();
      showSopToast(r.ok && d.ok ? `✅ ${d.message}` : `❌ ${d.error || "寫回失敗"}`, !(r.ok && d.ok));
    } catch (e) {
      showSopToast("❌ 無法連線本機伺服器。", true);
    }
  };

  window.refreshSopView = async function () {
    try {
      const r = await fetch("/api/sops", { cache: "no-store" });
      if (r.ok) {
        sopState = await r.json();
        if (document.getElementById("view-sops")?.classList.contains("active")) {
          if (imeComposing) renderAfterIme = true; // re-rendering now would cut off half-typed Zhuyin/Pinyin
          else renderSopView(false);
        }
      }
    } catch (e) {}
  };

  // AlleyVerse Hub Glance Card (owner_direct free OR Pro subscription unlock)
  function renderAlleyverseHubCard() {
    if (!avState) return;
    const hub = document.querySelector("#view-hub .hub-scroll");
    if (!hub) return;
    let card = document.getElementById("alleyverseHubCard");
    if (!card) {
      card = document.createElement("div");
      card.id = "alleyverseHubCard";
      card.className = "hub-card";
      card.style.marginTop = "20px";
      hub.appendChild(card);
    }

    if (!avState.unlocked && !avState.enabled) {
      const subUrl = avState.subscribe_url || "https://alleyverse.com";
      card.innerHTML = `
        <div class="hub-card-head" style="margin-bottom:0;">
          <div>
            <h3>🔒 AlleyVerse 雲端工作區橋接 <span style="font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px;background:#18181b;color:#fef08a;margin-left:6px;">Pro 訂閱解鎖</span></h3>
            <p style="font-size:12px;color:#71717a;margin-top:4px;">訂閱 AlleyVerse Pro 後，即可雙向同步雲端客戶與任務、並把 SOP-04 完稿一鍵推送到 AlleyVerse 內容看板。</p>
          </div>
          <div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;">
            <button type="button" class="btn-dark" style="font-size:11.5px;padding:6px 12px;" onclick="window.openConnectionsModal && window.openConnectionsModal()">🔑 輸入訂閱金鑰解鎖</button>
            <a href="${esc(subUrl)}" target="_blank" rel="noopener" class="ghost-btn" style="text-decoration:none;font-size:11.5px;">✨ 前往訂閱方案</a>
          </div>
        </div>
      `;
      return;
    }

    const planTag = avState.mode === "owner_direct"
      ? ""
      : `<span style="font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px;background:#18181b;color:#fef08a;margin-left:6px;">💎 ${esc(String(avState.plan || "pro").toUpperCase())}</span>`;

    const clientsPills = (avState.clients || []).map(c =>
      `<span style="display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;background:#f5f4f0;border:1px solid #e4e2da;font-size:11.5px;font-weight:700;">
        <span class="brand-dot" style="background:${esc(c.color || "#2D5A3D")};"></span>${esc(c.name)} (${(c.projects || []).length})
      </span>`
    ).join(" ") || `<span style="font-size:12px;color:#71717a;">尚未同步客戶資料，點右側按鈕從 AlleyVerse 拉取。</span>`;

    const tasksRows = (avState.tasks || []).slice(0, 6).map(t => `
      <div class="av-task-row">
        <span><strong>${esc(t.client_name ? `[${t.client_name}] ` : "")}</strong>${esc(t.title)}</span>
        <span style="font-size:11px;color:#71717a;white-space:nowrap;">${esc(t.deadline || "無死線")}</span>
      </div>
    `).join("") || `<div style="font-size:12px;color:#71717a;padding:6px 0;">（目前沒有快取中的未完成任務）</div>`;

    card.innerHTML = `
      <div class="hub-card-head">
        <h3>🔗 AlleyVerse 雲端工作區橋接 ${planTag}</h3>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <span style="font-size:11px;color:#71717a;">${avState.synced_at ? `上次同步：${esc(avState.synced_at)}` : "尚未同步"} · 內容看板 ${avState.content_count || 0} 則</span>
          <button class="btn-dark" style="font-size:11.5px;padding:5px 10px;" onclick="syncAlleyverseNow(true)">🔄 同步客戶與任務</button>
          <a href="${esc(avState.app_url || "https://alleyverse.com")}" target="_blank" rel="noopener" class="ghost-btn" style="text-decoration:none;font-size:11px;">↗ 開啟 AlleyVerse</a>
        </div>
      </div>
      <div style="margin-bottom:10px;display:flex;flex-wrap:wrap;gap:6px;">${clientsPills}</div>
      <div>${tasksRows}</div>
    `;
  }

  window.refreshAlleyverseHubState = async function () {
    try {
      const avRes = await fetch("/api/integrations/alleyverse/status", { cache: "no-store" });
      if (avRes.ok) {
        avState = await avRes.json();
        renderAlleyverseHubCard();
        if (typeof currentView !== "undefined" && currentView === "sops") {
          refreshSopView();
        }
      }
    } catch (e) {}
  };

  window.syncAlleyverseNow = async function (syncBrands) {
    brandMenuOpen = false;
    renderBrandSwitcher();
    try {
      const r = await fetch("/api/integrations/alleyverse/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sync_brands: !!syncBrands })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        const msg = `⚠️ AlleyVerse 同步未完成：${d.error || "請確認本機 firebase login 或 Pro 訂閱狀態"}`;
        if (typeof sayRPG === "function") sayRPG(msg);
        showSopToast(msg, true);
        return;
      }
      avState = Object.assign({}, avState, d, { enabled: true, unlocked: true });
      if (Array.isArray(d.brands)) {
        brandsState.brands = d.brands;
        brandsState.active_brand_id = d.active_brand_id || brandsState.active_brand_id;
        brandsState.active_brand = d.brands.find(x => x.id === brandsState.active_brand_id) || brandsState.active_brand;
      }
      renderBrandSwitcher();
      renderAlleyverseHubCard();
      const okMsg = `✅ 已同步 AlleyVerse！拉回 ${(d.clients || []).length} 位客戶（已匯入品牌切換器）與 ${(d.tasks || []).length} 項未完成任務。`;
      if (typeof sayRPG === "function") sayRPG(okMsg);
      showSopToast(okMsg, false);
    } catch (e) {}
  };

  async function init() {
    mountShell();
    try {
      const [bRes, avRes] = await Promise.all([
        fetch("/api/brands", { cache: "no-store" }),
        fetch("/api/integrations/alleyverse/status", { cache: "no-store" })
      ]);
      if (bRes.ok) brandsState = await bRes.json();
      if (avRes.ok) avState = await avRes.json();
      renderBrandSwitcher();
      renderAlleyverseHubCard();
    } catch (e) {}
  }

  init();
})();
