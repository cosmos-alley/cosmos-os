/*
 * Cosmos Office Google Calendar 連動模組（calendar-ext.js）
 * - 方案 A：透過本機 server.py 直連 Google Calendar 私密 .ics 網址
 * - 頂部導覽列新增「📅 日曆」完整月曆分頁 ＋ 00 HUB 今日與本週行程卡片
 * - 自動疊加「💳 債務還款日」與「🔁 固定訂閱扣款日」，支援一鍵開啟 Google Calendar 新增行程
 */
(function () {
  let isLocalCal = false;
  let calData = {
    ics_configured: false,
    ics_url_masked: "",
    last_synced: "",
    show_finance_dates: true,
    events: [],
    finance_markers: []
  };

  function twToday() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    const get = (t) => parts.find(p => p.type === t)?.value || "";
    return { y: Number(get("year")), m: Number(get("month")), d: Number(get("day")), iso: `${get("year")}-${get("month")}-${get("day")}` };
  }

  const todayInfo = twToday();
  let viewYear = todayInfo.y;
  let viewMonth = todayInfo.m; // 1..12
  let selectedDate = todayInfo.iso;

  function pad2(n) { return String(n).padStart(2, "0"); }

  function injectStyles() {
    if (document.getElementById("cosmosCalStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosCalStyle";
    style.textContent = `
      .cal-layout {
        display: grid;
        grid-template-columns: minmax(0, 1.45fr) minmax(300px, 0.85fr);
        gap: 20px;
        align-items: start;
      }
      @media (max-width: 960px) { .cal-layout { grid-template-columns: 1fr; } }
      .cal-card {
        background: #fff;
        border: 1px solid #e4e2da;
        border-radius: 20px;
        padding: 20px 22px;
        box-shadow: 0 8px 24px rgba(0,0,0,0.04);
      }
      .cal-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 16px;
      }
      .cal-weekdays {
        display: grid;
        grid-template-columns: repeat(7, minmax(0, 1fr));
        gap: 6px;
        margin-bottom: 6px;
        text-align: center;
        font-size: 11.5px;
        font-weight: 700;
        color: #71717a;
      }
      .cal-grid {
        display: grid;
        grid-template-columns: repeat(7, minmax(0, 1fr));
        gap: 6px;
      }
      .cal-cell {
        min-height: 82px;
        border: 1px solid #eceae2;
        border-radius: 12px;
        padding: 6px 7px;
        background: #fbfaf7;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        gap: 3px;
        transition: all 0.14s;
        min-width: 0;
      }
      .cal-cell:hover { border-color: #18181b; background: #fff; }
      .cal-cell.other-month { opacity: 0.36; }
      .cal-cell.selected { border: 2px solid #18181b; background: #fff; box-shadow: 0 6px 16px rgba(0,0,0,0.06); }
      .cal-day-num {
        font-size: 12px;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border-radius: 50%;
      }
      .cal-cell.today .cal-day-num { background: #18181b; color: #fff; }
      .cal-chip {
        font-size: 10px;
        font-weight: 700;
        padding: 2px 5px;
        border-radius: 5px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .cal-chip.gcal { background: #e8f0f8; color: #2b547e; }
      .cal-chip.debt { background: #fae8ea; color: #9f3a47; }
      .cal-chip.sub { background: #f9f2dd; color: #8c6614; }
      .cal-agenda-item {
        padding: 10px 12px;
        border-radius: 12px;
        background: #f5f4f0;
        border-left: 4px solid #5b84b1;
        margin-bottom: 8px;
        font-size: 12.5px;
      }
      .cal-agenda-item.debt { border-left-color: #c97b84; background: #fdf6f7; }
      .cal-agenda-item.sub { border-left-color: #d4a84f; background: #fdfbf2; }
    `;
    document.head.appendChild(style);
  }

  function eventsForDate(isoDate) {
    const gEvents = (calData.events || []).filter(e => e.date === isoDate);
    const dayNum = Number(isoDate.slice(8, 10));
    const finEvents = calData.show_finance_dates
      ? (calData.finance_markers || []).filter(m => Number(m.day) === dayNum)
      : [];
    return { gEvents, finEvents };
  }

  function ensureShell() {
    injectStyles();
    const navTabs = document.querySelector(".nav-tabs");
    if (navTabs && !document.querySelector('.nav-tab[data-view="calendar"]')) {
      const btn = document.createElement("button");
      btn.className = "nav-tab";
      btn.dataset.view = "calendar";
      btn.textContent = "📅 日曆";
      btn.onclick = () => switchView("calendar");
      navTabs.appendChild(btn);
    }

    const mainArea = document.querySelector(".main-area");
    if (mainArea && !document.getElementById("view-calendar")) {
      const sec = document.createElement("section");
      sec.className = "view-section";
      sec.id = "view-calendar";
      sec.innerHTML = `<div class="hub-scroll" style="max-width:1320px;" id="calendarPageRoot"></div>`;
      mainArea.appendChild(sec);
    }

    // Subscribe to CosmosBus view:change (no monkey-patch needed)
    if (window.CosmosBus && !window.__cosmosCalBusBound) {
      window.__cosmosCalBusBound = true;
      window.CosmosBus.on("view:change", ({ view }) => {
        const calSec = document.getElementById("view-calendar");
        if (calSec) calSec.classList.toggle("active", view === "calendar");
        if (view === "calendar") {
          document.querySelectorAll(".nav-tab").forEach(b => b.classList.toggle("active", b.dataset.view === "calendar"));
          renderCalendarPage();
        }
      });
    }

    // Setup Modal
    if (!document.getElementById("calSetupModal")) {
      const wrap = document.createElement("div");
      wrap.className = "modal-backdrop";
      wrap.id = "calSetupModal";
      wrap.innerHTML = `
        <div class="modal-box" style="max-width:600px;">
          <h3>
            <span>📅 連結 Google Calendar（私密 iCal 網址）</span>
            <button class="btn-px" onclick="closeModal('calSetupModal')">關閉 ✕</button>
          </h3>
          <ol style="padding-left:18px;font-size:12px;line-height:1.75;color:#333;margin-bottom:12px;">
            <li>用電腦打開 <strong>Google 日曆（calendar.google.com）</strong> → 右上角齒輪「設定」。</li>
            <li>左側點你的主要日曆名稱 → 往下捲到「<strong>整合日曆</strong>」。</li>
            <li>複製「<strong>iCal 格式的私密網址</strong>」（結尾為 <code>.ics</code>），貼到下方即可同步（只存在你本機 <code>hub_state.json</code>，絕不外傳）。</li>
          </ol>
          <input id="calIcsUrlInput" type="url" class="rpg-input" style="width:100%;margin-bottom:10px;" placeholder="https://calendar.google.com/calendar/ical/.../basic.ics" />
          <div id="calSyncMsg" style="font-size:11.5px;color:#555;margin-bottom:10px;"></div>
          <div style="display:flex;justify-content:flex-end;gap:8px;">
            <button class="btn-px" onclick="closeModal('calSetupModal')">取消</button>
            <button class="btn-px dark" onclick="saveAndSyncCalendar()">🔄 儲存並立即同步</button>
          </div>
        </div>
      `;
      wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.classList.remove("open"); });
      document.body.appendChild(wrap);
    }

    // Compact Upcoming Calendar Card inside 00 HUB
    const hubScroll = document.querySelector("#view-hub .hub-scroll");
    if (hubScroll && !document.getElementById("hubCalCard")) {
      const card = document.createElement("div");
      card.className = "hub-card";
      card.id = "hubCalCard";
      card.style.marginTop = "20px";
      hubScroll.appendChild(card);
    }
  }

  function renderHubCalendarCard() {
    const card = document.getElementById("hubCalCard");
    if (!card) return;
    const today = todayInfo.iso;
    const upcoming = (calData.events || []).filter(e => e.date >= today).slice(0, 5);
    let listHTML = "";
    if (upcoming.length > 0) {
      listHTML = upcoming.map(e => `
        <div class="fin-row" style="justify-content:space-between;gap:10px;">
          <span><strong style="color:#2b547e;margin-right:8px;">${e.date.slice(5)} ${e.all_day ? "全天" : e.start_time}</strong>${e.title}</span>
          <span style="font-size:11px;color:var(--muted);">${e.location || ""}</span>
        </div>
      `).join("");
    } else if (!calData.ics_configured) {
      listHTML = `<div style="font-size:12.5px;color:var(--muted);">尚未連結 Google 日曆；點右側「⚙️ 連結 Google 日曆」貼上私密 <code>.ics</code> 網址，即可即時顯示今日與本週行程。</div>`;
    } else {
      listHTML = `<div style="font-size:12.5px;color:var(--muted);">近期沒有排定行程，或點「🔄 立即同步」重新抓取最新日曆。</div>`;
    }

    card.innerHTML = `
      <div class="hub-card-head">
        <h3>📅 今日與近期行程（Google Calendar）</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${!calData.ics_configured ? `<button class="btn-dark" style="font-size:11.5px;padding:5px 10px;" onclick="openModal('calSetupModal')">⚙️ 連結 Google 日曆</button>` : `<button class="ghost-btn" onclick="syncCalendarNow()">🔄 同步</button>`}
          <button class="ghost-btn" onclick="switchView('calendar')">開啟完整月曆 ▶</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;">${listHTML}</div>
    `;
  }

  function renderCalendarPage() {
    const root = document.getElementById("calendarPageRoot");
    if (!root) return;

    const firstDay = new Date(viewYear, viewMonth - 1, 1);
    const startWeekday = firstDay.getDay(); // 0=Sun
    const daysInMonth = new Date(viewYear, viewMonth, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth - 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < 42; i++) {
      let y = viewYear, m = viewMonth, d = 0, other = false;
      if (i < startWeekday) {
        other = true;
        m = viewMonth === 1 ? 12 : viewMonth - 1;
        y = viewMonth === 1 ? viewYear - 1 : viewYear;
        d = prevMonthDays - startWeekday + i + 1;
      } else if (i >= startWeekday + daysInMonth) {
        other = true;
        m = viewMonth === 12 ? 1 : viewMonth + 1;
        y = viewMonth === 12 ? viewYear + 1 : viewYear;
        d = i - (startWeekday + daysInMonth) + 1;
      } else {
        d = i - startWeekday + 1;
      }
      const iso = `${y}-${pad2(m)}-${pad2(d)}`;
      const { gEvents, finEvents } = eventsForDate(iso);
      const isToday = iso === todayInfo.iso;
      const isSel = iso === selectedDate;
      const chips = [
        ...gEvents.slice(0, 2).map(ev => `<div class="cal-chip gcal" title="${ev.title}">${ev.all_day ? "" : ev.start_time + " "}${ev.title}</div>`),
        ...finEvents.slice(0, 2).map(fe => `<div class="cal-chip ${fe.kind}" title="${fe.title}">${fe.kind === "debt" ? "💳" : "🔁"} ${fe.title}</div>`)
      ];
      const totalItems = gEvents.length + finEvents.length;
      if (totalItems > 4) chips.push(`<div style="font-size:9.5px;color:#71717a;">+${totalItems - 4} 項</div>`);

      cells.push(`
        <div class="cal-cell ${other ? "other-month" : ""} ${isToday ? "today" : ""} ${isSel ? "selected" : ""}" onclick="selectCalDate('${iso}')">
          <span class="cal-day-num">${d}</span>
          ${chips.join("")}
        </div>
      `);
    }

    const { gEvents: selG, finEvents: selF } = eventsForDate(selectedDate);
    const gcalNewDate = selectedDate.replace(/-/g, "");
    const gcalCreateUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&dates=${gcalNewDate}/${gcalNewDate}`;

    const agendaHTML = [
      ...selG.map(ev => `
        <div class="cal-agenda-item">
          <div style="font-weight:800;color:#18181b;">${ev.title}</div>
          <div style="font-size:11.5px;color:#52525b;margin-top:2px;">🕒 ${ev.all_day ? "全天行程" : `${ev.start_time}${ev.end_time ? " - " + ev.end_time : ""}`}${ev.location ? ` · 📍 ${ev.location}` : ""}</div>
          ${ev.description ? `<div style="font-size:11px;color:#71717a;margin-top:4px;white-space:pre-line;">${ev.description.slice(0, 140)}</div>` : ""}
        </div>
      `),
      ...selF.map(fe => `
        <div class="cal-agenda-item ${fe.kind}">
          <div style="font-weight:800;">${fe.kind === "debt" ? "💳 債務還款日" : "🔁 訂閱扣款日"} · ${fe.title}</div>
          <div style="font-size:11.5px;color:#52525b;margin-top:2px;">金額：NT$ ${Number(fe.amt || 0).toLocaleString()}（${fe.account_name}）</div>
        </div>
      `)
    ].join("") || `<p style="font-size:12.5px;color:#71717a;padding:10px 0;">這一天目前沒有行程或扣款提醒。</p>`;

    root.innerHTML = `
      <div class="hub-hero" style="margin-bottom:16px;">
        <div>
          <h2>📅 行事曆（Google Calendar 同步）</h2>
          <p>${calData.ics_configured ? `已連結 Google 日曆 · 上次同步：${calData.last_synced || "剛才"}` : "尚未貼上 Google 日曆私密 .ics 網址，點右側按鈕即可 30 秒接通。"}</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <label style="font-size:12px;font-weight:700;display:inline-flex;align-items:center;gap:5px;cursor:pointer;background:#fff;padding:6px 11px;border-radius:999px;border:1px solid #e4e2da;">
            <input type="checkbox" ${calData.show_finance_dates ? "checked" : ""} onchange="toggleCalFinanceOverlay(this.checked)" /> 疊加還款／訂閱日
          </label>
          <button class="ghost-btn" onclick="openModal('calSetupModal')">⚙️ 設定 Google 日曆 (.ics)</button>
          <button class="btn-dark" onclick="syncCalendarNow()">🔄 立即同步</button>
        </div>
      </div>

      <div class="cal-layout">
        <div class="cal-card">
          <div class="cal-head">
            <h3 style="font-size:18px;font-weight:800;">${viewYear} 年 ${viewMonth} 月</h3>
            <div style="display:flex;gap:6px;">
              <button class="ghost-btn" onclick="shiftCalMonth(-1)">◀ 上個月</button>
              <button class="ghost-btn" onclick="jumpCalToday()">今天</button>
              <button class="ghost-btn" onclick="shiftCalMonth(1)">下個月 ▶</button>
            </div>
          </div>
          <div class="cal-weekdays">
            <span>日</span><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span>
          </div>
          <div class="cal-grid">${cells.join("")}</div>
        </div>

        <div class="cal-card">
          <div class="cal-head" style="margin-bottom:12px;">
            <h3 style="font-size:15.5px;font-weight:800;">📌 ${selectedDate} 行程</h3>
            <a href="${gcalCreateUrl}" target="_blank" rel="noopener" class="btn-dark" style="text-decoration:none;font-size:11.5px;padding:6px 11px;">＋ 新增 Google 行程</a>
          </div>
          <div>${agendaHTML}</div>
        </div>
      </div>
    `;
  }

  window.selectCalDate = function (iso) {
    selectedDate = iso;
    renderCalendarPage();
  };
  window.shiftCalMonth = function (delta) {
    viewMonth += delta;
    if (viewMonth < 1) { viewMonth = 12; viewYear -= 1; }
    if (viewMonth > 12) { viewMonth = 1; viewYear += 1; }
    renderCalendarPage();
  };
  window.jumpCalToday = function () {
    viewYear = todayInfo.y;
    viewMonth = todayInfo.m;
    selectedDate = todayInfo.iso;
    renderCalendarPage();
  };
  window.toggleCalFinanceOverlay = async function (checked) {
    calData.show_finance_dates = !!checked;
    renderCalendarPage();
    if (!isLocalCal) return;
    try {
      await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ show_finance_dates: calData.show_finance_dates, skip_fetch: true })
      });
    } catch (e) {}
  };
  window.saveAndSyncCalendar = async function () {
    const inp = document.getElementById("calIcsUrlInput");
    const msg = document.getElementById("calSyncMsg");
    const url = inp ? inp.value.trim() : "";
    if (!url) {
      if (msg) msg.textContent = "請先貼上結尾為 .ics 的私密網址。";
      return;
    }
    if (msg) msg.textContent = "正在同步 Google 日曆，請稍候...";
    try {
      const r = await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ics_url: url, show_finance_dates: calData.show_finance_dates })
      });
      const res = await r.json();
      if (!r.ok || !res.ok) {
        if (msg) msg.textContent = "❌ 同步失敗：" + (res.error || "請檢查網址是否正確");
        return;
      }
      if (msg) msg.textContent = `✅ 同步成功！共載入 ${res.count} 筆行程。`;
      await loadCalendarData();
      setTimeout(() => closeModal("calSetupModal"), 700);
    } catch (e) {
      if (msg) msg.textContent = "❌ 無法連線本機伺服器，請確認已透過 http://127.0.0.1:8765 開啟。";
    }
  };
  window.syncCalendarNow = async function () {
    if (!calData.ics_configured) {
      openModal("calSetupModal");
      return;
    }
    try {
      const r = await fetch("/api/calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ show_finance_dates: calData.show_finance_dates })
      });
      if (r.ok) await loadCalendarData();
    } catch (e) {}
  };

  async function loadCalendarData() {
    try {
      const r = await fetch("/api/calendar", { cache: "no-store" });
      if (r.ok) {
        calData = await r.json();
        isLocalCal = true;
      }
    } catch (e) {
      isLocalCal = false;
    }
    renderHubCalendarCard();
    if (currentView === "calendar") renderCalendarPage();
  }

  ensureShell();
  loadCalendarData();
})();
