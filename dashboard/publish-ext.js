// Cosmos OS — Meta / Threads Official Direct Publishing, Scheduler, Insights, UTM Builder & Image Host UI
(function () {
  if (window.__cosmosPublishExtLoaded) return;
  window.__cosmosPublishExtLoaded = true;

  const esc = (s) => (window.CosmosCore ? window.CosmosCore.esc(s) : String(s || ""));
  const escJs = (s) => (window.CosmosCore ? window.CosmosCore.escJs(s) : String(s || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'"));
  const fmtSize = (b) => (window.CosmosCore ? window.CosmosCore.fmtSize(b) : `${Math.round((b || 0) / 1024)} KB`);
  const Bus = window.CosmosBus || null;

  let activeSubTab = "queue"; // "queue" | "utm" | "media"

  let pubState = {
    items: [],
    platforms: {
      threads: { ready: false, status_label: "🟡 尚未讀取狀態" },
      instagram: { ready: false, status_label: "🟡 尚未讀取狀態" }
    },
    image_host: { ready: false, active_provider: "", status_label: "🟡 尚未設定公開圖床" },
    now: ""
  };
  let utmState = { items: [], presets: [] };
  let mediaState = { items: [], host: { ready: false, active_provider: "", status_label: "🟡 尚未設定公開圖床" } };

  let activeBrand = { id: "", name: "" };
  let filterStatus = "all";
  let filterPlatform = "all";
  let utmSearch = "";
  let toastMsg = null; // { text, isErr, exportPath }
  let busyIds = new Set();
  let uploadingImg = false;

  let formState = {
    id: "",
    platform: "threads",
    post_mode: "single", // "single" | "thread" | "carousel"
    title: "",
    text: "",
    image_url: "",
    thread_posts: [{ text: "", image_url: "" }, { text: "", image_url: "" }],
    image_urls: [],
    scheduled_at: "",
    source_file: ""
  };

  let utmForm = {
    base_url: "",
    label: "",
    utm_source: "threads",
    utm_medium: "social",
    utm_campaign: "",
    utm_content: "post",
    utm_term: "",
    note: ""
  };

  let mediaNote = "";

  function injectStyles() {
    if (document.getElementById("cosmosPublishExtStyles")) return;
    const style = document.createElement("style");
    style.id = "cosmosPublishExtStyles";
    style.textContent = `
      #view-publish {
        background: var(--canvas-bg, #f5f4f0);
      }
      .pub-page {
        max-width: 1360px;
        margin: 0 auto;
        padding: 12px 24px 36px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .pub-status-bar {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 16px;
        padding: 12px 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.03);
      }
      .pub-api-pills {
        display: flex;
        align-items: center;
        gap: 7px;
        flex-wrap: wrap;
      }
      .pub-api-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
        border: 1px solid #e4e2da;
        background: #fbfaf7;
        color: #3f3f46;
      }
      .pub-api-pill.ready {
        background: #f0fdf4;
        border-color: #86efac;
        color: #166534;
      }
      .pub-api-pill.warn {
        background: #fefce8;
        border-color: #fde047;
        color: #854d0e;
      }
      .pub-top-acts {
        display: flex;
        align-items: center;
        gap: 7px;
        flex-wrap: wrap;
      }
      .pub-subtabs {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: #fff;
        border: 1.5px solid #e4e2da;
        border-radius: 999px;
        padding: 3px;
        align-self: flex-start;
      }
      .pub-subtab-btn {
        cursor: pointer;
        border: none;
        background: transparent;
        color: #52525b;
        font-size: 12px;
        font-weight: 800;
        padding: 6px 14px;
        border-radius: 999px;
        transition: all 0.14s ease;
        white-space: nowrap;
      }
      .pub-subtab-btn:hover { color: #18181b; }
      .pub-subtab-btn.active {
        background: #18181b;
        color: #fff;
      }

      .pub-btn {
        cursor: pointer;
        border: 1.5px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 999px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 700;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: all 0.14s ease;
        white-space: nowrap;
      }
      .pub-btn:hover { border-color: #18181b; background: #fbfaf7; }
      .pub-btn:disabled { opacity: 0.55; cursor: not-allowed; }
      .pub-btn.primary {
        background: #18181b;
        color: #fff;
        border-color: #18181b;
      }
      .pub-btn.primary:hover { opacity: 0.9; background: #18181b; }
      .pub-btn.accent {
        background: #15803d;
        color: #fff;
        border-color: #15803d;
      }
      .pub-btn.accent:hover { opacity: 0.92; background: #15803d; }
      .pub-btn.danger {
        color: #b91c1c;
        border-color: #fecaca;
      }
      .pub-btn.danger:hover {
        background: #fef2f2;
        border-color: #ef4444;
      }
      .pub-btn.sm {
        padding: 4px 10px;
        font-size: 11px;
      }

      .pub-grid {
        display: grid;
        grid-template-columns: minmax(360px, 470px) minmax(0, 1fr);
        gap: 16px;
        align-items: start;
      }
      @media (max-width: 1020px) {
        .pub-grid { grid-template-columns: 1fr; }
      }

      .pub-card {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 18px;
        padding: 16px 18px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.035);
      }
      .pub-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 12px;
        flex-wrap: wrap;
      }
      .pub-card-head h3 {
        font-size: 15px;
        font-weight: 800;
        color: #18181b;
        margin: 0;
      }

      .pub-plat-seg {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        margin-bottom: 12px;
      }
      .pub-plat-btn {
        cursor: pointer;
        border: 1.5px solid #e4e2da;
        background: #fbfaf7;
        color: #52525b;
        border-radius: 12px;
        padding: 9px 10px;
        text-align: left;
        transition: all 0.14s ease;
      }
      .pub-plat-btn strong { display: block; font-size: 12.5px; color: #18181b; }
      .pub-plat-btn span { display: block; font-size: 10.5px; color: #71717a; margin-top: 2px; }
      .pub-plat-btn.active {
        border-color: #18181b;
        background: #fff;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
      }

      .pub-field {
        display: flex;
        flex-direction: column;
        gap: 5px;
        margin-bottom: 11px;
      }
      .pub-field label {
        font-size: 11.5px;
        font-weight: 800;
        color: #3f3f46;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: wrap;
      }
      .pub-row-2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }
      .pub-input, .pub-textarea {
        width: 100%;
        border: 1.5px solid #d4d1c7;
        border-radius: 11px;
        padding: 9px 11px;
        font-size: 13px;
        font-family: inherit;
        background: #fff;
        color: #18181b;
        outline: none;
        box-sizing: border-box;
      }
      .pub-input:focus, .pub-textarea:focus {
        border-color: #18181b;
        box-shadow: 0 0 0 3px rgba(24, 24, 27, 0.08);
      }
      .pub-textarea {
        min-height: 165px;
        resize: vertical;
        line-height: 1.65;
      }
      .pub-char-cnt {
        font-size: 11px;
        font-weight: 800;
        color: #52525b;
      }
      .pub-char-cnt.over { color: #dc2626; }
      .pub-quick-times {
        display: flex;
        gap: 5px;
        flex-wrap: wrap;
        margin-top: 4px;
      }
      .pub-chip {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fbfaf7;
        color: #3f3f46;
        border-radius: 999px;
        padding: 2px 9px;
        font-size: 10.5px;
        font-weight: 700;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .pub-chip:hover { border-color: #18181b; background: #fff; color: #18181b; }

      /* Drag & Drop Upload Box */
      .pub-dropzone {
        margin-top: 6px;
        border: 1.5px dashed #d4d1c7;
        border-radius: 12px;
        padding: 10px 12px;
        background: #fbfaf7;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        transition: all 0.15s ease;
      }
      .pub-dropzone.dragover {
        border-color: #18181b;
        background: #fefce8;
      }
      .pub-dropzone-big {
        border: 2px dashed #d4d1c7;
        border-radius: 16px;
        padding: 24px 18px;
        background: #fbfaf7;
        text-align: center;
        cursor: pointer;
        transition: all 0.15s ease;
      }
      .pub-dropzone-big.dragover, .pub-dropzone-big:hover {
        border-color: #18181b;
        background: #fefce8;
      }

      /* Media Gallery Grid */
      .media-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
        gap: 12px;
      }
      .media-card {
        background: #fbfaf7;
        border: 1.5px solid #e4e2da;
        border-radius: 14px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        transition: border-color 0.14s ease, background 0.14s ease;
      }
      .media-card:hover { background: #fff; border-color: #18181b; }
      .media-thumb-wrap {
        aspect-ratio: 4 / 3;
        background: #eceae2;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .media-thumb {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .media-meta {
        padding: 10px 11px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex: 1;
      }

      /* UTM Preview & Table */
      .utm-preview-box {
        background: #fbfaf7;
        border: 1.5px solid #e4e2da;
        border-radius: 11px;
        padding: 9px 11px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 11.5px;
        color: #18181b;
        word-break: break-all;
        line-height: 1.5;
      }
      .utm-row {
        border: 1.5px solid #e4e2da;
        border-radius: 13px;
        padding: 11px 13px;
        background: #fbfaf7;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .utm-row:hover { background: #fff; border-color: #d4d1c7; }

      .pub-kpi-strip {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
        margin-bottom: 12px;
      }
      @media (max-width: 640px) {
        .pub-kpi-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      .pub-kpi {
        background: #fbfaf7;
        border: 1px solid #eceae2;
        border-radius: 12px;
        padding: 9px 11px;
      }
      .pub-kpi-num { font-size: 17px; font-weight: 800; color: #18181b; }
      .pub-kpi-lbl { font-size: 11px; color: #71717a; margin-top: 2px; font-weight: 700; }

      .pub-filters {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 12px;
      }

      .pub-list {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .pub-item {
        border: 1.5px solid #e4e2da;
        border-radius: 14px;
        padding: 13px 14px;
        background: #fbfaf7;
        transition: border-color 0.14s ease, background 0.14s ease;
      }
      .pub-item:hover { background: #fff; border-color: #d4d1c7; }
      .pub-item.published { background: #fff; border-color: #bbf7d0; }
      .pub-item.failed { background: #fff; border-color: #fecaca; }
      .pub-item-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 7px;
      }
      .pub-badges {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .pub-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 10.5px;
        font-weight: 800;
        padding: 2px 8px;
        border-radius: 999px;
        background: #eceae2;
        color: #3f3f46;
      }
      .pub-badge.threads { background: #18181b; color: #fff; }
      .pub-badge.ig { background: #fdf2f8; color: #9d174d; border: 1px solid #fbcfe8; }
      .pub-badge.st-scheduled { background: #fef08a; color: #854d0e; }
      .pub-badge.st-published { background: #dcfce7; color: #166534; }
      .pub-badge.st-failed { background: #fee2e2; color: #991b1b; }
      .pub-badge.st-confirm { background: #ffedd5; color: #9a3412; }
      .pub-badge.st-draft { background: #f4f4f5; color: #52525b; }
      .pub-badge.cp-ok { background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
      .pub-badge.cp-wait { background: #f5f4f0; color: #71717a; border: 1px dashed #d4d1c7; }

      .pub-item-text {
        font-size: 12.5px;
        line-height: 1.6;
        color: #27272a;
        white-space: pre-wrap;
        word-break: break-word;
        background: #fff;
        border: 1px solid #eceae2;
        border-radius: 10px;
        padding: 9px 11px;
        max-height: 140px;
        overflow-y: auto;
        margin: 6px 0 8px;
      }
      .pub-metrics-grid {
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 6px;
        margin: 8px 0;
      }
      @media (max-width: 640px) {
        .pub-metrics-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      }
      .pub-metric-cell {
        background: #fbfaf7;
        border: 1px solid #eceae2;
        border-radius: 9px;
        padding: 6px 8px;
        text-align: center;
      }
      .pub-metric-cell strong { display: block; font-size: 14px; font-weight: 800; color: #18181b; }
      .pub-metric-cell span { font-size: 10px; color: #71717a; font-weight: 700; }

      .pub-item-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 8px;
      }
      .pub-item-acts {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .pub-err-box {
        margin: 6px 0;
        padding: 7px 10px;
        border-radius: 9px;
        background: #fef2f2;
        border: 1px solid #fecaca;
        color: #991b1b;
        font-size: 11.5px;
        font-weight: 700;
      }
      .pub-err-box.confirm { background: #fff7ed; border-color: #fed7aa; color: #9a3412; }
      .nav-tab[data-pub-confirm]::after {
        content: attr(data-pub-confirm);
        margin-left: 5px;
        padding: 1px 6px;
        border-radius: 999px;
        background: #ea580c;
        color: #fff;
        font-size: 10.5px;
        font-weight: 800;
      }
      .pub-edit-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-radius: 10px;
        background: #fefce8;
        border: 1px solid #fde047;
        color: #854d0e;
        font-size: 11.5px;
        font-weight: 700;
        margin-bottom: 10px;
      }
      .pub-toast {
        padding: 10px 14px;
        border-radius: 12px;
        font-size: 12.5px;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .pub-toast.ok { background: #f0fdf4; border: 1.5px solid #86efac; color: #166534; }
      .pub-toast.err { background: #fef2f2; border: 1.5px solid #fca5a5; color: #991b1b; }

      /* Post Mode Toggle (Single vs Thread Chain / IG Carousel) */
      .pub-mode-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-bottom: 12px;
        padding: 6px 8px;
        border-radius: 11px;
        background: #f5f4f0;
        border: 1px solid #e4e2da;
      }
      .pub-mode-pill {
        cursor: pointer;
        border: 1px solid transparent;
        background: transparent;
        color: #52525b;
        border-radius: 999px;
        padding: 5px 11px;
        font-size: 11.5px;
        font-weight: 800;
        font-family: inherit;
        transition: all 0.14s ease;
      }
      .pub-mode-pill:hover { background: #fff; color: #18181b; }
      .pub-mode-pill.active {
        background: #18181b;
        color: #fff;
        box-shadow: 0 2px 8px rgba(0,0,0,0.12);
      }

      /* Threads Multi-Post Chain Editor */
      .pub-thread-list {
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .pub-thread-card {
        border: 1.5px solid #d4d1c7;
        border-radius: 12px;
        background: #fbfaf7;
        padding: 9px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        position: relative;
      }
      .pub-thread-card:focus-within {
        border-color: #18181b;
        background: #fff;
      }
      .pub-thread-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: wrap;
      }
      .pub-thread-idx {
        font-size: 11px;
        font-weight: 800;
        color: #18181b;
        background: #eceae2;
        padding: 2px 8px;
        border-radius: 999px;
      }
      .pub-thread-ta {
        width: 100%;
        min-height: 76px;
        resize: vertical;
        border: 1px solid #e4e2da;
        border-radius: 9px;
        padding: 8px 9px;
        font-size: 12.5px;
        line-height: 1.55;
        font-family: inherit;
        background: #fff;
        color: #18181b;
        box-sizing: border-box;
      }
      .pub-thread-ta:focus { outline: none; border-color: #18181b; }

      /* Instagram Carousel Multi-Image Strip */
      .pub-carousel-strip {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(106px, 1fr));
        gap: 8px;
        margin-top: 8px;
      }
      .pub-carousel-item {
        border: 1.5px solid #d4d1c7;
        border-radius: 10px;
        background: #fff;
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }
      .pub-carousel-thumb-wrap {
        position: relative;
        aspect-ratio: 4 / 5;
        background: #f5f4f0;
        overflow: hidden;
      }
      .pub-carousel-thumb {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .pub-carousel-idx {
        position: absolute;
        top: 5px;
        left: 5px;
        background: rgba(24,24,27,0.86);
        color: #fff;
        font-size: 10px;
        font-weight: 800;
        padding: 2px 6px;
        border-radius: 999px;
      }
      .pub-carousel-acts {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 2px;
        padding: 4px;
        background: #fbfaf7;
        border-top: 1px solid #eceae2;
      }
      .pub-carousel-acts button {
        cursor: pointer;
        border: 1px solid #d4d1c7;
        background: #fff;
        color: #18181b;
        border-radius: 6px;
        padding: 2px 5px;
        font-size: 10px;
        font-weight: 800;
        font-family: inherit;
      }
      .pub-carousel-acts button:hover:not(:disabled) { border-color: #18181b; }
      .pub-carousel-acts button:disabled { opacity: 0.35; cursor: not-allowed; }
    `;
    document.head.appendChild(style);
  }

  function ensureSection() {
    let sec = document.getElementById("view-publish");
    if (sec) return sec;
    const main = document.querySelector(".main-area");
    if (!main) return null;
    sec = document.createElement("section");
    sec.className = "view-section";
    sec.id = "view-publish";
    main.appendChild(sec);
    return sec;
  }

  function setToast(text, isErr, exportPath) {
    toastMsg = { text: String(text || ""), isErr: !!isErr, exportPath: exportPath || "" };
    renderPublishView();
  }

  function formatLocalDatetimeOffset(hoursAdd, fixedHour) {
    const d = new Date();
    if (typeof hoursAdd === "number") {
      d.setHours(d.getHours() + hoursAdd);
    } else if (typeof fixedHour === "number") {
      if (fixedHour <= d.getHours()) d.setDate(d.getDate() + 1);
      d.setHours(fixedHour, 0, 0, 0);
    }
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function computeUtmPreview() {
    const base = (utmForm.base_url || "").trim();
    if (!base) return "（輸入目標網址與參數後，這裡會即時顯示標準化 UTM 網址）";
    try {
      const u = new URL(base);
      const norm = (s) => String(s || "").trim().replace(/\s+/g, "_").replace(/[A-Z]/g, c => c.toLowerCase());
      const src = norm(utmForm.utm_source);
      const med = norm(utmForm.utm_medium);
      const cmp = norm(utmForm.utm_campaign);
      const cnt = norm(utmForm.utm_content);
      const trm = norm(utmForm.utm_term);
      if (src) u.searchParams.set("utm_source", src);
      if (med) u.searchParams.set("utm_medium", med);
      if (cmp) u.searchParams.set("utm_campaign", cmp);
      if (cnt) u.searchParams.set("utm_content", cnt);
      else u.searchParams.delete("utm_content");
      if (trm) u.searchParams.set("utm_term", trm);
      else u.searchParams.delete("utm_term");
      return u.toString();
    } catch (e) {
      return "⚠️ 請輸入完整網址（需以 https:// 或 http:// 開頭）";
    }
  }

  async function fetchActiveBrand() {
    try {
      const r = await fetch("/api/brands", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        if (d && d.active_brand) {
          activeBrand = { id: d.active_brand.id || "", name: d.active_brand.name || "" };
        }
      }
    } catch (e) {}
  }

  async function fetchAllPublishData() {
    try {
      const [qRes, uRes, mRes] = await Promise.all([
        fetch("/api/publish/queue", { cache: "no-store" }),
        fetch("/api/utm/list", { cache: "no-store" }),
        fetch("/api/media/list", { cache: "no-store" })
      ]);
      if (qRes.ok) {
        const d = await qRes.json();
        if (d && d.ok) pubState = d;
      }
      if (uRes.ok) {
        const d = await uRes.json();
        if (d && d.ok) utmState = d;
      }
      if (mRes.ok) {
        const d = await mRes.json();
        if (d && d.ok) mediaState = d;
      }
      renderPublishView();
    } catch (e) {}
  }

  function syncFormInputsToState() {
    const t = document.getElementById("pubTitleInp");
    const tx = document.getElementById("pubTextInp");
    const img = document.getElementById("pubImageInp");
    const sc = document.getElementById("pubSchedInp");
    if (t) formState.title = t.value;
    if (tx) formState.text = tx.value;
    if (img) formState.image_url = img.value;
    if (sc) formState.scheduled_at = sc.value;
    if (formState.platform === "threads" && formState.post_mode === "thread") {
      const tas = document.querySelectorAll("[data-thread-text-idx]");
      if (tas.length) {
        tas.forEach(el => {
          const i = Number(el.dataset.threadTextIdx);
          if (Number.isInteger(i) && formState.thread_posts[i]) {
            formState.thread_posts[i].text = el.value;
          }
        });
      }
      const imgs = document.querySelectorAll("[data-thread-img-idx]");
      if (imgs.length) {
        imgs.forEach(el => {
          const i = Number(el.dataset.threadImgIdx);
          if (Number.isInteger(i) && formState.thread_posts[i]) {
            formState.thread_posts[i].image_url = el.value;
          }
        });
      }
    }
  }

  function syncUtmInputsToState() {
    const map = [
      ["utmBaseInp", "base_url"],
      ["utmLabelInp", "label"],
      ["utmSrcInp", "utm_source"],
      ["utmMedInp", "utm_medium"],
      ["utmCmpInp", "utm_campaign"],
      ["utmCntInp", "utm_content"],
      ["utmTrmInp", "utm_term"],
      ["utmNoteInp", "note"]
    ];
    map.forEach(([id, k]) => {
      const el = document.getElementById(id);
      if (el) utmForm[k] = el.value;
    });
  }

  function updateCharCounterDom() {
    const tx = document.getElementById("pubTextInp");
    const el = document.getElementById("pubCharCount");
    if (!tx || !el) return;
    formState.text = tx.value;
    const limit = formState.platform === "threads" ? 500 : 2200;
    const len = tx.value.length;
    el.textContent = `${len} / ${limit} 字`;
    el.classList.toggle("over", len > limit);
  }

  function updateThreadCharCounterDom(idx, ta) {
    if (!ta) return;
    if (formState.thread_posts[idx]) {
      formState.thread_posts[idx].text = ta.value;
    }
    const el = document.getElementById(`pubThreadCnt_${idx}`);
    if (!el) return;
    const len = ta.value.length;
    el.textContent = `${len} / 500 字`;
    el.classList.toggle("over", len > 500);
  }

  function splitTextIntoThreadChunks(rawText) {
    const src = String(rawText || "").replace(/\r\n?/g, "\n").trim();
    if (!src) return [];
    const MAX_LEN = 480;
    const MAX_POSTS = 10;

    const splitOversized = (block) => {
      const s = block.trim();
      if (s.length <= MAX_LEN) return [s];
      const out = [];
      let rem = s;
      while (rem.length > MAX_LEN) {
        let cut = -1;
        for (let i = Math.min(MAX_LEN, rem.length - 1); i >= 220; i--) {
          if ("。！？\n".includes(rem[i])) {
            cut = i + 1;
            break;
          }
        }
        if (cut === -1) cut = MAX_LEN;
        out.push(rem.slice(0, cut).trim());
        rem = rem.slice(cut).trim();
      }
      if (rem) out.push(rem);
      return out;
    };

    // Priority 1: explicit --- separator
    if (/\n\s*---+\s*\n/.test(src)) {
      const parts = src.split(/\n\s*---+\s*\n/).map(p => p.trim()).filter(Boolean);
      const chunks = [];
      parts.forEach(p => chunks.push(...splitOversized(p)));
      return chunks.slice(0, MAX_POSTS);
    }

    // Priority 2: blank-line paragraphs packed greedily within 480 chars
    const paras = src.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    if (paras.length >= 2) {
      // If 2..10 short paragraphs and total <= 480 * paras, keep each paragraph as its own post when concise, else pack
      if (paras.length <= MAX_POSTS && paras.every(p => p.length <= MAX_LEN)) {
        return paras;
      }
      const chunks = [];
      let cur = "";
      for (const p of paras) {
        const pieces = splitOversized(p);
        for (const piece of pieces) {
          if (!cur) {
            cur = piece;
          } else if (cur.length + 2 + piece.length <= MAX_LEN) {
            cur = `${cur}\n\n${piece}`;
          } else {
            chunks.push(cur);
            cur = piece;
          }
        }
      }
      if (cur) chunks.push(cur);
      return chunks.slice(0, MAX_POSTS);
    }

    return splitOversized(src).slice(0, MAX_POSTS);
  }

  function updateUtmPreviewDom() {
    syncUtmInputsToState();
    const box = document.getElementById("utmLivePreview");
    if (box) box.textContent = computeUtmPreview();
  }

  function renderPublishSubnav() {
    const pendingCnt = typeof approvals !== "undefined" ? approvals.length : 0;
    return `
      <div id="publishOfficeSubnav" class="sop-office-subnav">
        <div class="office-seg">
          <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('board')">🗂️ 部門編制看板</button>
          <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('3d')">🗺️ 3D 空間舞台</button>
          <button type="button" class="office-seg-btn" onclick="setOfficeViewMode('sops')">🧭 我的 SOP</button>
          <button type="button" class="office-seg-btn active" onclick="setOfficeViewMode('publish')">📣 發文排程</button>
        </div>
        <button type="button" class="office-gate-pill" onclick="openModal('approvalModal')" title="開啟待你確認與工作區檔案預覽">
          <span>📌 待你確認</span>
          <span class="office-gate-cnt ${pendingCnt === 0 ? "zero" : ""}">${pendingCnt}</span>
        </button>
      </div>
    `;
  }

  /** Threads 串文發到一半中斷時，已經公開的則數（全部發完或還沒開始都回傳 0）。 */
  function sentPostCount(it) {
    const total = Array.isArray(it.thread_posts) ? it.thread_posts.length : 0;
    const sent = Array.isArray(it.post_ids) ? it.post_ids.length : 0;
    return it.status !== "published" && sent > 0 && sent < total ? sent : 0;
  }

  /** 排程逾時不會自動補發，所以在頂部「辦公室」分頁標出有幾篇在等確認，不用點進發文排程才發現。 */
  function renderNavConfirmCount() {
    const tab = document.querySelector('.nav-tab[data-view="office"]');
    if (!tab) return;
    const cnt = (pubState.items || []).filter(x => x.status === "needs_confirm").length;
    // 用屬性＋CSS 顯示：ui-polish.js 會重寫分頁文字，放在裡面的元素會被清掉。
    if (cnt) tab.dataset.pubConfirm = `📣${cnt}`;
    else delete tab.dataset.pubConfirm;
    tab.title = cnt ? `發文排程有 ${cnt} 篇貼文等你確認` : "";
  }

  async function refreshNavConfirmCount() {
    try {
      const r = await fetch("/api/publish/queue", { cache: "no-store" });
      const d = await r.json();
      if (r.ok && d.ok) {
        pubState = d;
        renderNavConfirmCount();
      }
    } catch (e) {}
  }

  function renderQueueTabHtml() {
    const items = Array.isArray(pubState.items) ? pubState.items : [];
    const host = mediaState.host || pubState.image_host || { ready: false };

    const scheduledCnt = items.filter(x => x.status === "scheduled").length;
    const confirmCnt = items.filter(x => x.status === "needs_confirm").length;
    const publishedItems = items.filter(x => x.status === "published");
    const totalViews = publishedItems.reduce((s, x) => s + Number((x.metrics && (x.metrics.views || x.metrics.reach)) || 0), 0);
    const totalEng = publishedItems.reduce((s, x) => {
      const m = x.metrics || {};
      return s + Number(m.likes || 0) + Number(m.replies || 0) + Number(m.reposts || m.shares || 0) + Number(m.saved || m.quotes || 0);
    }, 0);

    const filtered = items.filter(it => {
      if (filterStatus !== "all" && it.status !== filterStatus) return false;
      if (filterPlatform !== "all" && it.platform !== filterPlatform) return false;
      return true;
    });

    const isThreadMode = formState.platform === "threads" && formState.post_mode === "thread";
    const isCarouselMode = formState.platform === "instagram" && formState.post_mode === "carousel";
    const limit = formState.platform === "threads" ? 500 : 2200;
    const curLen = (formState.text || "").length;
    const imgUrlClean = (formState.image_url || "").trim();
    const imgPreviewHtml = imgUrlClean.startsWith("https://")
      ? `<div style="margin-top:6px;display:flex;align-items:center;gap:8px;font-size:11px;color:#52525b;">
           <img src="${esc(imgUrlClean)}" alt="預覽圖" style="width:48px;height:48px;object-fit:cover;border-radius:8px;border:1px solid #d4d1c7;" onerror="this.style.display='none';" />
           <span style="flex:1;word-break:break-all;">已套用公開 HTTPS 圖片</span>
           <button type="button" class="pub-chip" onclick="clearComposerImage()">清除圖片</button>
         </div>`
      : "";

    const threadPosts = Array.isArray(formState.thread_posts) && formState.thread_posts.length
      ? formState.thread_posts
      : [{ text: "", image_url: "" }, { text: "", image_url: "" }];
    const carouselUrls = Array.isArray(formState.image_urls) ? formState.image_urls : [];

    const modeSelectorHtml = formState.platform === "threads"
      ? `
        <div class="pub-mode-row">
          <span style="font-size:11px;font-weight:800;color:#71717a;padding:0 4px;">發文型態</span>
          <button type="button" class="pub-mode-pill ${!isThreadMode ? "active" : ""}" onclick="setPublishPostMode('single')">📝 單篇貼文</button>
          <button type="button" class="pub-mode-pill ${isThreadMode ? "active" : ""}" onclick="setPublishPostMode('thread')">🧵 多則串文（2–10 則）</button>
          <button type="button" class="pub-chip" style="margin-left:auto;" onclick="autoSplitTextToThread()" title="將目前長文依 --- 或空行自動拆成多則 <=480 字串文">🪄 自動拆串文</button>
        </div>
      `
      : `
        <div class="pub-mode-row">
          <span style="font-size:11px;font-weight:800;color:#71717a;padding:0 4px;">發文型態</span>
          <button type="button" class="pub-mode-pill ${!isCarouselMode ? "active" : ""}" onclick="setPublishPostMode('single')">🖼️ 單圖貼文</button>
          <button type="button" class="pub-mode-pill ${isCarouselMode ? "active" : ""}" onclick="setPublishPostMode('carousel')">🎠 多圖輪播（2–10 張）</button>
        </div>
      `;

    const threadEditorHtml = `
      <div class="pub-field">
        <label>
          <span>🧵 Threads 多則串文內容（依序以 reply_to_id 官方串接，共 ${threadPosts.length} / 10 則）</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="pub-chip" onclick="setPublishSubTab('utm')" title="建立或挑選 UTM 連結，自動附加在最後一則串文">🔗 末則插 UTM</button>
            <button type="button" class="pub-chip" onclick="autoSplitTextToThread()" title="依 --- 或空行重新自動拆段">🪄 依空行／--- 拆段</button>
          </div>
        </label>
        <div class="pub-thread-list">
          ${threadPosts.map((p, idx) => {
            const pLen = (p.text || "").length;
            const roleLbl = idx === 0 ? "第 1 則 · Hook 開場" : (idx === threadPosts.length - 1 ? `第 ${idx + 1} 則 · 收尾／CTA` : `第 ${idx + 1} 則`);
            return `
              <div class="pub-thread-card">
                <div class="pub-thread-head">
                  <span class="pub-thread-idx">${esc(roleLbl)}</span>
                  <div style="display:flex;align-items:center;gap:5px;">
                    <span id="pubThreadCnt_${idx}" class="pub-char-cnt ${pLen > 500 ? "over" : ""}">${pLen} / 500 字</span>
                    <button type="button" class="pub-chip" ${idx === 0 ? "disabled" : ""} onclick="moveThreadPost(${idx}, -1)" title="上移">↑</button>
                    <button type="button" class="pub-chip" ${idx === threadPosts.length - 1 ? "disabled" : ""} onclick="moveThreadPost(${idx}, 1)" title="下移">↓</button>
                    ${threadPosts.length > 2 ? `<button type="button" class="pub-chip" onclick="removeThreadPost(${idx})" title="刪除此則">✕</button>` : ""}
                  </div>
                </div>
                <textarea class="pub-thread-ta" data-thread-text-idx="${idx}" placeholder="${idx === 0 ? "第 1 則：放最強 Hook 開場（≤ 500 字）..." : "接續上則往下串接的內容（≤ 500 字）..."}">${esc(p.text || "")}</textarea>
                <input class="pub-input" style="padding:5px 8px;font-size:11.5px;" type="url" data-thread-img-idx="${idx}" value="${esc(p.image_url || "")}" placeholder="（選填）這一則要配的公開 https:// 圖片網址" />
              </div>
            `;
          }).join("")}
        </div>
        <div style="display:flex;gap:6px;align-items:center;justify-content:space-between;margin-top:8px;flex-wrap:wrap;">
          <button type="button" class="pub-btn sm" ${threadPosts.length >= 10 ? "disabled" : ""} onclick="addThreadPost()">＋ 新增一則串文（${threadPosts.length} / 10）</button>
          <span style="font-size:11px;color:#71717a;">送出前系統會逐則驗證字數 ≤ 500，不會只發一半卡住。</span>
        </div>
      </div>
    `;

    const carouselEditorHtml = `
      <div class="pub-field">
        <label>
          <span>🎠 Instagram 輪播圖組（2–10 張公開 HTTPS 圖，目前已選 ${carouselUrls.length} / 10 張）</span>
          <span style="font-size:10.5px;color:#71717a;font-weight:600;">拖拉多張 Canva 圖卡可批次上傳</span>
        </label>
        <div style="display:flex;gap:6px;">
          <input id="pubCarouselUrlInp" class="pub-input" type="url" placeholder="貼上公開 https:// 圖片網址後點右側加入..." />
          <button type="button" class="pub-btn sm primary" onclick="addCarouselImageUrl()">＋ 加入</button>
        </div>
        <div id="pubComposerDropzone" class="pub-dropzone">
          <div style="font-size:11px;color:#52525b;">
            ${uploadingImg
              ? "⏳ 正在批次上傳輪播圖至公開圖床..."
              : (host.ready
                  ? `📤 一次拖拉 2–10 張 Canva 匯出圖卡（PNG/JPG/WEBP ≤8MB · 經 ${esc(host.active_provider)}）`
                  : "🖼️ 尚未設定圖床，設好免費 imgbb / Cloudinary 即可一次拖拉上傳多張圖卡")}
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            <input id="pubComposerFileInp" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple style="display:none;" />
            ${host.ready
              ? `<button type="button" class="pub-chip" ${uploadingImg ? "disabled" : ""} onclick="document.getElementById('pubComposerFileInp')?.click()">📤 批次選檔上傳</button>`
              : `<button type="button" class="pub-chip" onclick="window.openConnectionsModal && window.openConnectionsModal()">🔑 設定圖床</button>`}
            <button type="button" class="pub-chip" onclick="setPublishSubTab('media')">🖼️ 從素材庫加入 (${(mediaState.items || []).length})</button>
            <a href="https://www.canva.com/" target="_blank" rel="noopener noreferrer" class="pub-chip">🎨 Canva</a>
          </div>
        </div>
        ${carouselUrls.length ? `
          <div class="pub-carousel-strip">
            ${carouselUrls.map((u, idx) => `
              <div class="pub-carousel-item">
                <div class="pub-carousel-thumb-wrap">
                  <img class="pub-carousel-thumb" src="${esc(u)}" alt="輪播第 ${idx + 1} 張" loading="lazy" />
                  <span class="pub-carousel-idx">${idx + 1}/${carouselUrls.length}</span>
                </div>
                <div class="pub-carousel-acts">
                  <button type="button" ${idx === 0 ? "disabled" : ""} onclick="moveCarouselImage(${idx}, -1)" title="往前移">←</button>
                  <button type="button" ${idx === carouselUrls.length - 1 ? "disabled" : ""} onclick="moveCarouselImage(${idx}, 1)" title="往後移">→</button>
                  <button type="button" onclick="removeCarouselImage(${idx})" title="移除這張" style="color:#b91c1c;">✕</button>
                </div>
              </div>
            `).join("")}
          </div>
        ` : `<div style="font-size:11.5px;color:#71717a;margin-top:6px;">尚未加入輪播圖片（Instagram 官方 API 規定輪播至少 2 張、最多 10 張）。</div>`}
      </div>
    `;

    const queueCardsHtml = filtered.map(it => {
      const isPub = it.status === "published";
      const isFail = it.status === "failed";
      const isBusy = busyIds.has(it.id);
      const isSending = it.status === "publishing";
      const sentCnt = sentPostCount(it);
      const stMap = {
        draft: ["st-draft", "📝 草稿"],
        scheduled: ["st-scheduled", "📅 排程中"],
        publishing: ["st-scheduled", "⏳ 發布中"],
        needs_confirm: ["st-confirm", "✋ 等你確認"],
        published: ["st-published", "✅ 已發布"],
        failed: ["st-failed", "❌ 失敗"]
      };
      const [stCls, stTxt] = stMap[it.status] || ["st-draft", it.status || "草稿"];
      const platCls = it.platform === "instagram" ? "ig" : "threads";
      const platTxt = it.platform === "instagram" ? "📸 Instagram" : "🧵 Threads";
      const timeMeta = isPub
        ? `發於 ${String(it.published_at || "").slice(0, 16)}`
        : (it.scheduled_at ? `預定 ${String(it.scheduled_at).replace("T", " ").slice(0, 16)}` : `更新 ${String(it.updated_at || "").slice(0, 16)}`);

      let metricsBlock = "";
      if (isPub) {
        const m = it.metrics || {};
        const views = Number(m.views || m.reach || 0);
        const likes = Number(m.likes || 0);
        const replies = Number(m.replies || 0);
        const reposts = Number(m.reposts || m.shares || 0);
        const savedQ = Number(m.saved || m.quotes || 0);
        const cp = it.checkpoints || {};
        const cp24 = cp.h24_done ? `<span class="pub-badge cp-ok">24h ✓</span>` : `<span class="pub-badge cp-wait">待 24h 自動追蹤</span>`;
        const cp7d = cp.d7_done ? `<span class="pub-badge cp-ok">7d ✓</span>` : `<span class="pub-badge cp-wait">待 7d 追蹤</span>`;
        metricsBlock = `
          <div class="pub-metrics-grid">
            <div class="pub-metric-cell"><strong>${views.toLocaleString()}</strong><span>${it.platform === "instagram" ? "👁️ 觸及" : "👁️ 瀏覽"}</span></div>
            <div class="pub-metric-cell"><strong>${likes.toLocaleString()}</strong><span>❤️ 愛心</span></div>
            <div class="pub-metric-cell"><strong>${replies.toLocaleString()}</strong><span>💬 回覆</span></div>
            <div class="pub-metric-cell"><strong>${reposts.toLocaleString()}</strong><span>${it.platform === "instagram" ? "↗ 分享" : "🔁 轉發"}</span></div>
            <div class="pub-metric-cell"><strong>${savedQ.toLocaleString()}</strong><span>${it.platform === "instagram" ? "🔖 收藏" : "❝ 引用"}</span></div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:#71717a;">
            ${cp24} ${cp7d}
            ${it.tracked_at ? `<span>· 最後更新：${esc(String(it.tracked_at).slice(0, 16))}</span>` : `<span>· 尚無快照，點右側「🔄 更新成效」</span>`}
          </div>
        `;
      }

      const safePostUrl = (it.post_url && /^https:\/\//i.test(it.post_url)) ? it.post_url : "";
      const actsHtml = isPub
        ? `
          <button type="button" class="pub-btn sm" ${isBusy ? "disabled" : ""} onclick="trackPublishItem('${escJs(it.id)}')">${isBusy ? "⏳ 抓取中..." : "🔄 更新成效"}</button>
          ${safePostUrl ? `<a href="${esc(safePostUrl)}" target="_blank" rel="noopener noreferrer" class="pub-btn sm" style="text-decoration:none;">↗ 原貼文</a>` : ""}
          <button type="button" class="pub-btn sm danger" onclick="deletePublishItem('${escJs(it.id)}')">🗑️</button>
        `
        : isSending
        ? `<button type="button" class="pub-btn sm" onclick="copyPublishItemText('${escJs(it.id)}')">📋 複製</button>`
        : `
          <button type="button" class="pub-btn sm accent" ${isBusy ? "disabled" : ""} onclick="publishQueueItemNow('${escJs(it.id)}')">${isBusy ? "⏳ 發文中..." : (sentCnt ? `▶️ 從第 ${sentCnt + 1} 則接著發` : "🚀 立即直發")}</button>
          <button type="button" class="pub-btn sm" onclick="editPublishItem('${escJs(it.id)}')">✏️ 編輯</button>
          <button type="button" class="pub-btn sm" onclick="copyPublishItemText('${escJs(it.id)}')">📋 複製</button>
          <button type="button" class="pub-btn sm danger" onclick="deletePublishItem('${escJs(it.id)}')">🗑️</button>
        `;

      return `
        <article class="pub-item ${isPub ? "published" : ""} ${isFail ? "failed" : ""}">
          <div class="pub-item-head">
            <div class="pub-badges">
              <span class="pub-badge ${platCls}">${platTxt}</span>
              <span class="pub-badge ${stCls}">${stTxt}</span>
              ${it.brand_name ? `<span class="pub-badge">🏷️ ${esc(it.brand_name)}</span>` : ""}
              ${it.post_mode === "thread" && Array.isArray(it.thread_posts) && it.thread_posts.length >= 2
                ? `<span class="pub-badge threads">🧵 串文 ${it.thread_posts.length} 則</span>`
                : (it.post_mode === "carousel" && Array.isArray(it.image_urls) && it.image_urls.length >= 2
                  ? `<span class="pub-badge ig">🎠 輪播 ${it.image_urls.length} 張</span>`
                  : (it.image_url ? `<span class="pub-badge">🖼️ 含圖</span>` : ""))}
            </div>
            <span style="font-size:11px;color:#71717a;font-weight:700;">${esc(timeMeta)}</span>
          </div>
          <div style="font-size:13.5px;font-weight:800;color:#18181b;">${esc(it.title || "未命名貼文")}</div>
          <div class="pub-item-text">${esc(it.text || "")}</div>
          ${it.confirm_reason ? `<div class="pub-err-box confirm">✋ ${esc(it.confirm_reason)}</div>` : ""}
          ${sentCnt && !isSending ? `<div class="pub-err-box confirm">🧵 前 ${sentCnt} 則已經公開，還有 ${it.thread_posts.length - sentCnt} 則沒發。再按一次會從第 ${sentCnt + 1} 則接著發。</div>` : ""}
          ${it.error ? `<div class="pub-err-box">⚠️ 官方 API 回傳錯誤：${esc(it.error)}</div>` : ""}
          ${metricsBlock}
          <div class="pub-item-foot">
            <div style="font-size:11px;color:#71717a;">
              ${it.source_file ? `<button type="button" class="pub-chip" onclick="openOutputFromAnywhere('${escJs(it.source_file)}')">📄 檢視來源草稿</button>` : ""}
            </div>
            <div class="pub-item-acts">${actsHtml}</div>
          </div>
        </article>
      `;
    }).join("") || `
      <div style="text-align:center;padding:34px 16px;color:#71717a;font-size:13px;background:#fbfaf7;border:1px dashed #d4d1c7;border-radius:14px;">
        <div style="font-size:24px;margin-bottom:6px;">📣</div>
        目前這個分類還沒有貼文。<br/>
        你可以從左側直接撰寫排程，或在 <strong>SOP-04 / 輸出文件總表</strong> 點「📣 轉入發文排程」一鍵帶入！
      </div>
    `;

    return `
      <div class="pub-grid">
        <!-- LEFT: COMPOSER -->
        <div class="pub-card">
          <div class="pub-card-head">
            <h3>✍️ 撰寫與定時排程</h3>
            ${activeBrand.name ? `<span class="pub-badge">🏷️ ${esc(activeBrand.name)}</span>` : ""}
          </div>

          ${formState.id ? `
            <div class="pub-edit-banner">
              <span>✏️ 正在編輯既有排程（${esc(formState.id)}）</span>
              <button type="button" class="pub-chip" onclick="resetPublishForm()">＋ 改建新貼文</button>
            </div>
          ` : ""}

          <div class="pub-plat-seg">
            <button type="button" class="pub-plat-btn ${formState.platform === "threads" ? "active" : ""}" onclick="setPublishFormPlatform('threads')">
              <strong>🧵 Threads 官方 API</strong>
              <span>單篇或 2–10 則串文・每則 ≤ 500 字</span>
            </button>
            <button type="button" class="pub-plat-btn ${formState.platform === "instagram" ? "active" : ""}" onclick="setPublishFormPlatform('instagram')">
              <strong>📸 Instagram Graph API</strong>
              <span>單圖或 2–10 張輪播・上限 2200 字</span>
            </button>
          </div>

          ${modeSelectorHtml}

          <div class="pub-field">
            <label for="pubTitleInp">內部標題（方便在排程與成效表辨識）</label>
            <input id="pubTitleInp" class="pub-input" type="text" value="${esc(formState.title)}" placeholder="例如：每週專欄 #12 — 用一人公司系統省 3 小時" />
          </div>

          ${isThreadMode ? threadEditorHtml : `
            <div class="pub-field">
              <label for="pubTextInp">
                <span>${isCarouselMode ? "輪播貼文文案（Caption）" : "貼文正文"}</span>
                <div style="display:flex;align-items:center;gap:6px;">
                  <button type="button" class="pub-chip" onclick="setPublishSubTab('utm')" title="建立或挑選 UTM 追蹤連結插入貼文">🔗 插入 UTM 連結</button>
                  <span id="pubCharCount" class="pub-char-cnt ${curLen > limit ? "over" : ""}">${curLen} / ${limit} 字</span>
                </div>
              </label>
              <textarea id="pubTextInp" class="pub-textarea" placeholder="貼上完稿內容，或從 SOP-04／輸出文件總表一鍵帶入（系統會自動清掉 Markdown 符號）...">${esc(formState.text)}</textarea>
            </div>
          `}

          ${isCarouselMode ? carouselEditorHtml : (isThreadMode ? "" : `
            <div class="pub-field">
              <label for="pubImageInp">
                <span>公開圖片網址（HTTPS）</span>
                <span style="font-size:10.5px;color:#71717a;font-weight:600;">${formState.platform === "instagram" ? "Instagram 必填" : "Threads 選填"}</span>
              </label>
              <input id="pubImageInp" class="pub-input" type="url" value="${esc(formState.image_url)}" placeholder="https://...（貼上網址，或直接把本機／Canva 匯出的圖拖拉到下方上傳）" />
              <div id="pubComposerDropzone" class="pub-dropzone">
                <div style="font-size:11px;color:#52525b;">
                  ${uploadingImg
                    ? "⏳ 正在上傳至公開圖床並生成 HTTPS 連結..."
                    : (host.ready
                        ? `📤 拖拉本機／Canva 匯出圖到這（PNG/JPG/WEBP ≤8MB · 經 ${esc(host.active_provider)}）`
                        : "🖼️ 尚未設定圖床，設好免費 imgbb / Cloudinary 即可拖拉自動轉 HTTPS")}
                </div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                  <input id="pubComposerFileInp" type="file" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none;" />
                  ${host.ready
                    ? `<button type="button" class="pub-chip" ${uploadingImg ? "disabled" : ""} onclick="document.getElementById('pubComposerFileInp')?.click()">📤 選檔上傳</button>`
                    : `<button type="button" class="pub-chip" onclick="window.openConnectionsModal && window.openConnectionsModal()">🔑 設定圖床</button>`}
                  <button type="button" class="pub-chip" onclick="setPublishSubTab('media')">🖼️ 選素材庫 (${(mediaState.items || []).length})</button>
                  <a href="https://www.canva.com/" target="_blank" rel="noopener noreferrer" class="pub-chip">🎨 Canva</a>
                </div>
              </div>
              ${imgPreviewHtml}
            </div>
          `)}

          <div class="pub-field">
            <label for="pubSchedInp">預定自動發布時間（台灣時間 UTC+8）</label>
            <input id="pubSchedInp" class="pub-input" type="datetime-local" value="${esc(formState.scheduled_at)}" />
            <div class="pub-quick-times">
              <button type="button" class="pub-chip" onclick="setPublishQuickTime('1h')">+1 小時</button>
              <button type="button" class="pub-chip" onclick="setPublishQuickTime('20')">今晚 20:00</button>
              <button type="button" class="pub-chip" onclick="setPublishQuickTime('9')">明早 09:00</button>
              <button type="button" class="pub-chip" onclick="setPublishQuickTime('12')">明日 12:00</button>
            </div>
          </div>

          <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:14px;">
            <button type="button" class="pub-btn" onclick="submitPublishForm('draft')">💾 存為草稿</button>
            <button type="button" class="pub-btn primary" onclick="submitPublishForm('scheduled')">📅 加入定時排程</button>
            <button type="button" class="pub-btn accent" onclick="submitPublishForm('now')">🚀 立即官方直發</button>
            <button type="button" class="pub-btn" onclick="copyComposerText()">📋 複製</button>
            <button type="button" class="pub-btn" onclick="resetPublishForm()">清除</button>
          </div>

          <p style="font-size:11px;color:#71717a;line-height:1.55;margin:12px 0 0;">
            🔒 安全保護：點擊「🚀 立即官方直發」前會跳出二次確認；定時排程僅在 Cosmos OS 本機伺服器開啟時自動觸發。
          </p>
        </div>

        <!-- RIGHT: QUEUE & INSIGHTS -->
        <div class="pub-card">
          <div class="pub-card-head">
            <h3>📋 發文排程佇列與官方數據快照</h3>
            <button type="button" class="pub-btn sm" onclick="refreshPublishView()">↻ 重新整理</button>
          </div>

          <div class="pub-kpi-strip">
            <div class="pub-kpi">
              <div class="pub-kpi-num">${scheduledCnt}</div>
              <div class="pub-kpi-lbl">📅 待發排程</div>
            </div>
            <div class="pub-kpi">
              <div class="pub-kpi-num">${publishedItems.length}</div>
              <div class="pub-kpi-lbl">✅ 官方已發布</div>
            </div>
            <div class="pub-kpi">
              <div class="pub-kpi-num">${totalViews.toLocaleString()}</div>
              <div class="pub-kpi-lbl">👁️ 累計瀏覽／觸及</div>
            </div>
            <div class="pub-kpi">
              <div class="pub-kpi-num">${totalEng.toLocaleString()}</div>
              <div class="pub-kpi-lbl">❤️ 累計互動總數</div>
            </div>
          </div>

          <div class="pub-filters">
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" class="f-pill ${filterStatus === "all" ? "active" : ""}" onclick="setPublishFilter('status','all')">全部 (${items.length})</button>
              <button type="button" class="f-pill ${filterStatus === "scheduled" ? "active" : ""}" onclick="setPublishFilter('status','scheduled')">📅 排程中 (${scheduledCnt})</button>
              ${confirmCnt || filterStatus === "needs_confirm" ? `<button type="button" class="f-pill ${filterStatus === "needs_confirm" ? "active" : ""}" onclick="setPublishFilter('status','needs_confirm')">✋ 等你確認 (${confirmCnt})</button>` : ""}
              <button type="button" class="f-pill ${filterStatus === "published" ? "active" : ""}" onclick="setPublishFilter('status','published')">✅ 已發布 (${publishedItems.length})</button>
              <button type="button" class="f-pill ${filterStatus === "draft" ? "active" : ""}" onclick="setPublishFilter('status','draft')">📝 草稿</button>
              <button type="button" class="f-pill ${filterStatus === "failed" ? "active" : ""}" onclick="setPublishFilter('status','failed')">❌ 失敗</button>
            </div>
            <div style="display:flex;gap:5px;">
              <button type="button" class="f-pill ${filterPlatform === "all" ? "active" : ""}" onclick="setPublishFilter('platform','all')">全部平台</button>
              <button type="button" class="f-pill ${filterPlatform === "threads" ? "active" : ""}" onclick="setPublishFilter('platform','threads')">🧵 Threads</button>
              <button type="button" class="f-pill ${filterPlatform === "instagram" ? "active" : ""}" onclick="setPublishFilter('platform','instagram')">📸 IG</button>
            </div>
          </div>

          <div class="pub-list">${queueCardsHtml}</div>
        </div>
      </div>
    `;
  }

  function renderUtmTabHtml() {
    const presets = utmState.presets || [];
    const q = utmSearch.trim().toLowerCase();
    const list = (utmState.items || []).filter(it => {
      if (!q) return true;
      return `${it.label} ${it.brand_name} ${it.utm_source} ${it.utm_medium} ${it.utm_campaign} ${it.utm_content} ${it.full_url}`.toLowerCase().includes(q);
    });

    const presetChips = presets.map(p =>
      `<button type="button" class="pub-chip" onclick="applyUtmPreset('${escJs(p.source)}','${escJs(p.medium)}','${escJs(p.content)}')">${esc(p.label)}</button>`
    ).join("");

    const rowsHtml = list.map(it => `
      <div class="utm-row">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:13px;color:#18181b;">${esc(it.label || it.utm_campaign)}</strong>
            ${it.brand_name ? `<span class="pub-badge">🏷️ ${esc(it.brand_name)}</span>` : ""}
            <span class="pub-badge">${esc(it.utm_source)} / ${esc(it.utm_medium)}</span>
            <span class="pub-badge">cmp: ${esc(it.utm_campaign)}</span>
            ${it.utm_content ? `<span class="pub-badge">cnt: ${esc(it.utm_content)}</span>` : ""}
          </div>
          <span style="font-size:11px;color:#71717a;">${esc(String(it.created_at || "").slice(0, 16))}</span>
        </div>
        <div class="utm-preview-box">${esc(it.full_url)}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11px;color:#71717a;">${esc(it.note || "")}</span>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button type="button" class="pub-btn sm" onclick="copyTextDirect('${escJs(it.full_url)}','UTM 連結')">📋 複製連結</button>
            <button type="button" class="pub-btn sm primary" onclick="insertUtmIntoComposer('${escJs(it.full_url)}')">✍️ 插入目前貼文</button>
            <button type="button" class="pub-btn sm danger" onclick="deleteUtmItem('${escJs(it.id)}')">🗑️</button>
          </div>
        </div>
      </div>
    `).join("") || `
      <div style="text-align:center;padding:32px 16px;color:#71717a;font-size:13px;background:#fbfaf7;border:1px dashed #d4d1c7;border-radius:14px;">
        <div style="font-size:22px;margin-bottom:6px;">🔗</div>
        尚無 UTM 追蹤連結紀錄。從左側挑一個渠道預設，3 秒產生統一命名規範的 GA4 追蹤網址！
      </div>
    `;

    return `
      <div class="pub-grid">
        <div class="pub-card">
          <div class="pub-card-head">
            <h3>🔗 UTM 追蹤連結產生器</h3>
            ${activeBrand.name ? `<span class="pub-badge">🏷️ ${esc(activeBrand.name)}</span>` : ""}
          </div>
          <p style="font-size:11.5px;color:#52525b;margin:0 0 10px;line-height:1.5;">
            自動統一小寫與底線規範，避免 GA4 報表裡同一個來源被拆成 <code>IG</code> / <code>instagram</code> / <code>ig_post</code>。
          </p>

          <div class="pub-field">
            <label>一鍵套用行銷渠道預設</label>
            <div class="pub-quick-times">${presetChips}</div>
          </div>

          <div class="pub-field">
            <label for="utmBaseInp">目標落地頁網址（必填）</label>
            <input id="utmBaseInp" class="pub-input" type="url" value="${esc(utmForm.base_url)}" placeholder="https://your-site.com/course-or-article" />
          </div>

          <div class="pub-row-2">
            <div class="pub-field">
              <label for="utmSrcInp">utm_source（來源・必填）</label>
              <input id="utmSrcInp" class="pub-input" type="text" value="${esc(utmForm.utm_source)}" placeholder="threads / instagram / newsletter" />
            </div>
            <div class="pub-field">
              <label for="utmMedInp">utm_medium（媒介・必填）</label>
              <input id="utmMedInp" class="pub-input" type="text" value="${esc(utmForm.utm_medium)}" placeholder="social / story / email / paid_social" />
            </div>
          </div>

          <div class="pub-row-2">
            <div class="pub-field">
              <label for="utmCmpInp">utm_campaign（活動代號・必填）</label>
              <input id="utmCmpInp" class="pub-input" type="text" value="${esc(utmForm.utm_campaign)}" placeholder="例如：2026_q4_ai_diary" />
            </div>
            <div class="pub-field">
              <label for="utmCntInp">utm_content（素材／版位・選填）</label>
              <input id="utmCntInp" class="pub-input" type="text" value="${esc(utmForm.utm_content)}" placeholder="hook_a / cta_btn / carousel" />
            </div>
          </div>

          <div class="pub-row-2">
            <div class="pub-field">
              <label for="utmLabelInp">內部名稱（方便搜尋）</label>
              <input id="utmLabelInp" class="pub-input" type="text" value="${esc(utmForm.label)}" placeholder="例如：週二 Threads 導流報名頁" />
            </div>
            <div class="pub-field">
              <label for="utmTrmInp">utm_term（關鍵字・選填）</label>
              <input id="utmTrmInp" class="pub-input" type="text" value="${esc(utmForm.utm_term)}" placeholder="選填" />
            </div>
          </div>

          <div class="pub-field">
            <label>即時預覽（自動標準化）</label>
            <div id="utmLivePreview" class="utm-preview-box">${esc(computeUtmPreview())}</div>
          </div>

          <div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:12px;">
            <button type="button" class="pub-btn primary" onclick="submitUtmCreate(false)">✨ 產生並存進連結庫</button>
            <button type="button" class="pub-btn accent" onclick="submitUtmCreate(true)">✍️ 產生並直接插入貼文</button>
            <button type="button" class="pub-btn" onclick="resetUtmForm()">清除</button>
          </div>
        </div>

        <div class="pub-card">
          <div class="pub-card-head">
            <h3>📚 UTM 歷史連結庫（${(utmState.items || []).length}）</h3>
            <a href="/api/utm/export.csv" class="pub-btn sm" style="text-decoration:none;">⬇️ 匯出 CSV（Excel / 客戶交接）</a>
          </div>
          <div style="margin-bottom:11px;">
            <input id="utmSearchInp" class="pub-input" type="text" value="${esc(utmSearch)}" placeholder="🔍 搜尋活動代號、來源、品牌或網址..." />
          </div>
          <div class="pub-list">${rowsHtml}</div>
        </div>
      </div>
    `;
  }

  function renderMediaTabHtml() {
    const host = mediaState.host || pubState.image_host || { ready: false, status_label: "🟡 尚未設定公開圖床" };
    const assets = mediaState.items || [];

    const galleryHtml = assets.map(a => `
      <div class="media-card">
        <div class="media-thumb-wrap">
          <img class="media-thumb" src="${esc(a.url)}" alt="${esc(a.filename)}" loading="lazy" />
        </div>
        <div class="media-meta">
          <div style="font-size:12px;font-weight:800;color:#18181b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(a.filename)}">${esc(a.filename)}</div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            <span class="pub-badge">${esc(a.provider)}</span>
            <span class="pub-badge">${fmtSize(a.size_bytes)}</span>
            ${a.brand_name ? `<span class="pub-badge">${esc(a.brand_name)}</span>` : ""}
          </div>
          ${a.note ? `<div style="font-size:11px;color:#52525b;">${esc(a.note)}</div>` : ""}
          <div style="font-size:10.5px;color:#71717a;">${esc(String(a.created_at || "").slice(0, 16))}</div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:auto;padding-top:4px;">
            <button type="button" class="pub-btn sm primary" onclick="applyMediaToComposer('${escJs(a.url)}')">✍️ 套用到貼文</button>
            <button type="button" class="pub-btn sm" onclick="copyTextDirect('${escJs(a.url)}','HTTPS 圖片網址')">📋 複製</button>
            <button type="button" class="pub-btn sm danger" onclick="deleteMediaItem('${escJs(a.id)}')">🗑️</button>
          </div>
        </div>
      </div>
    `).join("") || `
      <div style="text-align:center;padding:34px 16px;color:#71717a;font-size:13px;background:#fbfaf7;border:1px dashed #d4d1c7;border-radius:14px;">
        <div style="font-size:24px;margin-bottom:6px;">🖼️</div>
        尚無已上傳的公開圖床素材。<br/>
        把 Canva 匯出或電腦裡的圖卡拖拉到上方，就能自動產出 Meta / Instagram 官方 API 可直發的 HTTPS 連結！
      </div>
    `;

    return `
      <div class="pub-card" style="display:flex;flex-direction:column;gap:14px;">
        <div class="pub-card-head" style="margin-bottom:0;">
          <div>
            <h3>🖼️ 公開 HTTPS 圖床與 Canva 視覺素材庫</h3>
            <p style="font-size:12px;color:#71717a;margin:4px 0 0;">
              解決 Meta / Instagram 官方 API「不吃本機路徑、只吃公開 HTTPS 網址」的痛點：在 Canva 做完圖 → 匯出 PNG → 拖拉進下方 → 1 秒生成永久 HTTPS 網址並帶入貼文！
            </p>
          </div>
          <div style="display:flex;gap:7px;flex-wrap:wrap;">
            <span class="pub-api-pill ${host.ready ? "ready" : "warn"}">${esc(host.status_label)}</span>
            <button type="button" class="pub-btn sm" onclick="window.openConnectionsModal && window.openConnectionsModal()">🔑 設定圖床（imgbb / Cloudinary）</button>
            <a href="https://www.canva.com/" target="_blank" rel="noopener noreferrer" class="pub-btn sm primary" style="text-decoration:none;">🎨 前往 Canva 設計</a>
          </div>
        </div>

        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <input id="mediaNoteInp" class="pub-input" style="max-width:340px;" type="text" value="${esc(mediaNote)}" placeholder="（選填）幫這張圖加備註，例如：每週專欄 #12 封面" />
          <input id="pubMediaFileInp" type="file" accept="image/png,image/jpeg,image/webp,image/gif" style="display:none;" />
        </div>

        <div id="pubMediaBigDropzone" class="pub-dropzone-big" onclick="document.getElementById('pubMediaFileInp')?.click()">
          <div style="font-size:26px;margin-bottom:6px;">${uploadingImg ? "⏳" : "📤"}</div>
          <div style="font-size:14px;font-weight:800;color:#18181b;">
            ${uploadingImg ? "正在驗證圖檔並上傳至公開圖床..." : "點擊選擇圖片，或直接把 PNG / JPG / WEBP 拖拉到這裡"}
          </div>
          <div style="font-size:11.5px;color:#71717a;margin-top:4px;">
            單檔上限 8 MB（自動驗證真實圖檔標頭，拒絕 SVG 與非圖片檔）· 上傳後自動存進下方素材庫可重複使用
          </div>
        </div>

        <div>
          <div style="font-size:13px;font-weight:800;color:#18181b;margin-bottom:10px;">📦 已上傳 HTTPS 素材（共 ${assets.length} 張）</div>
          ${assets.length ? `<div class="media-grid">${galleryHtml}</div>` : galleryHtml}
        </div>
      </div>
    `;
  }

  function renderPublishView() {
    const sec = ensureSection();
    if (!sec) return;
    renderNavConfirmCount();

    const plats = pubState.platforms || {};
    const th = plats.threads || { ready: false, status_label: "🟡 需設定 THREADS_ACCESS_TOKEN" };
    const ig = plats.instagram || { ready: false, status_label: "🟡 需設定 IG Account ID 與 Meta Token" };
    const host = mediaState.host || pubState.image_host || { ready: false, status_label: "🟡 尚未設定公開圖床" };

    const toastHtml = toastMsg
      ? `<div class="pub-toast ${toastMsg.isErr ? "err" : "ok"}">
           <span>${esc(toastMsg.text)}</span>
           <div style="display:flex;gap:6px;align-items:center;">
             ${toastMsg.exportPath ? `<button type="button" class="pub-btn sm" onclick="openOutputFromAnywhere('${escJs(toastMsg.exportPath)}')">📄 閱覽報表</button>` : ""}
             ${toastMsg.exportPath ? `<button type="button" class="pub-btn sm primary" onclick="setOfficeViewMode('sops')">📊 前往 SOP-06</button>` : ""}
             <button type="button" class="pub-btn sm" onclick="clearPublishToast()">✕</button>
           </div>
         </div>`
      : "";

    let mainBodyHtml = "";
    if (activeSubTab === "utm") mainBodyHtml = renderUtmTabHtml();
    else if (activeSubTab === "media") mainBodyHtml = renderMediaTabHtml();
    else mainBodyHtml = renderQueueTabHtml();

    sec.innerHTML = `
      ${renderPublishSubnav()}
      <div class="pub-page">
        <div class="pub-status-bar">
          <div>
            <div style="font-size:17px;font-weight:800;color:#18181b;margin-bottom:6px;">📣 官方直發排程・UTM 追蹤・圖床素材中心</div>
            <div class="pub-api-pills">
              <span class="pub-api-pill ${th.ready ? "ready" : "warn"}">${esc(th.status_label)}</span>
              <span class="pub-api-pill ${ig.ready ? "ready" : "warn"}">${esc(ig.status_label)}</span>
              <span class="pub-api-pill ${host.ready ? "ready" : "warn"}">${esc(host.status_label)}</span>
            </div>
          </div>
          <div class="pub-top-acts">
            <button type="button" class="pub-btn" onclick="window.openConnectionsModal && window.openConnectionsModal()">🔑 設定 Token / 圖床</button>
            <button type="button" class="pub-btn" id="pubTrackAllBtn" onclick="trackAllPublishedItems()">🔄 全部更新官方成效</button>
            <button type="button" class="pub-btn primary" id="pubExportBtn" onclick="exportPublishMetricsReport()">📊 匯出給 SOP-06 復盤</button>
          </div>
        </div>

        <div class="pub-subtabs">
          <button type="button" class="pub-subtab-btn ${activeSubTab === "queue" ? "active" : ""}" onclick="setPublishSubTab('queue')">📣 發文與排程 (${(pubState.items || []).length})</button>
          <button type="button" class="pub-subtab-btn ${activeSubTab === "utm" ? "active" : ""}" onclick="setPublishSubTab('utm')">🔗 UTM 追蹤連結庫 (${(utmState.items || []).length})</button>
          <button type="button" class="pub-subtab-btn ${activeSubTab === "media" ? "active" : ""}" onclick="setPublishSubTab('media')">🖼️ 圖床與 Canva 素材 (${(mediaState.items || []).length})</button>
        </div>

        ${toastHtml}
        ${mainBodyHtml}
      </div>
    `;

    bindDynamicListeners();
  }

  function bindDropzone(zoneId, fileInpId, autoApplyToComposer) {
    const zone = document.getElementById(zoneId);
    const finp = document.getElementById(fileInpId);
    if (finp) {
      finp.addEventListener("change", () => {
        if (finp.files && finp.files.length) {
          handleImageFileUpload(finp.files, autoApplyToComposer);
        }
      });
    }
    if (zone) {
      zone.addEventListener("dragover", (e) => {
        e.preventDefault();
        zone.classList.add("dragover");
      });
      zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
      zone.addEventListener("drop", (e) => {
        e.preventDefault();
        zone.classList.remove("dragover");
        const fs = e.dataTransfer && e.dataTransfer.files;
        if (fs && fs.length) handleImageFileUpload(fs, autoApplyToComposer);
      });
    }
  }

  function bindDynamicListeners() {
    if (activeSubTab === "queue") {
      const tx = document.getElementById("pubTextInp");
      if (tx) tx.addEventListener("input", updateCharCounterDom);
      const ti = document.getElementById("pubTitleInp");
      if (ti) ti.addEventListener("input", () => { formState.title = ti.value; });
      const im = document.getElementById("pubImageInp");
      if (im) im.addEventListener("change", () => { formState.image_url = im.value; renderPublishView(); });
      const sc = document.getElementById("pubSchedInp");
      if (sc) sc.addEventListener("change", () => { formState.scheduled_at = sc.value; });
      document.querySelectorAll("[data-thread-text-idx]").forEach(el => {
        const idx = Number(el.dataset.threadTextIdx);
        el.addEventListener("input", () => updateThreadCharCounterDom(idx, el));
      });
      document.querySelectorAll("[data-thread-img-idx]").forEach(el => {
        const idx = Number(el.dataset.threadImgIdx);
        el.addEventListener("input", () => {
          if (formState.thread_posts[idx]) formState.thread_posts[idx].image_url = el.value;
        });
      });
      const cUrlInp = document.getElementById("pubCarouselUrlInp");
      if (cUrlInp) {
        cUrlInp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") { e.preventDefault(); window.addCarouselImageUrl(); }
        });
      }
      bindDropzone("pubComposerDropzone", "pubComposerFileInp", true);
    } else if (activeSubTab === "utm") {
      ["utmBaseInp", "utmSrcInp", "utmMedInp", "utmCmpInp", "utmCntInp", "utmTrmInp", "utmLabelInp"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener("input", updateUtmPreviewDom);
      });
      const sInp = document.getElementById("utmSearchInp");
      if (sInp) {
        sInp.addEventListener("input", () => {
          const pos = sInp.selectionStart;
          utmSearch = sInp.value;
          renderPublishView();
          const re = document.getElementById("utmSearchInp");
          if (re) { re.focus(); if (typeof pos === "number") re.setSelectionRange(pos, pos); }
        });
      }
    } else if (activeSubTab === "media") {
      const mn = document.getElementById("mediaNoteInp");
      if (mn) mn.addEventListener("input", () => { mediaNote = mn.value; });
      bindDropzone("pubMediaBigDropzone", "pubMediaFileInp", false);
    }
  }

  async function handleImageFileUpload(fileOrList, autoApplyToComposer) {
    const files = (fileOrList && typeof fileOrList.length === "number")
      ? Array.from(fileOrList)
      : (fileOrList ? [fileOrList] : []);
    if (!files.length) return;

    const isCarouselTarget = autoApplyToComposer && formState.platform === "instagram" && formState.post_mode === "carousel";
    const batch = isCarouselTarget ? files.slice(0, 10) : [files[0]];

    for (const f of batch) {
      if (f.size > 8 * 1024 * 1024) {
        setToast(`圖片《${f.name}》超過 8 MB 上限（Meta IG 官方 API 限制），請先壓縮再上傳。`, true);
        return;
      }
    }

    syncFormInputsToState();
    uploadingImg = true;
    renderPublishView();
    const uploadedUrls = [];
    let lastProvider = "";
    let lastFilename = "";
    try {
      for (const file of batch) {
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("讀取檔案失敗"));
          reader.readAsDataURL(file);
        });
        const r = await fetch("/api/media/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            filename: file.name || "cosmos_card.png",
            data_base64: dataUrl,
            brand_name: activeBrand.name || "",
            note: mediaNote || ""
          })
        });
        const d = await r.json();
        if (!r.ok || !d.ok) {
          setToast(`❌ 圖片《${file.name}》上傳失敗：${d.error || "請確認已於連線中心設定免費 imgbb 或 Cloudinary"}`, true);
          return;
        }
        mediaState.items = d.items || mediaState.items;
        if (d.host) mediaState.host = d.host;
        if (d.item && d.item.url) {
          uploadedUrls.push(d.item.url);
          lastProvider = d.item.provider || lastProvider;
          lastFilename = d.item.filename || file.name;
        }
      }
      mediaNote = "";
      if (isCarouselTarget && uploadedUrls.length) {
        if (!Array.isArray(formState.image_urls)) formState.image_urls = [];
        for (const u of uploadedUrls) {
          if (formState.image_urls.length < 10 && !formState.image_urls.includes(u)) {
            formState.image_urls.push(u);
          }
        }
        setToast(`🎠 已批次上傳 ${uploadedUrls.length} 張圖卡至 ${lastProvider} 並加入 IG 輪播（共 ${formState.image_urls.length} 張）！`);
      } else if (autoApplyToComposer && uploadedUrls[0]) {
        formState.image_url = uploadedUrls[0];
        setToast(`✅ 圖片已透過 ${lastProvider} 上傳並自動帶入公開 HTTPS 網址！`);
      } else if (uploadedUrls.length) {
        setToast(`✅ 已上傳《${lastFilename}》至 ${lastProvider}，點「✍️ 套用到貼文」即可直接用於 IG / Threads！`);
      }
    } catch (e) {
      setToast(`❌ 上傳失敗：${e.message || "連線異常"}`, true);
    } finally {
      uploadingImg = false;
      renderPublishView();
    }
  }

  window.setPublishSubTab = function (tab) {
    if (activeSubTab === "queue") syncFormInputsToState();
    if (activeSubTab === "utm") syncUtmInputsToState();
    activeSubTab = (tab === "utm" || tab === "media") ? tab : "queue";
    if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", activeSubTab);
    renderPublishView();
  };

  window.openPublishSubTab = function (tab) {
    activeSubTab = (tab === "utm" || tab === "media") ? tab : "queue";
    if (typeof window.switchView === "function") window.switchView("publish");
    if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", activeSubTab);
    renderPublishView();
  };

  window.clearPublishToast = function () {
    toastMsg = null;
    renderPublishView();
  };

  window.clearComposerImage = function () {
    syncFormInputsToState();
    formState.image_url = "";
    renderPublishView();
  };

  window.applyMediaToComposer = function (url) {
    if (formState.platform === "instagram" && formState.post_mode === "carousel") {
      if (!Array.isArray(formState.image_urls)) formState.image_urls = [];
      if (formState.image_urls.length >= 10) {
        setToast("IG 輪播最多支援 10 張圖，請先移除一張再加入。", true);
        return;
      }
      if (!formState.image_urls.includes(url)) formState.image_urls.push(url);
      activeSubTab = "queue";
      if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", "queue");
      setToast(`🎠 已將圖片加入 IG 輪播（第 ${formState.image_urls.length} 張）！`);
      return;
    }
    formState.image_url = url;
    activeSubTab = "queue";
    if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", "queue");
    setToast("🖼️ 已將公開 HTTPS 圖片帶入目前發文撰寫器！");
  };

  window.deleteMediaItem = async function (id) {
    if (!window.confirm("確定要從素材庫移除這張圖片紀錄嗎？（外部圖床的原始圖片不會被刪除）")) return;
    try {
      const r = await fetch("/api/media/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      const d = await r.json();
      if (d.items) mediaState.items = d.items;
      setToast("🗑️ 已從素材庫移除紀錄。");
    } catch (e) {
      setToast("刪除失敗。", true);
    }
  };

  window.applyUtmPreset = function (src, med, cnt) {
    syncUtmInputsToState();
    utmForm.utm_source = src;
    utmForm.utm_medium = med;
    utmForm.utm_content = cnt;
    renderPublishView();
  };

  window.resetUtmForm = function () {
    utmForm = { base_url: "", label: "", utm_source: "threads", utm_medium: "social", utm_campaign: "", utm_content: "post", utm_term: "", note: "" };
    renderPublishView();
  };

  window.submitUtmCreate = async function (insertToComposer) {
    syncUtmInputsToState();
    try {
      const r = await fetch("/api/utm/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...utmForm,
          brand_id: activeBrand.id || "",
          brand_name: activeBrand.name || ""
        })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setToast(`❌ 無法建立 UTM：${d.error || "請檢查必填欄位"}`, true);
        return;
      }
      utmState.items = d.items || utmState.items;
      const fullUrl = d.item && d.item.full_url ? d.item.full_url : "";
      if (fullUrl) {
        try { await navigator.clipboard.writeText(fullUrl); } catch (e) {}
      }
      if (insertToComposer && fullUrl) {
        window.insertUtmIntoComposer(fullUrl);
      } else {
        setToast("🔗 UTM 追蹤連結已建立、存入連結庫並複製到剪貼簿！");
      }
    } catch (e) {
      setToast("建立 UTM 連線失敗。", true);
    }
  };

  window.insertUtmIntoComposer = function (url) {
    if (!url) return;
    if (formState.platform === "threads" && formState.post_mode === "thread") {
      if (!Array.isArray(formState.thread_posts) || !formState.thread_posts.length) {
        formState.thread_posts = [{ text: "", image_url: "" }, { text: "", image_url: "" }];
      }
      const last = formState.thread_posts[formState.thread_posts.length - 1];
      const cur = (last.text || "").trimEnd();
      last.text = cur ? `${cur}\n\n${url}` : url;
      activeSubTab = "queue";
      if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", "queue");
      setToast("✍️ 已將 UTM 連結附加到最後一則串文尾端（不傷第一則 Hook 觸及）！");
      return;
    }
    const cur = (formState.text || "").trimEnd();
    formState.text = cur ? `${cur}\n\n${url}` : url;
    activeSubTab = "queue";
    if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", "queue");
    setToast("✍️ 已將 UTM 追蹤連結附加到發文正文尾端！");
    setTimeout(() => {
      const ta = document.getElementById("pubTextInp");
      if (ta) ta.focus();
    }, 50);
  };

  window.deleteUtmItem = async function (id) {
    if (!window.confirm("確定要刪除這筆 UTM 連結紀錄嗎？")) return;
    try {
      const r = await fetch("/api/utm/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      const d = await r.json();
      if (d.items) utmState.items = d.items;
      setToast("🗑️ 已刪除該筆 UTM 連結。");
    } catch (e) {
      setToast("刪除失敗。", true);
    }
  };

  window.copyTextDirect = async function (text, label) {
    try {
      await navigator.clipboard.writeText(text);
      setToast(`📋 已複製${label || "內容"}到剪貼簿！`);
    } catch (e) {
      setToast("瀏覽器未授權剪貼簿存取。", true);
    }
  };

  window.setPublishFormPlatform = function (plat) {
    syncFormInputsToState();
    formState.platform = plat === "instagram" ? "instagram" : "threads";
    if (formState.platform === "threads" && formState.post_mode === "carousel") formState.post_mode = "single";
    if (formState.platform === "instagram" && formState.post_mode === "thread") formState.post_mode = "single";
    renderPublishView();
  };

  window.setPublishPostMode = function (mode) {
    syncFormInputsToState();
    const targetMode = (formState.platform === "threads" && mode === "thread")
      ? "thread"
      : ((formState.platform === "instagram" && mode === "carousel") ? "carousel" : "single");

    if (targetMode === "thread") {
      if (!Array.isArray(formState.thread_posts) || formState.thread_posts.length < 2) {
        formState.thread_posts = [{ text: "", image_url: "" }, { text: "", image_url: "" }];
      }
      const allEmpty = formState.thread_posts.every(p => !(p.text || "").trim());
      if (allEmpty && (formState.text || "").trim()) {
        const chunks = splitTextIntoThreadChunks(formState.text);
        if (chunks.length >= 2) {
          formState.thread_posts = chunks.map(c => ({ text: c, image_url: "" }));
        } else {
          formState.thread_posts[0].text = formState.text.trim();
        }
      }
    } else if (targetMode === "carousel") {
      if (!Array.isArray(formState.image_urls)) formState.image_urls = [];
      const curImg = (formState.image_url || "").trim();
      if (!formState.image_urls.length && curImg.startsWith("https://")) {
        formState.image_urls.push(curImg);
      }
    } else if (formState.post_mode === "thread" && !(formState.text || "").trim()) {
      const joined = (formState.thread_posts || []).map(p => (p.text || "").trim()).filter(Boolean).join("\n\n");
      if (joined) formState.text = joined;
    }

    formState.post_mode = targetMode;
    renderPublishView();
  };

  window.addThreadPost = function () {
    syncFormInputsToState();
    if (!Array.isArray(formState.thread_posts)) formState.thread_posts = [];
    if (formState.thread_posts.length >= 10) return;
    formState.thread_posts.push({ text: "", image_url: "" });
    renderPublishView();
  };

  window.removeThreadPost = function (idx) {
    syncFormInputsToState();
    if (!Array.isArray(formState.thread_posts) || formState.thread_posts.length <= 2) return;
    formState.thread_posts.splice(idx, 1);
    renderPublishView();
  };

  window.moveThreadPost = function (idx, delta) {
    syncFormInputsToState();
    const arr = formState.thread_posts;
    const to = idx + delta;
    if (!Array.isArray(arr) || to < 0 || to >= arr.length) return;
    const tmp = arr[idx];
    arr[idx] = arr[to];
    arr[to] = tmp;
    renderPublishView();
  };

  window.autoSplitTextToThread = function () {
    syncFormInputsToState();
    const source = (formState.post_mode === "thread")
      ? (formState.thread_posts || []).map(p => (p.text || "").trim()).filter(Boolean).join("\n\n")
      : (formState.text || "").trim();
    if (!source) {
      setToast("請先在正文或第 1 則貼上文章內容，再用自動拆串文。", true);
      return;
    }
    const chunks = splitTextIntoThreadChunks(source);
    if (chunks.length < 2) {
      setToast("目前內容不到兩段，建議用空行或 --- 分隔後再點自動拆串文。", true);
      return;
    }
    formState.platform = "threads";
    formState.post_mode = "thread";
    formState.thread_posts = chunks.map(c => ({ text: c, image_url: "" }));
    setToast(`🪄 已自動拆成 ${chunks.length} 則 Threads 串文（每則皆 ≤ 480 字）！`);
  };

  window.addCarouselImageUrl = function () {
    syncFormInputsToState();
    const inp = document.getElementById("pubCarouselUrlInp");
    const u = (inp ? inp.value : "").trim();
    if (!u.startsWith("https://")) {
      setToast("請輸入公開 https:// 開頭的圖片網址（或直接把本機圖拖拉進下方圖床框）。", true);
      return;
    }
    if (!Array.isArray(formState.image_urls)) formState.image_urls = [];
    if (formState.image_urls.length >= 10) {
      setToast("Instagram 輪播最多支援 10 張圖。", true);
      return;
    }
    if (!formState.image_urls.includes(u)) formState.image_urls.push(u);
    renderPublishView();
  };

  window.moveCarouselImage = function (idx, delta) {
    syncFormInputsToState();
    const arr = formState.image_urls;
    const to = idx + delta;
    if (!Array.isArray(arr) || to < 0 || to >= arr.length) return;
    const tmp = arr[idx];
    arr[idx] = arr[to];
    arr[to] = tmp;
    renderPublishView();
  };

  window.removeCarouselImage = function (idx) {
    syncFormInputsToState();
    if (!Array.isArray(formState.image_urls)) return;
    formState.image_urls.splice(idx, 1);
    renderPublishView();
  };

  window.setPublishQuickTime = function (preset) {
    syncFormInputsToState();
    if (preset === "1h") formState.scheduled_at = formatLocalDatetimeOffset(1, null);
    else if (preset === "20") formState.scheduled_at = formatLocalDatetimeOffset(null, 20);
    else if (preset === "9") formState.scheduled_at = formatLocalDatetimeOffset(null, 9);
    else if (preset === "12") formState.scheduled_at = formatLocalDatetimeOffset(null, 12);
    renderPublishView();
  };

  window.setPublishFilter = function (kind, val) {
    syncFormInputsToState();
    if (kind === "status") filterStatus = val;
    if (kind === "platform") filterPlatform = val;
    renderPublishView();
  };

  window.resetPublishForm = function () {
    formState = {
      id: "",
      platform: formState.platform || "threads",
      post_mode: "single",
      title: "",
      text: "",
      image_url: "",
      thread_posts: [{ text: "", image_url: "" }, { text: "", image_url: "" }],
      image_urls: [],
      scheduled_at: "",
      source_file: ""
    };
    renderPublishView();
  };

  window.copyComposerText = async function () {
    syncFormInputsToState();
    let out = formState.text || "";
    if (formState.platform === "threads" && formState.post_mode === "thread") {
      out = (formState.thread_posts || []).map(p => (p.text || "").trim()).filter(Boolean).join("\n\n---\n\n");
    }
    if (!out.trim()) {
      setToast("目前貼文正文是空的，沒有可複製的文字。", true);
      return;
    }
    await window.copyTextDirect(out, formState.post_mode === "thread" ? "完整串文" : "純文字貼文");
  };

  window.copyPublishItemText = async function (id) {
    const it = (pubState.items || []).find(x => x.id === id);
    if (!it) return;
    const txt = (it.post_mode === "thread" && Array.isArray(it.thread_posts) && it.thread_posts.length)
      ? it.thread_posts.map(p => (p.text || "").trim()).filter(Boolean).join("\n\n---\n\n")
      : (it.text || "");
    await window.copyTextDirect(txt, `《${it.title}》正文`);
  };

  window.editPublishItem = function (id) {
    const it = (pubState.items || []).find(x => x.id === id);
    if (!it) return;
    const savedPosts = Array.isArray(it.thread_posts) && it.thread_posts.length >= 2
      ? it.thread_posts.map(p => ({ text: p.text || "", image_url: p.image_url || "" }))
      : [{ text: it.text || "", image_url: it.image_url || "" }, { text: "", image_url: "" }];
    formState = {
      id: it.id,
      platform: it.platform || "threads",
      post_mode: it.post_mode || "single",
      title: it.title || "",
      text: it.text || "",
      image_url: it.image_url || "",
      thread_posts: savedPosts,
      image_urls: Array.isArray(it.image_urls) ? [...it.image_urls] : [],
      scheduled_at: it.scheduled_at || "",
      source_file: it.source_file || ""
    };
    activeSubTab = "queue";
    if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", "queue");
    renderPublishView();
    const ta = document.getElementById("pubTextInp") || document.querySelector("[data-thread-text-idx='0']");
    if (ta) ta.focus();
  };

  window.submitPublishForm = async function (mode) {
    syncFormInputsToState();
    const isThread = formState.platform === "threads" && formState.post_mode === "thread";
    const isCarousel = formState.platform === "instagram" && formState.post_mode === "carousel";

    let text = (formState.text || "").trim();
    let imageUrl = (formState.image_url || "").trim();
    let cleanedThreadPosts = [];
    let cleanedCarouselUrls = [];

    if (isThread) {
      cleanedThreadPosts = (formState.thread_posts || [])
        .map(p => ({ text: String(p.text || "").trim(), image_url: String(p.image_url || "").trim() }))
        .filter(p => p.text);
      if (cleanedThreadPosts.length < 2) {
        setToast("Threads 多則串文至少需要 2 則非空內容（只有 1 則請切回「📝 單篇貼文」）。", true);
        return;
      }
      if (cleanedThreadPosts.length > 10) {
        setToast("Threads 多則串文單次上限 10 則。", true);
        return;
      }
      for (let i = 0; i < cleanedThreadPosts.length; i++) {
        if (cleanedThreadPosts[i].text.length > 500) {
          setToast(`第 ${i + 1} 則串文有 ${cleanedThreadPosts[i].text.length} 字，超過 Threads 單則 500 字上限。`, true);
          return;
        }
        if (cleanedThreadPosts[i].image_url && !cleanedThreadPosts[i].image_url.startsWith("https://")) {
          setToast(`第 ${i + 1} 則串文的圖片網址必須是公開 https:// 連結。`, true);
          return;
        }
      }
      text = cleanedThreadPosts[0].text;
      imageUrl = cleanedThreadPosts[0].image_url || "";
    } else {
      if (!text) {
        setToast("請先輸入貼文正文。", true);
        return;
      }
      const limit = formState.platform === "threads" ? 500 : 2200;
      if (text.length > limit) {
        setToast(`目前字數 ${text.length} 字超過 ${formState.platform === "threads" ? "Threads (500)" : "Instagram (2200)"} 上限，請先精簡。`, true);
        return;
      }
      if (isCarousel) {
        cleanedCarouselUrls = (formState.image_urls || []).map(u => String(u || "").trim()).filter(Boolean);
        if (cleanedCarouselUrls.length < 2 || cleanedCarouselUrls.length > 10) {
          setToast("Instagram 多圖輪播需要 2–10 張公開 https:// 圖片（可直接批次拖拉圖卡到上方圖床框）。", true);
          return;
        }
        if (cleanedCarouselUrls.some(u => !u.startsWith("https://"))) {
          setToast("Instagram 輪播圖片網址全部必須是公開 https:// 連結。", true);
          return;
        }
        imageUrl = cleanedCarouselUrls[0];
      }
    }

    if (mode === "scheduled" && !formState.scheduled_at) {
      setToast("加入定時排程前，請先選擇「預定自動發布時間」（或點下方快速時間按鈕）。", true);
      return;
    }
    if (mode === "now") {
      if (formState.platform === "instagram" && !isCarousel && !imageUrl) {
        setToast("Instagram 官方直發必須填寫公開 https:// 圖片網址（可直接拖拉本機圖到上方圖床框自動上傳）。", true);
        return;
      }
      const modeDesc = isThread
        ? `Threads 多則串文（共 ${cleanedThreadPosts.length} 則）`
        : (isCarousel ? `Instagram 多圖輪播（共 ${cleanedCarouselUrls.length} 張圖）` : (formState.platform === "instagram" ? "Instagram" : "Threads"));
      const preview = text.length > 90 ? text.slice(0, 90) + "…" : text;
      const okConfirm = window.confirm(`確定要立即透過官方 API 公開發布這組【${modeDesc}】嗎？\n\n第 1 則／文案預覽：\n${preview}`);
      if (!okConfirm) return;
    }

    const payload = {
      id: formState.id || undefined,
      platform: formState.platform,
      post_mode: isThread ? "thread" : (isCarousel ? "carousel" : "single"),
      brand_id: activeBrand.id || "",
      brand_name: activeBrand.name || "",
      title: (formState.title || text.slice(0, 36)).trim(),
      text,
      image_url: imageUrl,
      thread_posts: isThread ? cleanedThreadPosts : [],
      image_urls: isCarousel ? cleanedCarouselUrls : [],
      scheduled_at: mode === "scheduled" ? formState.scheduled_at : (formState.scheduled_at || ""),
      source_file: formState.source_file || "",
      status: mode === "scheduled" ? "scheduled" : "draft"
    };

    try {
      const saveRes = await fetch("/api/publish/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const saveData = await saveRes.json();
      if (!saveRes.ok || !saveData.ok) {
        setToast(`儲存失敗：${saveData.error || "未知錯誤"}`, true);
        return;
      }
      pubState.items = saveData.items || pubState.items;
      const savedItem = saveData.item;

      if (mode === "now" && savedItem && savedItem.id) {
        await window.publishQueueItemNow(savedItem.id, true);
        window.resetPublishForm();
        return;
      }
      window.resetPublishForm();
      setToast(mode === "scheduled"
        ? `📅 已加入定時排程！將於 ${payload.scheduled_at.replace("T", " ")} 自動透過官方 API 發布。`
        : "💾 已儲存至發文草稿佇列！");
    } catch (e) {
      setToast("無法連線本機伺服器，請確認 start.py 執行中。", true);
    }
  };

  window.publishQueueItemNow = async function (id, skipConfirm) {
    const it = (pubState.items || []).find(x => x.id === id);
    if (!skipConfirm && it) {
      const modeDesc = (it.post_mode === "thread" && Array.isArray(it.thread_posts) && it.thread_posts.length >= 2)
        ? `Threads 多則串文（共 ${it.thread_posts.length} 則）`
        : ((it.post_mode === "carousel" && Array.isArray(it.image_urls) && it.image_urls.length >= 2)
          ? `Instagram 多圖輪播（共 ${it.image_urls.length} 張）`
          : (it.platform === "instagram" ? "Instagram" : "Threads"));
      const sentCnt = sentPostCount(it);
      const preview = String(sentCnt ? it.thread_posts[sentCnt].text : (it.text || "")).slice(0, 90);
      const notice = (it.confirm_reason ? `⚠️ ${it.confirm_reason}\n\n` : "")
        + (sentCnt ? `前 ${sentCnt} 則已公開，這次從第 ${sentCnt + 1} 則接著發。\n\n` : "");
      if (!window.confirm(`${notice}確定要立即透過官方 API 公開發布這則 ${modeDesc} 嗎？\n\n${preview}`)) {
        return;
      }
    }
    busyIds.add(id);
    renderPublishView();
    try {
      const r = await fetch("/api/publish/now", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      const d = await r.json();
      if (d.items) pubState.items = d.items;
      if (!r.ok || !d.ok) {
        setToast(`❌ 直發未成功：${d.error || "請檢查官方 Token 與權限"}`, true);
      } else {
        const urlHint = d.item && d.item.post_url ? `（${d.item.post_url}）` : "";
        setToast(`🚀 官方直發成功！系統將在發後 24 小時與 7 天自動抓取官方 Insights 數據 ${urlHint}`);
      }
    } catch (e) {
      setToast("直發連線失敗，請檢查本機伺服器與網路。", true);
    } finally {
      busyIds.delete(id);
      renderPublishView();
    }
  };

  window.deletePublishItem = async function (id) {
    if (!window.confirm("確定要從排程佇列刪除這筆紀錄嗎？（已發到官方平台的貼文不會被刪除）")) return;
    try {
      const r = await fetch("/api/publish/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      const d = await r.json();
      if (d.items) pubState.items = d.items;
      if (formState.id === id) window.resetPublishForm();
      setToast("🗑️ 已從佇列移除該筆紀錄。");
    } catch (e) {
      setToast("刪除失敗。", true);
    }
  };

  window.trackPublishItem = async function (id) {
    busyIds.add(id);
    renderPublishView();
    try {
      const r = await fetch("/api/publish/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id })
      });
      const d = await r.json();
      if (d.items) pubState.items = d.items;
      if (!r.ok || !d.ok) {
        setToast(`成效抓取失敗：${d.error || "請確認 Token 含 insights 權限"}`, true);
      } else {
        setToast("✅ 已從官方 API 更新最新瀏覽／互動快照！");
      }
    } catch (e) {
      setToast("成效抓取連線失敗。", true);
    } finally {
      busyIds.delete(id);
      renderPublishView();
    }
  };

  window.trackAllPublishedItems = async function () {
    const btn = document.getElementById("pubTrackAllBtn");
    if (btn) { btn.disabled = true; btn.textContent = "⏳ 全部抓取中..."; }
    try {
      const r = await fetch("/api/publish/track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true })
      });
      const d = await r.json();
      if (d.items) pubState.items = d.items;
      const errNote = (d.errors && d.errors.length) ? `（${d.errors.length} 篇失敗：${d.errors[0]}）` : "";
      setToast(`✅ 已更新 ${d.updated || 0} 篇官方貼文成效快照${errNote}`, !!(d.errors && d.errors.length && !d.updated));
    } catch (e) {
      setToast("批次更新成效失敗。", true);
    } finally {
      renderPublishView();
    }
  };

  window.exportPublishMetricsReport = async function () {
    try {
      const r = await fetch("/api/publish/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setToast(`匯出失敗：${d.error || "未知錯誤"}`, true);
        return;
      }
      setToast(`📊 已將官方成效表匯出至 SOP 復盤記憶夾（${d.path}），可直接跑 SOP-06！`, false, d.path);
    } catch (e) {
      setToast("匯出成效報表失敗。", true);
    }
  };

  window.openPublishComposerFromFile = async function (filePath, platform, index) {
    const plat = platform === "instagram" ? "instagram" : "threads";
    try {
      const r = await fetch("/api/publish/from-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: filePath, platform: plat, index: index || 0 })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        activeSubTab = "queue";
        if (typeof window.switchView === "function") window.switchView("publish");
        setToast(`無法讀取來源稿件：${d.error || "未知錯誤"}`, true);
        return;
      }
      const isAutoThread = plat === "threads" && d.post_mode === "thread" && Array.isArray(d.thread_posts) && d.thread_posts.length >= 2;
      formState = {
        id: "",
        platform: plat,
        post_mode: isAutoThread ? "thread" : "single",
        title: d.title || "",
        text: d.text || "",
        image_url: "",
        thread_posts: isAutoThread
          ? d.thread_posts.map(p => ({ text: p.text || "", image_url: p.image_url || "" }))
          : [{ text: d.text || "", image_url: "" }, { text: "", image_url: "" }],
        image_urls: [],
        scheduled_at: "",
        source_file: d.source_file || filePath
      };
      activeSubTab = "queue";
      if (typeof window.switchView === "function") window.switchView("publish");
      if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", "queue");
      await fetchActiveBrand();
      await fetchAllPublishData();
      if (isAutoThread) {
        setToast(`🧵 已自動抽取《${d.title || "SOP-04"}》的 ${d.thread_posts.length} 則純淨 Threads 串文（已濾除報告雜訊），確認後即可排程或直發！`);
      } else if (d.extracted_marker) {
        setToast(`✍️ 已自動抽取《${d.title || "SOP-04"}》的純淨發布文案（已濾除報告雜訊），確認後即可排程或直發！`);
      } else {
        setToast(`✍️ 已從《${d.title || "AI 輸出檔"}》帶入完稿（已自動清除 Markdown 語法），確認後可排程或立即官方直發！`);
      }
      setTimeout(() => {
        const ta = document.getElementById("pubTextInp") || document.querySelector("[data-thread-text-idx='0']");
        if (ta) ta.focus();
      }, 60);
    } catch (e) {
      setToast("讀取稿件失敗，請確認本機伺服器執行中。", true);
    }
  };

  window.refreshPublishView = async function () {
    await Promise.all([fetchActiveBrand(), fetchAllPublishData()]);
  };

  function hookLifecycle() {
    if (Bus && !window.__publishBusBound) {
      window.__publishBusBound = true;
      Bus.on("view:change", ({ view }) => {
        const sec = document.getElementById("view-publish");
        if (sec) sec.classList.toggle("active", view === "publish");
        if (view === "publish") {
          const parsed = window.CosmosRouter ? window.CosmosRouter.parseHash() : { view: "", sub: "" };
          if (parsed.view === "publish" && (parsed.sub === "utm" || parsed.sub === "media" || parsed.sub === "queue")) {
            activeSubTab = parsed.sub;
          }
          if (window.CosmosRouter) window.CosmosRouter.syncHash("publish", activeSubTab);
          renderPublishView();
          window.refreshPublishView();
        }
      });
    }
  }

  function init() {
    injectStyles();
    ensureSection();
    hookLifecycle();
    refreshNavConfirmCount();
    // 電腦睡醒後排程器最多 30 秒會檢查一次，等它跑完再更新數字。
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) setTimeout(refreshNavConfirmCount, 35000);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
