/*
 * Crew studio (crew-ext.js): colleague names, avatars and scene images.
 * Loaded before the main script. Names come from the server (/api/crew.js) because AI prompts use them too;
 * images stay in this browser only.
 */
(function () {
  const DEFAULTS = {
    cosmo: "Cosmo 總長", polaris: "Polaris 策略", orion: "Orion 情報", lyra: "Lyra 寫手", vega: "Vega 數據",
    aura: "Aura 視覺", nova: "Nova 製片", juno: "Juno 業務", atlas: "Atlas 資訊", butler: "專屬管家"
  };
  const served = window.COSMOS_CREW || {};
  const originals = Object.assign({}, DEFAULTS, served.originals || {});
  const names = {};
  Object.keys(DEFAULTS).forEach(id => {
    names[id] = String((served.names || {})[id] || DEFAULTS[id]).replace(/[<>&"'`\\]/g, "").trim() || DEFAULTS[id];
  });
  const short = id => names[id].split(" ")[0];

  const swaps = new Map();
  Object.keys(DEFAULTS).forEach(id => {
    if (names[id] === DEFAULTS[id]) return;
    swaps.set(DEFAULTS[id], names[id]);
    if (id !== "butler") swaps.set(DEFAULTS[id].split(" ")[0], short(id));
  });
  // Longest first, so "Cosmo 總長" wins over "Cosmo"; the lookahead keeps "Cosmos" intact
  const swapRx = swaps.size
    ? new RegExp([...swaps.keys()].sort((a, b) => b.length - a.length).map(k => `${k}(?![A-Za-z])`).join("|"), "g")
    : null;
  const text = s => (swapRx ? String(s).replace(swapRx, m => swaps.get(m)) : s);
  function deepText(v) {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(deepText);
    if (v && typeof v === "object") {
      Object.keys(v).forEach(k => { if (k !== "svg" && k !== "id") v[k] = deepText(v[k]); });
    }
    return v;
  }

  function matchName(hay) {
    const low = String(hay || "").toLowerCase();
    return Object.keys(DEFAULTS).find(id => id !== "butler" && names[id] !== DEFAULTS[id] && low.includes(short(id).toLowerCase())) || null;
  }

  /* ---------- images (this browser only) ---------- */
  const SPRITE_KEY = "cosmos_sams_sprites";
  const BG = {
    office: { key: "cosmos_sams_office4_bg", builtin: "assets/office-default.svg", label: "辦公室背景" },
    home: { key: "cosmos_sams_home_bg", builtin: "assets/home-default.svg", label: "居家背景" }
  };
  const read = k => { try { return localStorage.getItem(k) || ""; } catch (e) { return ""; } };
  let sprites = {};
  try { sprites = JSON.parse(read(SPRITE_KEY) || "{}") || {}; } catch (e) {}
  const usesBuiltin = map => read(BG[map].key + "_mode") === "builtin" || !read(BG[map].key);
  const bg = map => (usesBuiltin(map) ? BG[map].builtin : read(BG[map].key));

  function store(key, value) {
    try { localStorage.setItem(key, value); return true; }
    catch (e) { note("❌ 瀏覽器空間不足，圖片沒有存進去。請先把其他圖片改回內建。", true); return false; }
  }
  const isImageData = v => /^data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/=]+$/.test(v || "");
  const face = id => (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[id] ? OFFICE_AGENTS[id].svg : "");
  function spriteHTML(agent) {
    const pick = sprites[agent.id] || "";
    if (pick.startsWith("builtin:")) return face(pick.slice(8)) || agent.svg;
    return isImageData(pick) ? `<img src="${pick}" alt="${esc(agent.name)}" />` : agent.svg;
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
      img.src = url;
    });
  }
  function draw(w, h, paint) {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
    paint(ctx);
    return cv.toDataURL("image/jpeg", 0.86);
  }
  function cover(img, w, h) {
    const k = Math.max(w / img.width, h / img.height);
    return draw(w, h, ctx => ctx.drawImage(img, (w - img.width * k) / 2, (h - img.height * k) / 2, img.width * k, img.height * k));
  }
  function shrink(img, max) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.round(img.width * k), h = Math.round(img.height * k);
    return draw(w, h, ctx => ctx.drawImage(img, 0, 0, w, h));
  }

  /* ---------- studio modal ---------- */
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let picking = "";
  let drafts = {};
  let message = null;

  function note(msg, bad) {
    message = { msg, bad };
    const el = document.getElementById("crewNote");
    if (el) { el.textContent = msg; el.style.color = bad ? "#b91c1c" : "#166534"; }
  }
  function saveSprites(next) {
    if (!store(SPRITE_KEY, JSON.stringify(next))) return false;
    sprites = next;
    return true;
  }
  function refresh() {
    render();
    if (typeof currentView !== "undefined" && (currentView === "office" || currentView === "home")) renderSpatialMap(currentView);
    if (typeof window.renderOfficeBoard === "function") window.renderOfficeBoard();
  }

  function render() {
    const root = document.getElementById("crewStudio");
    if (!root) return;
    const btn = (on, action, arg, label) =>
      `<button type="button" class="btn-px ${on ? "dark" : ""}" aria-pressed="${on}" data-crew="${action}" data-arg="${arg}">${label}</button>`;
    const pickFile = (kind, arg, label) =>
      `<label class="btn-px cstudio-file">${label}<input type="file" accept="image/*" data-file="${kind}" data-arg="${arg}" /></label>`;
    const bgRow = map => `
      <div class="cstudio-row">
        <img class="cstudio-bg" src="${esc(bg(map))}" alt="" />
        <strong class="cstudio-grow">${BG[map].label}</strong>
        ${btn(usesBuiltin(map), "bg-builtin", map, "用內建")}
        ${read(BG[map].key) ? btn(!usesBuiltin(map), "bg-mine", map, "用我的圖") : ""}
        ${pickFile("bg", map, "上傳")}
      </div>`;
    const people = Object.values(OFFICE_AGENTS).concat(Object.values(HOME_AGENTS));
    const row = a => `
      <div class="cstudio-row">
        <span class="cstudio-face">${spriteHTML(a)}</span>
        <span class="cstudio-grow">
          <input class="cstudio-name" data-id="${a.id}" maxlength="20" value="${esc(drafts[a.id] ?? names[a.id])}" placeholder="${esc(originals[a.id])}" aria-label="${esc(originals[a.id])} 的名字" />
          <small>${esc(a.dept)}</small>
        </span>
        ${btn(picking === a.id, "pick", a.id, "選內建圖")}
        ${pickFile("face", a.id, "上傳")}
        ${sprites[a.id] ? btn(false, "face-reset", a.id, "還原") : ""}
      </div>
      ${picking === a.id ? `<div class="cstudio-picker">${Object.values(OFFICE_AGENTS).map(f =>
        `<button type="button" class="cstudio-face" data-crew="face" data-arg="${f.id}" aria-label="使用 ${esc(DEFAULTS[f.id])} 的內建圖">${f.svg}</button>`).join("")}</div>` : ""}`;
    root.innerHTML = `
      <h4>場景背景</h4>
      ${bgRow("office")}${bgRow("home")}
      <h4>同事的名字與頭像</h4>
      <p class="cstudio-hint">名字會用在畫面和 AI 的自我介紹；過去的紀錄會保留舊名。留空就會還原預設。圖片只存在這個瀏覽器。</p>
      ${people.map(row).join("")}
      <div class="cstudio-foot">
        <span id="crewNote" role="status" style="color:${message && message.bad ? "#b91c1c" : "#166534"}">${esc(message ? message.msg : "")}</span>
        <button type="button" class="btn-px" data-crew="reset-images">圖片全部用內建</button>
        <button type="button" class="btn-px dark" data-crew="save-names">儲存名字</button>
      </div>`;
  }

  async function saveNames() {
    const payload = {};
    document.querySelectorAll("#crewStudio .cstudio-name").forEach(i => { payload[i.dataset.id] = i.value; });
    try {
      const r = await fetch("/api/crew", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names: payload }) });
      const d = await r.json();
      if (!r.ok || !d.ok) { note(`❌ ${d.error || "儲存失敗"}`, true); return; }
      note("✅ 已儲存，正在套用…");
      setTimeout(() => location.reload(), 500); // names are baked into every panel at load
    } catch (e) {
      note("❌ 連不到本機主控台，名字沒有存進去", true);
    }
  }

  function onClick(e) {
    const el = e.target.closest("[data-crew]");
    if (!el) return;
    const arg = el.dataset.arg;
    const act = el.dataset.crew;
    message = null;
    if (act === "save-names") { saveNames(); return; }
    if (act === "bg-builtin") store(BG[arg].key + "_mode", "builtin");
    if (act === "bg-mine") store(BG[arg].key + "_mode", "mine");
    if (act === "pick") picking = picking === arg ? "" : arg;
    if (act === "face") { saveSprites({ ...sprites, [picking]: `builtin:${arg}` }); picking = ""; }
    if (act === "face-reset") { const next = { ...sprites }; delete next[arg]; saveSprites(next); }
    if (act === "reset-images") {
      if (!confirm("所有背景與頭像改回內建圖？你上傳的頭像會被移除，背景圖會保留。")) return;
      saveSprites({});
      Object.values(BG).forEach(b => store(b.key + "_mode", "builtin"));
    }
    refresh();
  }

  async function onFile(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!input.dataset.file || !file) return;
    const arg = input.dataset.arg;
    message = null;
    try {
      const img = await loadImage(file);
      if (input.dataset.file === "bg") {
        if (store(BG[arg].key, shrink(img, 1600))) store(BG[arg].key + "_mode", "mine");
      } else {
        saveSprites({ ...sprites, [arg]: cover(img, 220, 250) });
      }
    } catch (err) {
      note("❌ 這個檔案不是可以讀取的圖片，請改用 PNG 或 JPG", true);
    }
    refresh();
  }

  window.openCrewStudio = function () {
    drafts = {}; picking = ""; message = null;
    render();
    window.openModal("assetsModal");
  };
  document.addEventListener("DOMContentLoaded", () => {
    const root = document.getElementById("crewStudio");
    if (!root) return;
    root.addEventListener("click", onClick);
    root.addEventListener("change", onFile);
    root.addEventListener("input", e => { if (e.target.dataset.id) drafts[e.target.dataset.id] = e.target.value; });
  });

  window.CosmosCrew = { names, short, text, deepText, matchName, bg, spriteHTML };
})();
