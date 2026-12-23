/*
 * Cosmos OS v3.1 UI/UX 視覺與選單優化模組（ui-polish.js）
 * 1. 頂部 Menu 大瘦身：
 *    - 導覽分頁精簡並統一為 6 顆俐落膠囊（總覽 HUB / 宇宙辦公室 / 我的 SOP / Skills 總表 / 日曆 / 居家管家）
 *    - 右側僅保留「品牌切換器」與「⚙️ 工具箱」收合選單（整合連線金鑰、執行紀錄、3D 底圖素材、光線模式與本機同步狀態）
 * 2. 01 OFFICE 6 部門・9 位員工雙模式切換：
 *    - 🗂️ 部門編制看板（預設）：3×2 卡片格線呈現 6 部門與 9 位宇宙同事，狀態、任務、Skills 數與一鍵對話一目了然
 *    - 🗺️ 3D 空間舞台：縮小立牌防重疊、部門標籤極簡化（hover 展開副標），並附「部門聚焦濾鏡」
 * 3. 底部 8-bit RPG 對話框瘦身：
 *    - 將 9 顆折行按鈕收斂為單行「依部門分組下拉選單 ＋ 常用快捷鈕」
 */
(function () {
  const Core = window.CosmosCore || {};
  const Bus = window.CosmosBus;
  let officeMode = localStorage.getItem("cosmos_office_view_mode") || "board"; // 'board' | '3d'
  let focusDept = "all";
  let toolsMenuOpen = false;

  const DEPT_META = Core.DEPT_META || [
    { key: "exec",     title: "👑 總長辦公室", sub: "全局決策・跨部門統籌", dot: "#eab308", agents: ["cosmo"] },
    { key: "strategy", title: "🧭 策略情報部", sub: "情報轉策略・競品輿情", dot: "#22c55e", agents: ["polaris", "orion"] },
    { key: "mkt",      title: "🎨 行銷內容部", sub: "文案飛輪・數據復盤品管", dot: "#8b5cf6", agents: ["lyra", "vega"] },
    { key: "media",    title: "🎬 媒體製片部", sub: "視覺設計・短影音與 YT", dot: "#ec4899", agents: ["aura", "nova"] },
    { key: "biz",      title: "🤝 業務合作部", sub: "KOL 合作・報價與廣告", dot: "#f97316", agents: ["juno"] },
    { key: "it",       title: "💻 資訊工程部", sub: "系統開發・資安與轉換", dot: "#3b82f6", agents: ["atlas"] }
  ];

  const NAV_ORDER = [
    { view: "hub",      label: "總覽 HUB" },
    { view: "office",   label: "宇宙辦公室" },
    { view: "outputs",  label: "輸出文件" },
    { view: "calendar", label: "日曆" },
    { view: "home",     label: "居家管家" },
    { view: "skills",   label: "Skills 總表" }
  ];

  const esc = Core.esc || function (str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };

  function injectStyles() {
    if (document.getElementById("cosmosUiPolishStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosUiPolishStyle";
    style.textContent = `
      /* ================= 1. CLEAN EDITORIAL TOPBAR ================= */
      .topbar {
        position: relative;
        z-index: 65 !important;
        height: 56px;
        padding: 0 20px;
        gap: 14px;
        background: rgba(248, 247, 243, 0.96);
        border-bottom: 1px solid #e4e2da;
      }
      .brand-left {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-shrink: 0;
      }
      .sams-logo {
        font-size: 14px;
        font-weight: 900;
        letter-spacing: 0.34em;
        color: #18181b;
      }
      .sams-tag {
        font-size: 10px;
        letter-spacing: 0.08em;
        color: #71717a;
        padding-left: 10px;
        border-left: 1px solid #d4d1c7;
        white-space: nowrap;
      }
      @media (max-width: 1180px) {
        .sams-tag { display: none; }
      }

      /* Segmented Pill Navigation Rail with Spring Sliding Indicator */
      .nav-tabs {
        position: relative;
        display: flex;
        align-items: center;
        gap: 3px;
        background: #eceae2;
        padding: 4px;
        border-radius: 999px;
        border: 1px solid #e2dfd5;
        flex-shrink: 1;
        overflow-x: auto;
        scrollbar-width: none;
      }
      .nav-tabs::-webkit-scrollbar { display: none; }
      .nav-pill-hover,
      .nav-pill-slider {
        position: absolute;
        top: 4px;
        left: 0;
        height: calc(100% - 8px);
        border-radius: 999px;
        pointer-events: none;
        will-change: transform, width;
      }
      .nav-pill-hover {
        z-index: 1;
        background: rgba(255, 255, 255, 0.72);
        opacity: 0;
        transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), width 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.16s ease;
      }
      .nav-pill-hover.show { opacity: 1; }
      .nav-pill-slider {
        z-index: 2;
        background: #18181b;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.18);
        opacity: 0;
        transition: transform 0.34s cubic-bezier(0.32, 1.18, 0.42, 1), width 0.34s cubic-bezier(0.32, 1.18, 0.42, 1), opacity 0.15s ease;
      }
      .nav-pill-slider.ready { opacity: 1; }
      .nav-pill-slider.no-anim { transition: none !important; }
      .nav-tab {
        position: relative;
        z-index: 3;
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 0.03em;
        padding: 6px 13px;
        border-radius: 999px;
        color: #52525b;
        white-space: nowrap;
        border: none;
        background: transparent;
        transition: color 0.2s ease, transform 0.12s ease;
      }
      .nav-tab:hover { color: #18181b; background: transparent; }
      .nav-tab:active { transform: scale(0.96); }
      .nav-tab.active {
        background: #18181b;
        color: #fff;
      }
      .nav-tabs.has-slider .nav-tab.active {
        background: transparent !important;
        box-shadow: none !important;
        color: #fff;
      }
      /* 我的 SOP 已收編進「宇宙辦公室」子分頁，不單獨佔頂部主選單 */
      .nav-tab[data-view="sops"] { display: none !important; }
      .sop-office-subnav {
        display: flex;
        justify-content: center;
        align-items: center;
        gap: 8px;
        padding: 12px 20px 0;
        flex-shrink: 0;
      }

      /* Right Action Area: Only Brand Switcher + Unified Tools Dropdown */
      .nav-right {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      /* Hide legacy scattered buttons that now live inside the unified ⚙️ Tools menu */
      .nav-right > #openConnHubBtn,
      .nav-right > #openRunsBtn,
      .nav-right > #timeToggleBtn,
      .nav-right > button[onclick*="openCrewStudio"],
      .nav-right > span.ghost-btn {
        display: none !important;
      }

      .cosmos-tools-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .cosmos-tools-btn {
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        font-size: 12px;
        font-weight: 700;
        white-space: nowrap;
        transition: all 0.15s;
      }
      .cosmos-tools-btn:hover,
      .cosmos-tools-btn.open {
        border-color: #18181b;
        background: #fbfaf7;
      }
      .tools-sync-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #a1a1aa;
        flex-shrink: 0;
      }
      .tools-sync-dot.online { background: #22c55e; }

      .cosmos-tools-menu {
        position: absolute;
        top: calc(100% + 8px);
        right: 0;
        width: 248px;
        background: #fff;
        border: 1.5px solid #18181b;
        border-radius: 14px;
        box-shadow: 0 16px 36px rgba(0, 0, 0, 0.14);
        padding: 6px;
        z-index: 80;
        display: none;
        flex-direction: column;
        gap: 2px;
      }
      .cosmos-tools-menu.open { display: flex; }
      .tools-menu-sec {
        font-size: 10px;
        font-weight: 800;
        letter-spacing: 0.06em;
        color: #71717a;
        padding: 5px 9px 3px;
        text-transform: uppercase;
      }
      .tools-menu-item {
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        padding: 8px 10px;
        border: none;
        border-radius: 9px;
        background: transparent;
        color: #18181b;
        font-size: 12px;
        font-weight: 700;
        text-align: left;
        transition: background 0.12s;
      }
      .tools-menu-item:hover { background: #f5f4f0; }
      .tools-menu-sub {
        font-size: 10.5px;
        font-weight: 600;
        color: #71717a;
      }
      .tools-menu-div {
        height: 1px;
        background: #eceae2;
        margin: 4px 6px;
      }
      .tools-menu-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 10px;
        font-size: 11px;
        color: #52525b;
        font-weight: 600;
      }

      /* ================= 2. 01 OFFICE MODE SWITCHER & 6-DEPT BOARD ================= */
      /* Dedicated non-overlapping top strip above #spatialStage (never covers 3D diorama or board) */
      .office-header-strip {
        display: none;
        flex-shrink: 0;
        align-items: center;
        justify-content: center;
        gap: 10px;
        flex-wrap: wrap;
        padding: 8px 18px 4px;
        background: var(--canvas-bg, #f5f4f0);
        z-index: 28;
      }
      .office-header-strip.show { display: flex; }
      .office-header-strip.drawer-hidden { display: none !important; }

      .office-toolbar {
        position: static;
        transform: none;
        display: none;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        justify-content: center;
      }
      .office-toolbar.show { display: flex; }

      .office-seg {
        display: inline-flex;
        align-items: center;
        background: rgba(255, 255, 255, 0.94);
        backdrop-filter: blur(8px);
        border: 1.5px solid #d4d1c7;
        border-radius: 999px;
        padding: 3px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.07);
        gap: 2px;
      }
      .office-seg-btn {
        cursor: pointer;
        border: none;
        background: transparent;
        color: #52525b;
        font-size: 11.5px;
        font-weight: 800;
        padding: 5px 12px;
        border-radius: 999px;
        transition: all 0.14s;
        white-space: nowrap;
      }
      .office-seg-btn:hover { color: #18181b; }
      .office-seg-btn.active {
        background: #18181b;
        color: #fff;
      }
      .office-gate-pill {
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1.5px solid #18181b;
        background: #fff;
        color: #18181b;
        font-size: 11.5px;
        font-weight: 800;
        box-shadow: 0 6px 16px rgba(0, 0, 0, 0.06);
        white-space: nowrap;
      }
      .office-gate-pill:hover { background: #18181b; color: #fff; }
      .office-gate-cnt {
        background: #ef4444;
        color: #fff;
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
      }
      .office-gate-cnt.zero { background: #22c55e; }

      /* 3D Mode Department Focus Filter Bar (lives cleanly inside .office-header-strip, zero overlap!) */
      .office-focus-bar {
        position: static;
        transform: none;
        display: none;
        gap: 4px;
        flex-wrap: wrap;
        justify-content: center;
        background: rgba(255, 255, 255, 0.94);
        padding: 3px 7px;
        border-radius: 999px;
        border: 1.5px solid #d4d1c7;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
      }
      .office-focus-bar.show { display: flex; }

      /* Ensure 3D diorama always scales cleanly inside remaining stage height without clipping */
      #spatialStage .diorama-box {
        height: min(96%, calc(94vw * 9 / 16));
        width: auto;
        max-width: 96%;
        max-height: 98%;
        aspect-ratio: 16 / 9;
      }
      .focus-chip {
        cursor: pointer;
        border: none;
        background: transparent;
        color: #52525b;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 9px;
        border-radius: 999px;
        white-space: nowrap;
      }
      .focus-chip:hover { background: #eceae2; color: #18181b; }
      .focus-chip.active { background: #18181b; color: #fff; }

      /* 6-Department Org Board Overlay */
      .office-board-overlay {
        position: absolute;
        inset: 0;
        z-index: 24;
        background: var(--canvas-bg, #f5f4f0);
        overflow-y: auto;
        padding: 12px 24px 20px;
        display: none;
      }
      .office-board-overlay.show { display: block; }
      .office-board-inner {
        max-width: 1220px;
        margin: 0 auto;
      }
      .dept-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 14px;
      }
      @media (max-width: 1020px) { .dept-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
      @media (max-width: 680px)  { .dept-grid { grid-template-columns: 1fr; } }

      .dept-card {
        background: #fff;
        border: 1px solid #e4e2da;
        border-top: 3.5px solid #18181b;
        border-radius: 16px;
        padding: 14px 15px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.035);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .dept-card-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
      }
      .dept-title {
        font-size: 14px;
        font-weight: 800;
        color: #18181b;
        line-height: 1.25;
      }
      .dept-sub {
        font-size: 11px;
        color: #71717a;
        margin-top: 2px;
      }
      .dept-cnt-pill {
        font-size: 10.5px;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 999px;
        background: #f4f2ec;
        color: #52525b;
        white-space: nowrap;
      }

      .crew-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .crew-row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 9px 10px;
        border-radius: 12px;
        background: #f8f7f3;
        border: 1.5px solid transparent;
        cursor: pointer;
        transition: all 0.14s ease;
      }
      .crew-row:hover {
        background: #fff;
        border-color: #18181b;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
      }
      .crew-row.talking {
        background: #fff;
        border-color: #18181b;
        box-shadow: 0 0 0 1px #18181b;
      }
      .crew-avatar {
        width: 44px;
        height: 44px;
        border-radius: 11px;
        overflow: hidden;
        flex-shrink: 0;
        border: 1.5px solid #e4e2da;
        background: #fff;
      }
      .crew-avatar img, .crew-avatar svg {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .crew-info {
        flex: 1;
        min-width: 0;
      }
      .crew-top {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .crew-name {
        font-size: 13px;
        font-weight: 800;
        color: #18181b;
      }
      .crew-status {
        font-size: 10px;
        font-weight: 800;
        padding: 1px 6px;
        border-radius: 999px;
        background: #eceae2;
        color: #52525b;
      }
      .crew-status.running { background: #dcfce7; color: #166534; }
      .crew-status.waiting { background: #fef9c3; color: #854d0e; }
      .crew-status.failed  { background: #fee2e2; color: #b91c1c; }
      .crew-row.failed {
        background: #fef2f2;
        border-color: #fecaca;
      }
      .crew-row.failed:hover {
        background: #fff;
        border-color: #dc2626;
      }
      .crew-task {
        font-size: 11px;
        color: #52525b;
        margin-top: 2px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .crew-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 3px;
        font-size: 10px;
        color: #71717a;
        font-weight: 700;
      }
      .crew-chat-btn {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 8px;
        width: 30px;
        height: 30px;
        display: grid;
        place-items: center;
        font-size: 13px;
        flex-shrink: 0;
        transition: all 0.14s;
      }
      .crew-chat-btn:hover {
        background: #18181b;
        color: #fff;
        border-color: #18181b;
      }

      /* Hide floating whiteboard only when 6-dept Board Mode is active so it doesn't cover cards */
      .spatial-stage.office-board-active #approvalWhiteboard {
        display: none !important;
      }

      /* ================= 3. DECLUTTERED 3D STAGE (6 DEPTS · 9 CREW) ================= */
      .sprite-card {
        width: 42px;
        height: 48px;
        border-radius: 12px 12px 8px 8px;
        padding: 2px;
      }
      .sprite-shadow { width: 32px; height: 6px; }
      .sprite-tag {
        font-size: 9px;
        padding: 1px 6px;
      }
      .sams-pill {
        padding: 4px 8px;
        border-radius: 9px;
      }
      .sams-pill .p-top { font-size: 10px; }
      .sams-pill .p-sub { display: none; }
      .sams-pill:hover .p-sub { display: block; margin-top: 1px; }

      .agent-sprite.dimmed {
        opacity: 0.22;
        transform: translate(-50%, -82%) scale(0.92);
        pointer-events: auto;
      }
      .sams-pill.dimmed { opacity: 0.25; }

      /* ================= 4. EDITORIAL BOTTOM CONVERSATION DOCK (COLLAPSIBLE + COMPACT ENGINE PILL) ================= */
      .speaker-switcher {
        flex-wrap: nowrap;
        gap: 6px;
        overflow-x: auto;
        scrollbar-width: none;
      }
      .speaker-switcher::-webkit-scrollbar { display: none; }
      .sw-select {
        border: 1.5px solid #d4d1c7;
        border-radius: 999px;
        background: #fbfaf7;
        color: #18181b;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Inter", sans-serif;
        font-size: 11.5px;
        font-weight: 700;
        padding: 3px 10px;
        cursor: pointer;
        max-width: 200px;
      }
      .sw-select:hover { border-color: #18181b; background: #fff; }
      .sw-btn {
        white-space: nowrap;
        flex-shrink: 0;
        border: 1px solid #d4d1c7 !important;
        border-radius: 999px !important;
        background: #fff !important;
        color: #3f3f46 !important;
        padding: 3px 10px !important;
        font-size: 11px !important;
        font-weight: 700 !important;
        transition: all 0.14s ease;
      }
      .sw-btn:hover { border-color: #18181b !important; color: #18181b !important; }
      .sw-btn.active {
        background: #18181b !important;
        color: #fff !important;
        border-color: #18181b !important;
      }

      /* Resizable & Collapsible Editorial Bottom Dock */
      .rpg-dock {
        flex-direction: column;
        align-items: center;
        padding: 0 20px 10px !important;
        min-height: 248px;
        position: relative;
        background: transparent !important;
      }
      .rpg-dock.collapsed {
        min-height: 0 !important;
        height: auto !important;
        padding: 4px 20px 10px !important;
      }
      .rpg-dock-resizer {
        width: 100%;
        max-width: 1200px;
        height: 20px;
        cursor: ns-resize;
        display: flex;
        align-items: center;
        justify-content: center;
        position: relative;
        gap: 6px;
        user-select: none;
        touch-action: none;
        flex-shrink: 0;
      }
      .rpg-dock.collapsed .rpg-dock-resizer {
        height: 4px;
        cursor: default;
      }
      .rpg-dock.collapsed .rpg-dock-grip { display: none; }
      .rpg-dock-grip {
        width: 56px;
        height: 4px;
        border-radius: 999px;
        background: #cfccc2;
        transition: background 0.14s ease, width 0.14s ease;
      }
      .rpg-dock-resizer:hover .rpg-dock-grip,
      .rpg-dock.resizing .rpg-dock-grip {
        background: #18181b;
        width: 96px;
      }
      .rpg-dock-collapse-btn {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #52525b;
        border-radius: 999px;
        padding: 2px 10px;
        font-size: 11px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        white-space: nowrap;
        transition: all 0.14s ease;
      }
      .rpg-dock-collapse-btn:hover {
        border-color: #18181b;
        color: #18181b;
        background: #fbfaf7;
      }
      .rpg-dock-resizer .rpg-dock-collapse-btn {
        position: absolute;
        right: 6px;
        top: 50%;
        transform: translateY(-50%);
      }
      .rpg-dock.collapsed .rpg-dock-resizer .rpg-dock-collapse-btn { display: none; }

      .rpg-dock .pixel-box {
        flex: 1;
        min-height: 0;
        width: 100%;
        max-width: 1200px;
        position: relative;
        display: grid;
        grid-template-columns: 76px 1fr;
        gap: 14px;
        align-items: stretch;
        background: #ffffff;
        border: 1.5px solid #e2dfd5;
        border-radius: 18px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.06);
        padding: 12px 16px;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Inter", sans-serif;
      }
      .rpg-dock.collapsed .pixel-box {
        grid-template-columns: 42px 1fr;
        gap: 10px;
        padding: 8px 12px;
        border-radius: 16px;
        align-items: center;
      }
      .rpg-dock .corner-gem { display: none !important; }
      .rpg-dock .rpg-portrait-col {
        align-self: center;
        gap: 6px;
      }
      .rpg-dock .rpg-avatar {
        width: 60px;
        height: 60px;
        border-radius: 14px;
        border: 1.5px solid #e4e2da;
        background: #fbfaf7;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.05);
      }
      .rpg-dock.collapsed .rpg-avatar {
        width: 38px;
        height: 38px;
        border-radius: 10px;
      }
      .rpg-dock .rpg-speaker-badge {
        background: #f4f2ec;
        color: #18181b;
        border: 1px solid #e2dfd5;
        border-radius: 999px;
        font-size: 10px;
        font-weight: 800;
        padding: 2px 8px;
        max-width: 78px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .rpg-dock.collapsed .rpg-speaker-badge { display: none; }

      .rpg-dock .rpg-dialog-col {
        min-height: 0;
        gap: 8px;
      }
      .rpg-dock.collapsed .speaker-switcher,
      .rpg-dock.collapsed .cosmos-chat-mode-row,
      .rpg-dock.collapsed #cosmosProposalBar,
      .rpg-dock.collapsed .rpg-text-line {
        display: none !important;
      }
      .rpg-dock .rpg-text-line {
        flex: 1 1 110px;
        min-height: 76px;
        max-height: 180px;
        overflow-y: auto;
        font-size: 13.5px;
        font-weight: 500;
        line-height: 1.65;
        word-break: break-word;
        padding-right: 4px;
      }
      .rpg-dock.has-custom-height .rpg-text-line {
        max-height: none;
      }
      #rpgText {
        white-space: pre-wrap;
      }
      .rpg-dock .rpg-input-row {
        flex: 0 0 auto;
        min-height: 46px;
        align-items: stretch;
        gap: 8px;
        position: relative;
      }
      .rpg-dock.collapsed .rpg-input-row {
        min-height: 40px;
        align-items: center;
      }
      textarea.rpg-input {
        resize: vertical;
        min-height: 46px;
        max-height: 180px;
        line-height: 1.5;
        overflow-y: auto;
        border: 1.5px solid #d4d1c7 !important;
        border-radius: 12px !important;
        background: #fbfaf7 !important;
        color: #18181b;
        font-size: 13px !important;
        font-weight: 500 !important;
        padding: 9px 12px !important;
        transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
      }
      textarea.rpg-input:focus {
        border-color: #18181b !important;
        background: #fff !important;
        box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.08);
      }
      .rpg-dock.collapsed textarea.rpg-input {
        min-height: 40px;
        height: 40px;
        max-height: 40px;
        resize: none;
        padding: 8px 12px !important;
      }
      .rpg-input.flash-filled {
        background: #fefce8 !important;
        border-color: #ca8a04 !important;
        box-shadow: 0 0 0 3px rgba(202, 138, 4, 0.22);
      }
      .rpg-dock .rpg-send-btn {
        align-self: stretch;
        min-height: 46px;
        border: 1.5px solid #18181b !important;
        border-radius: 12px !important;
        background: #18181b !important;
        color: #fff !important;
        padding: 0 16px !important;
        font-size: 12.5px !important;
        font-weight: 700 !important;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        white-space: nowrap;
        transition: opacity 0.14s ease, transform 0.12s ease;
      }
      .rpg-dock .rpg-send-btn:hover { opacity: 0.9; }
      .rpg-dock .rpg-send-btn:active { transform: scale(0.98); }
      .rpg-dock.collapsed .rpg-send-btn {
        min-height: 40px;
        height: 40px;
      }

      /* Compact Engine Pill + Floating Upward Popover (#engineMenu) */
      .engine-pill-btn {
        cursor: pointer;
        border: 1.5px solid #d4d1c7;
        background: #fbfaf7;
        color: #18181b;
        border-radius: 12px;
        padding: 0 11px;
        min-height: 46px;
        font-size: 11.5px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        white-space: nowrap;
        flex-shrink: 0;
        transition: all 0.14s ease;
      }
      .engine-pill-btn:hover,
      .engine-pill-btn.open {
        border-color: #18181b;
        background: #fff;
      }
      .rpg-dock.collapsed .engine-pill-btn {
        min-height: 40px;
        height: 40px;
      }
      .rpg-dock .engine-menu {
        position: absolute;
        right: 16px;
        bottom: calc(100% + 6px);
        width: 240px;
        z-index: 62;
        border: 1.5px solid #18181b !important;
        border-radius: 14px !important;
        background: #fff !important;
        padding: 8px !important;
        box-shadow: 0 16px 36px rgba(0, 0, 0, 0.16);
        display: none !important;
        flex-direction: column;
        gap: 3px;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Inter", sans-serif;
      }
      .rpg-dock .engine-menu.popover-open {
        display: flex !important;
      }
      .rpg-dock .engine-menu-title {
        font-size: 10.5px;
        font-weight: 800;
        color: #71717a;
        border-bottom: 1px solid #eceae2 !important;
        padding: 2px 6px 6px !important;
        margin-bottom: 3px !important;
      }
      .rpg-dock .engine-opt {
        border-radius: 9px;
        padding: 6px 8px !important;
        font-size: 12px !important;
        font-weight: 700 !important;
        color: #18181b;
        transition: background 0.12s ease;
      }
      .rpg-dock .engine-opt:hover { background: #f5f4f0 !important; }
      .rpg-dock .engine-opt.active { background: #f4f2ec !important; }
      .rpg-dock .engine-opt small { font-size: 10.5px !important; font-weight: 700; }

      .rpg-collapsed-expand-btn {
        display: none;
        cursor: pointer;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 12px;
        padding: 0 11px;
        height: 40px;
        font-size: 11.5px;
        font-weight: 700;
        white-space: nowrap;
        flex-shrink: 0;
        transition: all 0.14s ease;
      }
      .rpg-collapsed-expand-btn:hover { border-color: #18181b; background: #fbfaf7; }
      .rpg-dock.collapsed .rpg-collapsed-expand-btn { display: inline-flex; align-items: center; gap: 4px; }

      /* ================= 5. UNIFIED EDITORIAL MODAL SYSTEM ================= */
      .modal-backdrop {
        background: rgba(24, 24, 27, 0.36) !important;
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
      }
      .modal-box {
        background: #ffffff !important;
        border: 1.5px solid #e2dfd5 !important;
        border-radius: 20px !important;
        box-shadow: 0 24px 56px rgba(0, 0, 0, 0.18) !important;
        padding: 22px 24px !important;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Inter", sans-serif !important;
      }
      .modal-box h3 {
        font-size: 16px !important;
        font-weight: 800 !important;
        border-bottom: 1px solid #eceae2 !important;
        padding-bottom: 11px !important;
        margin-bottom: 14px !important;
        color: #18181b;
      }
      .step-row {
        border: 1px solid #e4e2da !important;
        border-radius: 11px !important;
        background: #fbfaf7;
        padding: 9px 12px !important;
        font-weight: 600 !important;
      }
      .step-row.done { background: #ecfdf5 !important; border-color: #86efac !important; }
      .step-row.running { background: #fefce8 !important; border-color: #fde047 !important; }
      .upload-row {
        border: 1.5px dashed #d4d1c7 !important;
        border-radius: 12px !important;
        background: #fbfaf7;
        padding: 12px 14px !important;
      }
      .btn-px {
        border: 1.5px solid #d4d1c7 !important;
        border-radius: 999px !important;
        background: #fff !important;
        color: #18181b !important;
        padding: 5px 12px !important;
        font-family: inherit !important;
        font-size: 12px !important;
        font-weight: 700 !important;
        transition: all 0.14s ease;
      }
      .btn-px:hover { border-color: #18181b !important; background: #fbfaf7 !important; opacity: 1 !important; }
      .btn-px.dark {
        background: #18181b !important;
        border-color: #18181b !important;
        color: #fff !important;
      }
      .btn-px.dark:hover { opacity: 0.9 !important; }
    `;
    document.head.appendChild(style);
  }

  /* ---------- 1. TOPBAR MENU REORGANIZATION & SLIDING PILL ---------- */
  let navTabsObserver = null;
  function ensureNavSlider() {
    const nav = document.querySelector(".nav-tabs");
    if (!nav) return null;
    if (navTabsObserver) navTabsObserver.disconnect();
    let hoverPill = nav.querySelector(".nav-pill-hover");
    if (!hoverPill) {
      hoverPill = document.createElement("span");
      hoverPill.className = "nav-pill-hover";
      hoverPill.setAttribute("aria-hidden", "true");
      nav.insertBefore(hoverPill, nav.firstChild);
    }
    let slider = nav.querySelector(".nav-pill-slider");
    if (!slider) {
      slider = document.createElement("span");
      slider.className = "nav-pill-slider";
      slider.setAttribute("aria-hidden", "true");
      nav.insertBefore(slider, hoverPill.nextSibling);
    }
    nav.classList.add("has-slider");
    if (!nav.__sliderHoverBound) {
      nav.__sliderHoverBound = true;
      nav.addEventListener("pointerover", (e) => {
        const btn = e.target.closest(".nav-tab");
        if (!btn || btn.classList.contains("active")) {
          hoverPill.classList.remove("show");
          return;
        }
        hoverPill.style.width = btn.offsetWidth + "px";
        hoverPill.style.transform = `translate3d(${btn.offsetLeft}px, 0, 0)`;
        hoverPill.classList.add("show");
      });
      nav.addEventListener("pointerleave", () => {
        hoverPill.classList.remove("show");
      });
      nav.addEventListener("click", (e) => {
        const btn = e.target.closest(".nav-tab");
        if (!btn) return;
        hoverPill.classList.remove("show");
        requestAnimationFrame(() => syncNavSlider(false));
      });
    }
    if (navTabsObserver) navTabsObserver.observe(nav, { childList: true });
    return slider;
  }

  function syncNavSlider(immediate) {
    const nav = document.querySelector(".nav-tabs");
    if (!nav) return;
    const slider = ensureNavSlider();
    const activeBtn = nav.querySelector(".nav-tab.active");
    if (!slider || !activeBtn || !activeBtn.offsetWidth) return;
    if (immediate) slider.classList.add("no-anim");
    slider.style.width = activeBtn.offsetWidth + "px";
    slider.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
    slider.classList.add("ready");
    if (immediate) {
      slider.offsetWidth; // flush layout
      slider.classList.remove("no-anim");
    }
  }

  function organizeNavTabs() {
    const nav = document.querySelector(".nav-tabs");
    if (!nav) return;
    if (navTabsObserver) navTabsObserver.disconnect();
    ensureNavSlider();
    let idx = 2; // slot 0 = hoverPill, slot 1 = slider
    NAV_ORDER.forEach(({ view, label }) => {
      const btn = nav.querySelector(`.nav-tab[data-view="${view}"]`);
      if (btn) {
        if (btn.textContent !== label) btn.textContent = label;
        if (nav.children[idx] !== btn) {
          nav.insertBefore(btn, nav.children[idx] || null);
        }
        idx++;
      }
    });
    if (navTabsObserver) navTabsObserver.observe(nav, { childList: true });
    requestAnimationFrame(() => syncNavSlider(false));
  }

  function isLocalOnline() {
    const navRight = document.querySelector(".nav-right");
    if (!navRight) return false;
    return Array.from(navRight.querySelectorAll("span.ghost-btn")).some(el =>
      (el.textContent || "").includes("本機同步")
    );
  }

  function getTimeBtnLabel() {
    const btn = document.getElementById("timeToggleBtn");
    return btn ? btn.textContent.trim() : "台灣即時";
  }

  function renderToolsMenu() {
    const navRight = document.querySelector(".nav-right");
    if (!navRight) return;

    let wrap = document.getElementById("cosmosToolsWrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "cosmosToolsWrap";
      wrap.className = "cosmos-tools-wrap";
      navRight.appendChild(wrap);

      document.addEventListener("click", (e) => {
        if (toolsMenuOpen && !wrap.contains(e.target)) {
          toolsMenuOpen = false;
          renderToolsMenu();
        }
      });
    } else if (navRight.lastElementChild !== wrap) {
      navRight.appendChild(wrap);
    }

    const online = isLocalOnline();
    const timeLabel = getTimeBtnLabel();

    wrap.innerHTML = `
      <button type="button" id="cosmosToolsMenuBtn" class="cosmos-tools-btn ${toolsMenuOpen ? "open" : ""}" onclick="toggleCosmosToolsMenu(event)" title="系統工具、連線金鑰與畫面設定">
        <span class="tools-sync-dot ${online ? "online" : ""}"></span>
        <span>⚙️ 工具箱</span>
        <span style="font-size:10px;color:#71717a;">▾</span>
      </button>
      <div class="cosmos-tools-menu ${toolsMenuOpen ? "open" : ""}">
        <div class="tools-menu-sec">系統與執行</div>
        <button type="button" class="tools-menu-item" onclick="runToolMenuAction('conn')">
          <span>🔑 連線與金鑰中心</span>
          <span class="tools-menu-sub">API / CLI</span>
        </button>
        <button type="button" class="tools-menu-item" onclick="runToolMenuAction('runs')">
          <span>⚡ 本機執行紀錄</span>
          <span class="tools-menu-sub">Runs</span>
        </button>
        <button type="button" class="tools-menu-item" onclick="runToolMenuAction('tasks')">
          <span>🏃 執行中任務管理</span>
          <span class="tools-menu-sub">Queue</span>
        </button>
        <div class="tools-menu-div"></div>
        <div class="tools-menu-sec">畫面與素材</div>
        <button type="button" class="tools-menu-item" onclick="runToolMenuAction('assets')">
          <span>🖼️ 背景、頭像與名字</span>
          <span class="tools-menu-sub">自訂</span>
        </button>
        <div class="tools-menu-div"></div>
        <div class="tools-menu-foot">
          <span>${online ? "🟢 本機同步中" : "⚪ 離線檢視模式"}</span>
          <span style="font-size:10px;color:#a1a1aa;">Cosmos OS v3</span>
        </div>
      </div>
    `;
  }

  window.toggleCosmosToolsMenu = function (ev) {
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    toolsMenuOpen = !toolsMenuOpen;
    renderToolsMenu();
  };

  window.runToolMenuAction = function (action) {
    if (action !== "time") toolsMenuOpen = false;
    if (action === "conn" && typeof window.openConnectionsModal === "function") {
      window.openConnectionsModal();
    } else if (action === "runs" && typeof window.openRunsHistoryModal === "function") {
      window.openRunsHistoryModal();
    } else if (action === "tasks" && typeof window.openRunningTasksModal === "function") {
      window.openRunningTasksModal("running");
    } else if (action === "assets" && typeof window.openCrewStudio === "function") {
      window.openCrewStudio();
    } else if (action === "time" && typeof window.cycleTimeMode === "function") {
      window.cycleTimeMode();
    }
    renderToolsMenu();
  };

  /* ---------- 2. 01 OFFICE DUAL MODE (BOARD + 3D STAGE) ---------- */
  function ensureOfficeLayers() {
    const viewSpatial = document.getElementById("view-spatial");
    const stage = document.getElementById("spatialStage");
    if (!stage) return;

    let strip = document.getElementById("officeHeaderStrip");
    if (!strip && viewSpatial) {
      strip = document.createElement("div");
      strip.id = "officeHeaderStrip";
      strip.className = "office-header-strip";
      viewSpatial.insertBefore(strip, stage);
    }
    const barHost = strip || stage;

    if (!document.getElementById("officeToolbar")) {
      const bar = document.createElement("div");
      bar.id = "officeToolbar";
      bar.className = "office-toolbar";
      barHost.appendChild(bar);
    }

    if (!document.getElementById("officeFocusBar")) {
      const fb = document.createElement("div");
      fb.id = "officeFocusBar";
      fb.className = "office-focus-bar";
      barHost.appendChild(fb);
    }

    if (!document.getElementById("officeBoardOverlay")) {
      const ov = document.createElement("div");
      ov.id = "officeBoardOverlay";
      ov.className = "office-board-overlay";
      stage.appendChild(ov);
    }

  }

  window.setOfficeViewMode = function (mode) {
    if (mode === "sops") {
      if (typeof window.switchView === "function") window.switchView("sops");
      return;
    }
    if (mode === "publish") {
      if (typeof window.switchView === "function") window.switchView("publish");
      return;
    }
    officeMode = mode === "3d" ? "3d" : "board";
    try { localStorage.setItem("cosmos_office_view_mode", officeMode); } catch (e) {}
    if (typeof currentView !== "undefined" && currentView !== "office" && typeof window.switchView === "function") {
      window.switchView("office");
      return;
    }
    renderOfficeEnhancements();
  };

  function renderSopOfficeSubnav() {
    const sopSec = document.getElementById("view-sops");
    if (!sopSec) return;
    let bar = document.getElementById("sopOfficeSubnav");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "sopOfficeSubnav";
      bar.className = "sop-office-subnav";
      sopSec.insertBefore(bar, sopSec.firstChild);
    }
    const pendingCnt = typeof approvals !== "undefined" ? approvals.length : 0;
    bar.innerHTML = `
      <div class="office-seg">
        <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('board')">🗂️ 部門編制看板</button>
        <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('3d')">🗺️ 3D 空間舞台</button>
        <button type="button" class="office-seg-btn active" onclick="setOfficeViewMode('sops')">🧭 我的 SOP</button>
        <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('publish')">📣 發文排程</button>
      </div>
      <button type="button" class="office-gate-pill" onclick="openModal('approvalModal')" title="開啟待你確認與工作區檔案預覽">
        <span>📌 待你確認</span>
        <span class="office-gate-cnt ${pendingCnt === 0 ? "zero" : ""}">${pendingCnt}</span>
      </button>
    `;
  }

  window.setOfficeFocusDept = function (deptKey) {
    focusDept = deptKey || "all";
    renderOfficeEnhancements();
  };

  function apply3dFocusFilter() {
    const allowedAgents = new Set();
    if (focusDept !== "all") {
      const dm = DEPT_META.find(d => d.key === focusDept);
      if (dm) dm.agents.forEach(a => allowedAgents.add(a));
    }
    document.querySelectorAll("#agentsLayer .agent-sprite").forEach(el => {
      const aid = el.dataset.aid;
      el.classList.toggle("dimmed", focusDept !== "all" && !allowedAgents.has(aid));
    });
    document.querySelectorAll("#pillsLayer .sams-pill").forEach(el => {
      const pid = el.dataset.pid;
      el.classList.toggle("dimmed", focusDept !== "all" && pid !== focusDept);
    });
  }

  function isAgentTaskFailed(a) {
    if (!a || a.status === "running" || !a.task) return false;
    const pct = Number(a.task.pct || 0);
    if (pct !== 0) return false;
    const hay = `${a.task.summary || ""} ${(a.task.steps || []).map(s => s.label || "").join(" ")}`;
    return /失敗|failed|error|disabled|⚠️|❌/i.test(hay);
  }

  function renderOfficeBoard() {
    const ov = document.getElementById("officeBoardOverlay");
    if (!ov || typeof OFFICE_AGENTS === "undefined") return;

    const cardsHTML = DEPT_META.map(dept => {
      const members = dept.agents.map(id => OFFICE_AGENTS[id]).filter(Boolean);
      const rowsHTML = members.map(a => {
        const isTalking = typeof activeSpeakerId !== "undefined" && activeSpeakerId === a.id;
        const failed = isAgentTaskFailed(a);
        const statusCls = a.status === "running"
          ? "running"
          : (a.status === "waiting" ? "waiting" : (failed ? "failed" : ""));
        const statusTxt = a.status === "running"
          ? `🟢 執行中 ${a.task?.pct || 0}%`
          : (a.status === "waiting" ? "🟡 待你確認" : (failed ? "🔴 上次失敗" : "⚪ 待命"));
        const avatarHTML = typeof getSpriteHTML === "function" ? getSpriteHTML(a) : (a.svg || "");
        const skCount = Array.isArray(a.skills) ? a.skills.length : 0;

        return `
          <div class="crew-row ${isTalking ? "talking" : ""} ${failed ? "failed" : ""}" onclick="openMemberProgress('${esc(a.id)}')">
            <div class="crew-avatar">${avatarHTML}</div>
            <div class="crew-info">
              <div class="crew-top">
                <span class="crew-name">${esc(a.name)}</span>
                <span class="crew-status ${statusCls}">${statusTxt}</span>
              </div>
              <div class="crew-task" title="${esc(a.task?.title || "")}">${esc(a.task?.title || "待命中")}</div>
              <div class="crew-meta">
                <span>⚙️ ${esc(a.engine || "AUTO")}</span>
                <span>·</span>
                <span>📚 ${skCount} Skills</span>
              </div>
            </div>
            <button type="button" class="crew-chat-btn" title="直接跟 ${esc(a.name)} 對話"
              onclick="event.stopPropagation(); switchSpeaker('${esc(a.id)}'); document.getElementById('rpgInput')?.focus();">💬</button>
          </div>
        `;
      }).join("");

      return `
        <div class="dept-card" style="border-top-color:${dept.dot};">
          <div class="dept-card-head">
            <div>
              <div class="dept-title">${dept.title}</div>
              <div class="dept-sub">${dept.sub}</div>
            </div>
            <span class="dept-cnt-pill">${members.length} 人</span>
          </div>
          <div class="crew-list">${rowsHTML}</div>
        </div>
      `;
    }).join("");

    ov.innerHTML = `<div class="office-board-inner"><div class="dept-grid">${cardsHTML}</div></div>`;
  }
  window.renderOfficeBoard = renderOfficeBoard;

  function renderOfficeEnhancements() {
    ensureOfficeLayers();
    const stage = document.getElementById("spatialStage");
    const strip = document.getElementById("officeHeaderStrip");
    const toolbar = document.getElementById("officeToolbar");
    const focusBar = document.getElementById("officeFocusBar");
    const ov = document.getElementById("officeBoardOverlay");
    const isOffice = typeof currentView !== "undefined" && currentView === "office";

    if (strip) strip.classList.toggle("show", isOffice);
    if (toolbar) toolbar.classList.toggle("show", isOffice);
    if (!isOffice) {
      if (ov) ov.classList.remove("show");
      if (focusBar) focusBar.classList.remove("show");
      if (stage) stage.classList.remove("office-board-active");
      return;
    }

    const pendingCnt = typeof approvals !== "undefined" ? approvals.length : 0;
    if (toolbar) {
      toolbar.innerHTML = `
        <div class="office-seg">
          <button type="button" class="office-seg-btn ${officeMode === "board" ? "active" : ""}" onclick="setOfficeViewMode('board')">🗂️ 部門編制看板</button>
          <button type="button" class="office-seg-btn ${officeMode === "3d" ? "active" : ""}" onclick="setOfficeViewMode('3d')">🗺️ 3D 空間舞台</button>
          <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('sops')">🧭 我的 SOP</button>
          <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('publish')">📣 發文排程</button>
        </div>
        ${officeMode === "board" ? `
          <button type="button" class="office-gate-pill" onclick="openModal('approvalModal')" title="開啟待你確認與工作區檔案預覽">
            <span>📌 待你確認</span>
            <span class="office-gate-cnt ${pendingCnt === 0 ? "zero" : ""}">${pendingCnt}</span>
          </button>
        ` : ""}
      `;
    }

    if (officeMode === "board") {
      if (stage) stage.classList.add("office-board-active");
      if (ov) ov.classList.add("show");
      if (focusBar) focusBar.classList.remove("show");
      renderOfficeBoard();
    } else {
      if (stage) stage.classList.remove("office-board-active");
      if (ov) ov.classList.remove("show");
      if (focusBar) {
        focusBar.classList.add("show");
        focusBar.innerHTML =
          `<button type="button" class="focus-chip ${focusDept === "all" ? "active" : ""}" onclick="setOfficeFocusDept('all')">全部 (9)</button>` +
          DEPT_META.map(d => {
            const shortTitle = d.title.replace("辦公室", "").replace("部", "");
            return `<button type="button" class="focus-chip ${focusDept === d.key ? "active" : ""}" onclick="setOfficeFocusDept('${d.key}')">${shortTitle}</button>`;
          }).join("");
      }
      apply3dFocusFilter();
    }
  }
  window.renderOfficeEnhancements = renderOfficeEnhancements;

  /* ---------- 3. COMPACT SINGLE-ROW 8-BIT SPEAKER SWITCHER ---------- */
  function renderCompactSpeakerSwitcher() {
    const sw = document.getElementById("speakerSwitcher");
    if (!sw || typeof currentView === "undefined") return;
    if (currentView !== "office" || typeof OFFICE_AGENTS === "undefined") return;

    const curId = typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "cosmo";
    const optGroups = DEPT_META.map(dept => {
      const opts = dept.agents
        .map(id => OFFICE_AGENTS[id])
        .filter(Boolean)
        .map(a => {
          const st = a.status === "running" ? " 🟢" : (a.status === "waiting" ? " 🟡" : "");
          return `<option value="${esc(a.id)}" ${a.id === curId ? "selected" : ""}>${esc(a.name)}${st}</option>`;
        }).join("");
      return `<optgroup label="${esc(dept.title)}">${opts}</optgroup>`;
    }).join("");

    // Show Cosmo + currently running/selected quick chip
    const quickIds = ["cosmo"];
    if (curId !== "cosmo" && OFFICE_AGENTS[curId]) quickIds.push(curId);
    Object.values(OFFICE_AGENTS).forEach(a => {
      if (a.status === "running" && !quickIds.includes(a.id) && quickIds.length < 4) {
        quickIds.push(a.id);
      }
    });

    const quickBtns = quickIds.map(id => {
      const a = OFFICE_AGENTS[id];
      if (!a) return "";
      return `<button type="button" class="sw-btn ${id === curId ? "active" : ""}" onclick="switchSpeaker('${esc(id)}')">${esc(a.name)}</button>`;
    }).join("");

    sw.innerHTML = `
      <span style="font-size:10px;font-weight:800;white-space:nowrap;">對話：</span>
      <select class="sw-select" aria-label="選擇對話同事" onchange="switchSpeaker(this.value)">${optGroups}</select>
      ${quickBtns}
    `;
  }

  /* ---------- 4. HOOKS & OBSERVERS (CosmosBus) ---------- */
  function hookLifecycle() {
    if (Bus) {
      Bus.on("view:change", ({ view }) => {
        if (view === "sops" || view === "publish") {
          document.querySelectorAll(".nav-tab").forEach(b => b.classList.toggle("active", b.dataset.view === "office"));
          if (view === "sops") renderSopOfficeSubnav();
        }
        organizeNavTabs();
        syncNavSlider(false);
        renderOfficeEnhancements();
        renderCompactSpeakerSwitcher();
      });

      Bus.on("speaker:change", () => {
        renderCompactSpeakerSwitcher();
        setTimeout(syncEnginePillLabel, 15);
        if (officeMode === "board" && typeof currentView !== "undefined" && currentView === "office") {
          renderOfficeBoard();
        }
      });

      Bus.on("engines:updated", () => setTimeout(syncEnginePillLabel, 15));
      Bus.on("runs:updated", () => setTimeout(syncEnginePillLabel, 15));

      Bus.on("approval:change", () => {
        renderOfficeEnhancements();
      });

      Bus.on("drawer:open", () => {
        const strip = document.getElementById("officeHeaderStrip");
        if (strip) strip.classList.add("drawer-hidden");
      });

      Bus.on("drawer:close", () => {
        const strip = document.getElementById("officeHeaderStrip");
        if (strip) strip.classList.remove("drawer-hidden");
      });
    }
    window.addEventListener("resize", () => syncNavSlider(true));

    const origCycle = window.cycleTimeMode;
    if (typeof origCycle === "function" && !window.__uiPolishTimeWrapped) {
      window.cycleTimeMode = function () {
        const res = origCycle.apply(this, arguments);
        renderToolsMenu();
        return res;
      };
      window.__uiPolishTimeWrapped = true;
    }

    // Watch .nav-right and .nav-tabs for async injections (e.g. "🟢 本機同步中")
    const navRight = document.querySelector(".nav-right");
    if (navRight && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => {
        if (!document.getElementById("cosmosToolsWrap")) renderToolsMenu();
        else {
          const dot = document.querySelector("#cosmosToolsMenuBtn .tools-sync-dot");
          if (dot) dot.classList.toggle("online", isLocalOnline());
        }
      }).observe(navRight, { childList: true });
    }

    const navTabs = document.querySelector(".nav-tabs");
    if (navTabs && typeof MutationObserver !== "undefined") {
      navTabsObserver = new MutationObserver(() => organizeNavTabs());
      navTabsObserver.observe(navTabs, { childList: true });
    }

    // Re-render compact switcher whenever renderSpatialMap repopulates #speakerSwitcher
    const sw = document.getElementById("speakerSwitcher");
    if (sw && typeof MutationObserver !== "undefined") {
      let mutating = false;
      new MutationObserver(() => {
        if (mutating) return;
        if (currentView === "office" && !sw.querySelector(".sw-select")) {
          mutating = true;
          renderCompactSpeakerSwitcher();
          renderOfficeEnhancements();
          mutating = false;
        }
      }).observe(sw, { childList: true });
    }
  }

  function syncEnginePillLabel() {
    const pill = document.getElementById("enginePillBtn");
    const menu = document.getElementById("engineMenu");
    if (!pill || !menu) return;
    const activeOpt = menu.querySelector(".engine-opt.active") || menu.querySelector(".engine-opt");
    if (!activeOpt) return;
    const eid = (activeOpt.dataset.engine || "auto").toUpperCase();
    const labelMap = { AUTO: "AUTO", GEMINI: "Gemini", CLAUDE: "Claude", CODEX: "Codex" };
    const name = labelMap[eid] || eid;
    const sm = activeOpt.querySelector("small")?.textContent?.trim() || "";
    const shortSm = sm.length > 10 ? sm.slice(0, 10) : sm;
    pill.innerHTML = `<span>⚙️ ${esc(name)}</span>${shortSm ? `<span style="font-size:10.5px;color:#71717a;">${esc(shortSm)}</span>` : ""}<span style="font-size:10px;color:#71717a;">▾</span>`;
  }

  window.toggleRpgDockCollapsed = function (forceVal) {
    const dock = document.querySelector("footer.rpg-dock");
    if (!dock) return;
    const next = typeof forceVal === "boolean" ? forceVal : !dock.classList.contains("collapsed");
    dock.classList.toggle("collapsed", next);
    try { localStorage.setItem("cosmos_rpg_dock_collapsed", next ? "1" : "0"); } catch (e) {}
    const btn = document.getElementById("rpgDockCollapseBtn");
    if (btn) btn.textContent = next ? "▴ 展開對話" : "▾ 收合對話";
    if (!next) {
      const saved = parseInt(localStorage.getItem("cosmos_rpg_dock_height") || "", 10);
      if (!isNaN(saved) && saved >= 248) {
        dock.style.height = saved + "px";
      }
    }
  };

  function setupResizableRpgDock() {
    const dock = document.querySelector("footer.rpg-dock");
    const inp = document.getElementById("rpgInput");
    const form = document.getElementById("rpgForm");
    const menu = document.getElementById("engineMenu");
    if (!dock) return;

    const LS_HEIGHT = "cosmos_rpg_dock_height";
    function clampDockHeight(h) {
      const maxH = Math.max(360, Math.round(window.innerHeight * 0.68));
      return Math.min(maxH, Math.max(248, Math.round(h)));
    }

    const saved = parseInt(localStorage.getItem(LS_HEIGHT) || "", 10);
    if (!isNaN(saved) && saved >= 248) {
      dock.style.height = clampDockHeight(saved) + "px";
      dock.classList.add("has-custom-height");
    }

    const isCollapsed = localStorage.getItem("cosmos_rpg_dock_collapsed") === "1";
    dock.classList.toggle("collapsed", isCollapsed);

    let handle = document.getElementById("rpgDockResizeHandle");
    if (!handle) {
      handle = document.createElement("div");
      handle.id = "rpgDockResizeHandle";
      handle.className = "rpg-dock-resizer";
      handle.title = "上下拖拉調整對話與輸入框高度（雙擊還原預設）";
      handle.innerHTML = `<span class="rpg-dock-grip"></span><button type="button" id="rpgDockCollapseBtn" class="rpg-dock-collapse-btn" title="收合／展開底部對話區（解放主畫面空間）">${isCollapsed ? "▴ 展開對話" : "▾ 收合對話"}</button>`;
      dock.insertBefore(handle, dock.firstChild);

      const colBtn = handle.querySelector("#rpgDockCollapseBtn");
      if (colBtn) {
        colBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
        colBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          window.toggleRpgDockCollapsed();
        });
      }

      let dragging = false;
      let startY = 0;
      let startH = 0;

      handle.addEventListener("pointerdown", (e) => {
        if (dock.classList.contains("collapsed")) return;
        dragging = true;
        startY = e.clientY;
        startH = dock.getBoundingClientRect().height;
        dock.classList.add("resizing");
        if (handle.setPointerCapture) {
          try { handle.setPointerCapture(e.pointerId); } catch (err) {}
        }
        e.preventDefault();
      });

      window.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const delta = startY - e.clientY;
        const nextH = clampDockHeight(startH + delta);
        dock.style.height = nextH + "px";
        dock.classList.add("has-custom-height");
      });

      window.addEventListener("pointerup", () => {
        if (!dragging) return;
        dragging = false;
        dock.classList.remove("resizing");
        const finalH = Math.round(dock.getBoundingClientRect().height);
        try { localStorage.setItem(LS_HEIGHT, String(finalH)); } catch (err) {}
      });

      handle.addEventListener("dblclick", () => {
        if (dock.classList.contains("collapsed")) return;
        dock.style.height = "";
        dock.classList.remove("has-custom-height");
        try { localStorage.removeItem(LS_HEIGHT); } catch (err) {}
      });
    }

    // Compact Engine Pill + Collapsed Expand Button inside #rpgForm
    if (form && menu && !document.getElementById("enginePillBtn")) {
      const sendBtn = form.querySelector(".rpg-send-btn");
      const pill = document.createElement("button");
      pill.type = "button";
      pill.id = "enginePillBtn";
      pill.className = "engine-pill-btn";
      pill.title = "切換派工 AI 引擎（AUTO / Gemini / Claude / Codex）";
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = !menu.classList.contains("popover-open");
        menu.classList.toggle("popover-open", open);
        pill.classList.toggle("open", open);
      });

      const expBtn = document.createElement("button");
      expBtn.type = "button";
      expBtn.className = "rpg-collapsed-expand-btn";
      expBtn.textContent = "▴ 展開";
      expBtn.title = "展開完整對話紀錄與同事切換列";
      expBtn.addEventListener("click", () => window.toggleRpgDockCollapsed(false));

      if (sendBtn) {
        form.insertBefore(pill, sendBtn);
        form.appendChild(expBtn);
      } else {
        form.appendChild(pill);
        form.appendChild(expBtn);
      }

      menu.addEventListener("click", (e) => {
        if (e.target.closest(".engine-opt")) {
          setTimeout(() => {
            syncEnginePillLabel();
            menu.classList.remove("popover-open");
            pill.classList.remove("open");
          }, 0);
        }
      });

      document.addEventListener("click", (e) => {
        if (menu.classList.contains("popover-open") && !menu.contains(e.target) && !pill.contains(e.target)) {
          menu.classList.remove("popover-open");
          pill.classList.remove("open");
        }
      });

      syncEnginePillLabel();
    }

    // Auto-expand when user submits a message from collapsed quick-bar so reply is immediately visible
    if (form && !form.__expandOnSubmitBound) {
      form.__expandOnSubmitBound = true;
      form.addEventListener("submit", () => {
        if (dock.classList.contains("collapsed")) {
          window.toggleRpgDockCollapsed(false);
        }
      });
    }

    // Multi-line textarea keyboard UX: Enter submits (IME-safe!), Shift+Enter inserts newline
    if (inp && inp.tagName === "TEXTAREA" && !inp.__enterBound) {
      inp.__enterBound = true;
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          if (form) {
            if (typeof form.requestSubmit === "function") form.requestSubmit();
            else form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
          }
        }
      });
    }
  }

  function init() {
    injectStyles();
    organizeNavTabs();
    syncNavSlider(true);
    renderToolsMenu();
    setupResizableRpgDock();
    hookLifecycle();
    renderOfficeEnhancements();
    renderCompactSpeakerSwitcher();
    setTimeout(() => {
      organizeNavTabs();
      syncNavSlider(true);
      renderToolsMenu();
      setupResizableRpgDock();
      renderOfficeEnhancements();
      syncEnginePillLabel();
    }, 650);
  }

  init();
})();
