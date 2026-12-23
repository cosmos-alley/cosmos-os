/*
 * Cosmos Office 02 HOME 整合財務規劃表（彈窗預覽 ＋ ⛶ 一鍵放大為完整獨立頁面）
 * 整合：淨資產總覽（銀行總額 ＋ 虛擬貨幣市值 － 剩餘負債）＋ 銀行與記帳 ＋ 每月預計支出 ＋ 固定訂閱 ＋ 債務還款 ＋ 虛擬貨幣
 */
(function () {
  const DEFAULT_CATS = ["餐飲", "訂閱項目", "債務還款", "投資投入", "工作成本", "生活採購", "交通", "娛樂", "案款收入", "其他"];

  let isLocal = false;
  let activeTab = "ledger";
  let lastViewBeforeFinance = "hub";
  let st = {
    accounts: [
      { id: "main_bank", name: "主要銀行", role: "案款收款／還款與儲蓄", initial_balance: 0 },
      { id: "daily_bank", name: "日常帳戶", role: "日常消費／訂閱扣款", initial_balance: 0 },
      { id: "cash", name: "現金", role: "零用小額支出", initial_balance: 0 }
    ],
    monthly_budgets: {
      "餐飲": 12000, "訂閱項目": 3500, "債務還款": 10000, "投資投入": 5000,
      "工作成本": 3000, "生活採購": 5000, "交通": 2000, "娛樂": 3000, "其他": 2000
    },
    subscriptions: [
      { id: "sub1", name: "範例：雲端主機", amt: 300, billing_day: 1, account: "daily_bank", active: true },
      { id: "sub2", name: "範例：AI 工具訂閱", amt: 600, billing_day: 5, account: "daily_bank", active: true },
      { id: "sub3", name: "範例：雲端硬碟", amt: 90, billing_day: 15, account: "main_bank", active: true }
    ],
    debts: [
      { id: "debt1", name: "範例債務（可刪除或新增實際項目）", total_amount: 100000, remaining: 80000, monthly_payment: 10000, due_day: 10, account: "main_bank" }
    ],
    crypto: [
      { id: "cry1", symbol: "BTC", platform: "MAX / 交易所", quantity: 0.01, cost_twd: 30000, current_price_twd: 3200000 },
      { id: "cry2", symbol: "ETH", platform: "MAX / 交易所", quantity: 0.1, cost_twd: 10000, current_price_twd: 105000 }
    ],
    categories: DEFAULT_CATS
  };

  function todayISO() {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const get = (t) => parts.find(p => p.type === t)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  }

  // First account receives income, second one pays (same rule as finance_calc.infer_account)
  function defaultAccount(type, accounts) {
    const pick = type === "inc" ? accounts[0] : (accounts[1] || accounts[0]);
    return pick ? pick.id : "";
  }

  function normalizeFinances() {
    if (!Array.isArray(finances)) return;
    finances.forEach(f => {
      if (!f.account) f.account = defaultAccount(f.type, st.accounts);
      if (!f.category) {
        if (f.type === "inc") f.category = "案款收入";
        else if (/訂閱|月費|VPS|API/i.test(f.title || "")) f.category = "訂閱項目";
        else if (/咖啡|午餐|餐|飯|麵/.test(f.title || "")) f.category = "餐飲";
        else if (/道具|工作室/.test(f.title || "")) f.category = "工作成本";
        else f.category = "其他";
      }
    });
  }

  function accLabel(id) {
    const found = st.accounts.find(a => a.id === id);
    return found ? found.name : id;
  }

  function computeMetrics() {
    normalizeFinances();
    const map = {};
    st.accounts.forEach(a => {
      map[a.id] = { ...a, balance: Number(a.initial_balance || 0), inc: 0, exp: 0 };
    });
    finances.forEach(f => {
      const aid = f.account || (defaultAccount(f.type, st.accounts));
      const amt = Number(f.amt || 0);
      if (!map[aid]) return;
      if (f.type === "inc") { map[aid].balance += amt; map[aid].inc += amt; }
      else { map[aid].balance -= amt; map[aid].exp += amt; }
    });
    const accs = Object.values(map);
    const bankTotal = accs.reduce((s, a) => s + a.balance, 0);
    const totalBudget = Object.values(st.monthly_budgets).reduce((s, v) => s + Number(v || 0), 0);
    const totalExp = finances.filter(f => f.type === "exp").reduce((s, f) => s + Number(f.amt || 0), 0);
    const subTotal = st.subscriptions.filter(s => s.active !== false).reduce((s, x) => s + Number(x.amt || 0), 0);
    const debtRemTotal = st.debts.reduce((s, d) => s + Math.max(0, Number(d.remaining || 0)), 0);
    const debtMonthTotal = st.debts.reduce((s, d) => s + (Number(d.remaining || 0) > 0 ? Number(d.monthly_payment || 0) : 0), 0);
    const cryptoCost = st.crypto.reduce((s, c) => s + Number(c.cost_twd || 0), 0);
    const cryptoVal = Math.round(st.crypto.reduce((s, c) => s + Number(c.quantity || 0) * Number(c.current_price_twd || 0), 0));
    const cryptoPnl = cryptoVal - Math.round(cryptoCost);
    const netWorth = bankTotal + cryptoVal - debtRemTotal;
    return { accs, bankTotal, totalBudget, totalExp, subTotal, debtRemTotal, debtMonthTotal, cryptoCost, cryptoVal, cryptoPnl, netWorth };
  }

  // 這支檔案的帳戶、預算等資料是獨立一份，所以用自己的比對基準；記帳明細則與主頁共用。
  const stSaver = window.CosmosCore.createStateSaver();
  function ownState() {
    return {
      accounts: st.accounts,
      monthly_budgets: st.monthly_budgets,
      subscriptions: st.subscriptions,
      debts: st.debts,
      crypto: st.crypto
    };
  }

  async function persistAll() {
    if (!isLocal) return;
    await window.CosmosState.save({ finances });
    await stSaver.save(ownState());
  }

  function refreshActiveFinanceUI() {
    if (typeof renderHub === "function") renderHub();
    const modal = document.getElementById("homeFinanceModal");
    if (modal && modal.classList.contains("open")) {
      renderFinanceInto(document.getElementById("homeFinanceModalBody"), false);
    }
    const page = document.getElementById("view-finance");
    if (page && page.classList.contains("active")) {
      renderFinanceInto(document.getElementById("financeFullPageBody"), true);
    }
  }

  // Inject Full-Page Finance Section nested under 02 HOME 居家管家 (no standalone top nav tab)
  function ensureFullPageShell() {
    if (!document.getElementById("cosmosHomeSubNavStyle")) {
      const style = document.createElement("style");
      style.id = "cosmosHomeSubNavStyle";
      style.textContent = `
        .home-subnav-float {
          position: absolute;
          top: 12px;
          left: 50%;
          transform: translateX(-50%);
          z-index: 26;
          display: none;
          align-items: center;
          gap: 4px;
          padding: 4px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.94);
          backdrop-filter: blur(8px);
          border: 1.5px solid #d4d1c7;
          box-shadow: 0 6px 18px rgba(0,0,0,0.08);
        }
        .home-subnav-float.show { display: inline-flex; }
        .home-subtab {
          cursor: pointer;
          border: none;
          background: transparent;
          color: #52525b;
          font-size: 11.5px;
          font-weight: 800;
          padding: 5px 13px;
          border-radius: 999px;
          transition: all 0.15s;
        }
        .home-subtab:hover { color: #18181b; background: rgba(0,0,0,0.05); }
        .home-subtab.active { background: #18181b; color: #fff; }
      `;
      document.head.appendChild(style);
    }

    // Floating sub-nav pill inside 02 HOME spatial stage
    const stage = document.getElementById("spatialStage");
    if (stage && !document.getElementById("homeSubNavFloat")) {
      const bar = document.createElement("div");
      bar.id = "homeSubNavFloat";
      bar.className = "home-subnav-float";
      bar.innerHTML = `
        <button type="button" class="home-subtab active" data-hsub="home" onclick="switchView('home')">🏠 管家房間</button>
        <button type="button" class="home-subtab" data-hsub="finance" onclick="switchView('finance')">💰 財務規劃</button>
      `;
      stage.appendChild(bar);
    }

    const mainArea = document.querySelector(".main-area");
    if (mainArea && !document.getElementById("view-finance")) {
      const sec = document.createElement("section");
      sec.className = "view-section";
      sec.id = "view-finance";
      sec.innerHTML = `
        <div class="hub-scroll" style="max-width:1320px;padding:18px 28px 44px;">
          <div style="display:flex;justify-content:center;margin-bottom:14px;">
            <div class="home-subnav-float show" style="position:static;transform:none;">
              <button type="button" class="home-subtab" data-hsub="home" onclick="switchView('home')">🏠 管家房間</button>
              <button type="button" class="home-subtab active" data-hsub="finance" onclick="switchView('finance')">💰 財務規劃</button>
            </div>
          </div>
          <div id="financeFullPageBody" style="background:#fff;border:3px solid #111;border-radius:16px;padding:22px 24px;box-shadow:0 10px 28px rgba(0,0,0,0.06);font-family:'Courier New','PingFang TC','Noto Sans TC',monospace;"></div>
        </div>
      `;
      mainArea.appendChild(sec);
    }

    function syncHomeSubNav(view) {
      const floatBar = document.getElementById("homeSubNavFloat");
      if (floatBar) floatBar.classList.toggle("show", view === "home");
    }

    // Subscribe to CosmosBus view:change so "finance" lives cleanly under 02 HOME 居家管家
    if (window.CosmosBus && !window.__cosmosFinBusBound) {
      window.__cosmosFinBusBound = true;
      window.CosmosBus.on("view:change", ({ view, prevView }) => {
        const finSec = document.getElementById("view-finance");
        if (view === "finance") {
          if (prevView && prevView !== "finance") lastViewBeforeFinance = prevView;
          document.querySelectorAll(".nav-tab").forEach(b => b.classList.toggle("active", b.dataset.view === "home"));
          if (finSec) finSec.classList.add("active");
          syncHomeSubNav("finance");
          if (typeof closeModal === "function") closeModal("homeFinanceModal");
          renderFinanceInto(document.getElementById("financeFullPageBody"), true);
          return;
        }
        if (finSec) finSec.classList.remove("active");
        syncHomeSubNav(view);
      });
    }
  }

  function buildSectionHTML(tab, m, isFullPage) {
    const accOpts = st.accounts.map(a => `<option value="${a.id}">${a.name}</option>`).join("");
    const catOpts = (st.categories || DEFAULT_CATS).map(c => `<option value="${c}">${c}</option>`).join("");
    const listMaxH = isFullPage ? "420px" : "210px";

    if (tab === "ledger") {
      const accCards = m.accs.map(a => `
        <div style="border:2px solid #111;padding:10px 12px;background:#fafafa;">
          <div style="font-size:11.5px;font-weight:800;">🏦 ${a.name}</div>
          <div style="font-size:17px;font-weight:800;margin:4px 0;">NT$ ${a.balance.toLocaleString()}</div>
          <div style="font-size:10.5px;color:#555;">${a.role || ""}</div>
          <div style="margin-top:6px;display:flex;gap:4px;align-items:center;">
            <span style="font-size:10.5px;">期初:</span>
            <input type="number" value="${a.initial_balance}" style="width:90px;border:1.5px solid #111;padding:2px 5px;font-size:11px;" onchange="finUpdateAccInit('${a.id}', this.value)" />
          </div>
        </div>
      `).join("");

      const rows = finances.map(f => `
        <div class="step-row" style="justify-content:space-between;font-size:12px;">
          <span>[${f.date}] <strong>${accLabel(f.account)}</strong> · ${f.category} · ${f.title}</span>
          <span style="display:flex;align-items:center;gap:8px;">
            <strong style="color:${f.type === "inc" ? "#15803d" : "#dc2626"};">${f.type === "inc" ? "+" : "-"}NT$ ${Number(f.amt).toLocaleString()}</strong>
            <button class="btn-px" style="padding:1px 6px;font-size:10px;" onclick="finDeleteItem('${f.id}')">✕</button>
          </span>
        </div>
      `).join("");

      return `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:12px;">${accCards}</div>
        <form class="uFinForm" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
          <select name="type" style="border:2px solid #111;padding:5px;font-size:12px;flex:0 0 70px;"><option value="exp">支出</option><option value="inc">收入</option></select>
          <select name="acc" style="border:2px solid #111;padding:5px;font-size:12px;flex:0 0 98px;">${accOpts}</select>
          <select name="cat" style="border:2px solid #111;padding:5px;font-size:12px;flex:0 0 98px;">${catOpts}</select>
          <input name="title" type="text" placeholder="項目名稱..." style="border:2px solid #111;padding:5px 7px;font-size:12px;flex:1 1 130px;min-width:0;" />
          <input name="amt" type="number" placeholder="金額" style="border:2px solid #111;padding:5px 7px;font-size:12px;flex:0 1 88px;min-width:0;" />
          <button type="submit" class="btn-px dark" style="flex:0 0 auto;">記帳</button>
        </form>
        <div style="max-height:${listMaxH};overflow-y:auto;">${rows || "<p style='font-size:12px;'>尚無收支紀錄</p>"}</div>
      `;
    }

    if (tab === "budget") {
      const catSpent = {};
      finances.filter(f => f.type === "exp").forEach(f => {
        const c = f.category || "其他";
        catSpent[c] = (catSpent[c] || 0) + Number(f.amt || 0);
      });
      const bRows = Object.entries(st.monthly_budgets).map(([cat, plan]) => {
        const spent = catSpent[cat] || 0;
        const pct = plan > 0 ? Math.min(100, Math.round((spent / plan) * 100)) : 0;
        const barColor = spent > plan ? "#dc2626" : (pct >= 80 ? "#ca8a04" : "#16a34a");
        return `
          <div class="step-row" style="flex-direction:column;align-items:stretch;gap:5px;">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;gap:8px;flex-wrap:wrap;">
              <strong>${cat}</strong>
              <span>已花 NT$ ${spent.toLocaleString()} ／ 預計
                <input type="number" value="${plan}" style="width:86px;border:1.5px solid #111;padding:1px 5px;font-size:11.5px;font-weight:700;" onchange="finUpdateBudget('${cat}', this.value)" />
                （剩餘 NT$ ${(plan - spent).toLocaleString()}）
              </span>
            </div>
            <div style="height:7px;background:#e5e7eb;border:1px solid #111;"><div style="height:100%;width:${pct}%;background:${barColor};"></div></div>
          </div>`;
      }).join("");

      return `
        <div style="font-size:12px;margin-bottom:10px;padding:8px 10px;border:2px solid #111;background:#fafafa;">
          <strong>本月預計總支出：</strong>NT$ ${m.totalBudget.toLocaleString()} ｜ <strong>目前實際已花：</strong>NT$ ${m.totalExp.toLocaleString()} ｜ <strong>剩餘可花：</strong>NT$ ${(m.totalBudget - m.totalExp).toLocaleString()}
        </div>
        <div style="max-height:${isFullPage ? "none" : "260px"};overflow-y:auto;">${bRows}</div>
      `;
    }

    if (tab === "subs") {
      const subRows = st.subscriptions.map(s => `
        <div class="step-row" style="justify-content:space-between;font-size:12px;">
          <div>
            <strong>${s.name}</strong>
            <div style="font-size:10.5px;color:#555;">每月 ${s.billing_day} 號 · ${accLabel(s.account)} · NT$ ${Number(s.amt).toLocaleString()}/月</div>
          </div>
          <div style="display:flex;gap:5px;">
            <button class="btn-px dark" style="font-size:10.5px;" onclick="finChargeSub('${s.id}')">⚡ 入帳本月</button>
            <button class="btn-px" style="font-size:10.5px;" onclick="finDelSub('${s.id}')">✕</button>
          </div>
        </div>
      `).join("");

      return `
        <div style="font-size:12px;margin-bottom:10px;">
          <strong>固定訂閱每月小計：NT$ ${m.subTotal.toLocaleString()}</strong>（對照「訂閱項目」預算：NT$ ${(st.monthly_budgets["訂閱項目"] || 0).toLocaleString()}）
        </div>
        <form class="uSubForm" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
          <input name="name" type="text" placeholder="訂閱名稱（如：Claude / Netflix）" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:1 1 150px;min-width:0;" />
          <input name="amt" type="number" placeholder="月費" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 78px;min-width:0;" />
          <input name="day" type="number" min="1" max="31" value="1" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 0 56px;" />
          <select name="acc" style="border:2px solid #111;padding:4px;font-size:11.5px;flex:0 0 92px;">${accOpts}</select>
          <button type="submit" class="btn-px dark" style="flex:0 0 auto;">新增</button>
        </form>
        <div style="max-height:${isFullPage ? "none" : "230px"};overflow-y:auto;">${subRows || "<p style='font-size:12px;'>尚無固定訂閱項目</p>"}</div>
      `;
    }

    if (tab === "debts") {
      const dRows = st.debts.map(d => {
        const tot = Math.max(1, Number(d.total_amount || 0));
        const rem = Math.max(0, Number(d.remaining || 0));
        const pct = Math.min(100, Math.round(((tot - rem) / tot) * 100));
        const mp = Number(d.monthly_payment || 0);
        const left = rem === 0 ? "🎉 已還清" : (mp > 0 ? `約剩 ${Math.ceil(rem / mp)} 個月` : "未設月還款");
        return `
          <div class="step-row" style="flex-direction:column;align-items:stretch;gap:6px;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;">
              <div>
                <strong>${d.name}</strong>
                <div style="font-size:10.5px;color:#555;">剩餘 NT$ ${rem.toLocaleString()} ／ 原始 NT$ ${tot.toLocaleString()} · 月還 NT$ ${mp.toLocaleString()} · 每月 ${d.due_day || 10} 號（${accLabel(d.account || defaultAccount("inc", st.accounts))}）· ${left}</div>
              </div>
              <div style="display:flex;gap:5px;">
                ${rem > 0 ? `<button class="btn-px dark" style="font-size:10.5px;" onclick="finPayDebt('${d.id}')">⚡ 本月還款入帳</button>` : ""}
                <button class="btn-px" style="font-size:10.5px;" onclick="finDelDebt('${d.id}')">✕</button>
              </div>
            </div>
            <div style="height:7px;background:#e5e7eb;border:1px solid #111;"><div style="height:100%;width:${pct}%;background:#16a34a;"></div></div>
          </div>`;
      }).join("");

      return `
        <div style="font-size:12px;margin-bottom:10px;padding:8px 10px;border:2px solid #111;background:#fafafa;">
          <strong>債務剩餘總額：</strong>NT$ ${m.debtRemTotal.toLocaleString()} ｜ <strong>每月預計還款合計：</strong>NT$ ${m.debtMonthTotal.toLocaleString()}
        </div>
        <form class="uDebtForm" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
          <input name="name" type="text" placeholder="債務名稱（信貸／卡費）" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:1 1 140px;min-width:0;" />
          <input name="tot" type="number" placeholder="原始總額" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 88px;min-width:0;" />
          <input name="rem" type="number" placeholder="剩餘本金" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 88px;min-width:0;" />
          <input name="mp" type="number" placeholder="月還款" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 80px;min-width:0;" />
          <input name="day" type="number" min="1" max="31" value="10" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 0 54px;" />
          <select name="acc" style="border:2px solid #111;padding:4px;font-size:11.5px;flex:0 0 92px;">${accOpts}</select>
          <button type="submit" class="btn-px dark" style="flex:0 0 auto;">新增</button>
        </form>
        <div style="max-height:${isFullPage ? "none" : "220px"};overflow-y:auto;">${dRows || "<p style='font-size:12px;'>目前無債務項目！</p>"}</div>
      `;
    }

    const cRows = st.crypto.map(c => {
      const qty = Number(c.quantity || 0);
      const cost = Number(c.cost_twd || 0);
      const price = Number(c.current_price_twd || 0);
      const val = Math.round(qty * price);
      const pnl = val - Math.round(cost);
      const pct = cost > 0 ? ((pnl / cost) * 100).toFixed(1) : "0.0";
      return `
        <div class="step-row" style="justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12px;">
          <div>
            <strong>🪙 ${c.symbol}</strong> <span style="color:#555;">(${c.platform || "交易所"})</span> · 持有 <strong>${qty}</strong> 顆
            <div style="font-size:10.5px;color:#555;">投入成本 NT$ ${Math.round(cost).toLocaleString()} ｜ 市值 <strong>NT$ ${val.toLocaleString()}</strong> ｜ 損益 <strong style="color:${pnl >= 0 ? "#15803d" : "#dc2626"};">${pnl >= 0 ? "+" : ""}${pnl.toLocaleString()} (${pnl >= 0 ? "+" : ""}${pct}%)</strong></div>
          </div>
          <div style="display:flex;align-items:center;gap:5px;">
            <span style="font-size:10.5px;">現價(NT$):</span>
            <input type="number" value="${price}" style="width:96px;border:1.5px solid #111;padding:2px 4px;font-size:11px;" onchange="finUpdateCrypto('${c.id}', this.value)" />
            <button class="btn-px" style="font-size:10px;" onclick="finDelCrypto('${c.id}')">✕</button>
          </div>
        </div>`;
    }).join("");

    return `
      <div style="font-size:12px;margin-bottom:10px;padding:8px 10px;border:2px solid #111;background:#fafafa;">
        <strong>總投入成本：</strong>NT$ ${Math.round(m.cryptoCost).toLocaleString()} ｜ <strong>目前總市值：</strong>NT$ ${m.cryptoVal.toLocaleString()} ｜ <strong>未實現損益：</strong><strong style="color:${m.cryptoPnl >= 0 ? "#15803d" : "#dc2626"};">${m.cryptoPnl >= 0 ? "+" : ""}NT$ ${m.cryptoPnl.toLocaleString()}</strong>
      </div>
      <form class="uCryptoForm" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
        <input name="sym" type="text" placeholder="幣種 BTC" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 78px;min-width:0;" />
        <input name="plat" type="text" placeholder="平台（MAX／Binance）" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:1 1 130px;min-width:0;" />
        <input name="qty" type="number" step="any" placeholder="數量" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 76px;min-width:0;" />
        <input name="cost" type="number" placeholder="投入總成本" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 92px;min-width:0;" />
        <input name="price" type="number" placeholder="目前單價NT$" style="border:2px solid #111;padding:4px 6px;font-size:11.5px;flex:0 1 96px;min-width:0;" />
        <button type="submit" class="btn-px dark" style="flex:0 0 auto;">新增</button>
      </form>
      <div style="max-height:${isFullPage ? "none" : "220px"};overflow-y:auto;">${cRows || "<p style='font-size:12px;'>尚無虛擬貨幣持倉紀錄</p>"}</div>
    `;
  }

  function bindForms(container) {
    const ff = container.querySelector(".uFinForm");
    if (ff) {
      ff.onsubmit = (e) => {
        e.preventDefault();
        const title = ff.elements.title.value.trim();
        const amt = Number(ff.elements.amt.value);
        if (!title || !amt) return;
        finances.unshift({
          id: "f" + Date.now(),
          type: ff.elements.type.value,
          account: ff.elements.acc.value,
          category: ff.elements.cat.value,
          title, amt, date: todayISO()
        });
        persistAll();
        refreshActiveFinanceUI();
      };
    }
    const sf = container.querySelector(".uSubForm");
    if (sf) {
      sf.onsubmit = (e) => {
        e.preventDefault();
        const name = sf.elements.name.value.trim();
        const amt = Number(sf.elements.amt.value);
        if (!name || !amt) return;
        st.subscriptions.push({ id: "sub" + Date.now(), name, amt, billing_day: Number(sf.elements.day.value) || 1, account: sf.elements.acc.value, active: true });
        persistAll();
        refreshActiveFinanceUI();
      };
    }
    const df = container.querySelector(".uDebtForm");
    if (df) {
      df.onsubmit = (e) => {
        e.preventDefault();
        const name = df.elements.name.value.trim();
        const total_amount = Number(df.elements.tot.value);
        if (!name || !total_amount) return;
        st.debts.push({
          id: "debt" + Date.now(), name, total_amount,
          remaining: Number(df.elements.rem.value || total_amount),
          monthly_payment: Number(df.elements.mp.value || 0),
          due_day: Number(df.elements.day.value) || 10,
          account: df.elements.acc.value
        });
        persistAll();
        refreshActiveFinanceUI();
      };
    }
    const cf = container.querySelector(".uCryptoForm");
    if (cf) {
      cf.onsubmit = (e) => {
        e.preventDefault();
        const symbol = cf.elements.sym.value.trim().toUpperCase();
        const quantity = Number(cf.elements.qty.value);
        if (!symbol || !quantity) return;
        st.crypto.push({
          id: "cry" + Date.now(), symbol,
          platform: cf.elements.plat.value.trim() || "交易所",
          quantity,
          cost_twd: Number(cf.elements.cost.value || 0),
          current_price_twd: Number(cf.elements.price.value || 0)
        });
        persistAll();
        refreshActiveFinanceUI();
      };
    }
  }

  function renderFinanceInto(container, isFullPage) {
    if (!container) return;
    const m = computeMetrics();

    const netWorthBar = `
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:14px;padding:12px 14px;border:3px solid #111;background:#f8fafc;">
        <div>
          <div style="font-size:11px;color:#555;font-weight:700;">🏦 銀行總額</div>
          <div style="font-size:${isFullPage ? "19px" : "15px"};font-weight:800;margin-top:2px;">NT$ ${m.bankTotal.toLocaleString()}</div>
        </div>
        <div>
          <div style="font-size:11px;color:#555;font-weight:700;">＋ 🪙 虛擬貨幣市值</div>
          <div style="font-size:${isFullPage ? "19px" : "15px"};font-weight:800;margin-top:2px;color:#2563eb;">NT$ ${m.cryptoVal.toLocaleString()}</div>
        </div>
        <div>
          <div style="font-size:11px;color:#555;font-weight:700;">－ 💳 剩餘負債</div>
          <div style="font-size:${isFullPage ? "19px" : "15px"};font-weight:800;margin-top:2px;color:#dc2626;">NT$ ${m.debtRemTotal.toLocaleString()}</div>
        </div>
        <div style="border-left:2px solid #111;padding-left:12px;">
          <div style="font-size:11px;color:#111;font-weight:800;">＝ 🧭 預估淨資產</div>
          <div style="font-size:${isFullPage ? "20px" : "16px"};font-weight:800;margin-top:2px;color:${m.netWorth >= 0 ? "#15803d" : "#dc2626"};">NT$ ${m.netWorth.toLocaleString()}</div>
        </div>
      </div>
    `;

    const headerRight = isFullPage
      ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
           ${isLocal ? `<a href="/api/home/export.csv" class="btn-px" style="text-decoration:none;">⬇️ 匯出 CSV</a>` : ""}
           <button class="btn-px" onclick="shrinkFinanceToModal()">🗗 縮小為彈窗</button>
           <button class="btn-px dark" onclick="switchView('home')">🏠 回管家房間</button>
         </div>`
      : `<div style="display:flex;gap:6px;">
           <button class="btn-px dark" onclick="expandFinanceToPage()">⛶ 放大為完整頁面</button>
           <button class="btn-px" onclick="closeModal('homeFinanceModal')">關閉 ✕</button>
         </div>`;

    const tabClick = (t) => `selectFinanceTab('${t}', ${isFullPage ? "true" : "false"})`;

    // SAMS Editorial Muted Palette + Crisp Interactive SVG Donut Chart
    const PIE_COLORS = ["#27272a", "#5b84b1", "#5f9e86", "#d98a5f", "#8e7cc3", "#d4a84f", "#c97b84", "#6ba3a8", "#a1a1aa"];
    function buildDonutCard(cardId, title, subtitle, items) {
      const valid = items.filter(x => Number(x.val) > 0).sort((a, b) => b.val - a.val);
      const total = valid.reduce((s, x) => s + Number(x.val), 0);
      if (total <= 0) {
        return `
          <div style="background:#fff;border:1px solid #e4e2da;border-radius:16px;padding:18px 20px;box-shadow:0 8px 24px rgba(0,0,0,0.04);min-width:0;font-family:-apple-system,BlinkMacSystemFont,'PingFang TC','Noto Sans TC',sans-serif;">
            <div style="font-size:14px;font-weight:800;color:#18181b;margin-bottom:8px;">${title}</div>
            <p style="font-size:12.5px;color:#71717a;">目前尚無大於 0 的資料可繪製圖表。</p>
          </div>`;
      }

      const r = 62;
      const cx = 86;
      const cy = 86;
      const C = 2 * Math.PI * r;
      const gap = valid.length > 1 ? 3.2 : 0;
      let offset = 0;

      const slices = valid.map((item, idx) => {
        const color = PIE_COLORS[idx % PIE_COLORS.length];
        const ratio = item.val / total;
        const pct = (ratio * 100).toFixed(1);
        const segLen = Math.max(0.5, ratio * C - gap);
        const dashArray = `${segLen.toFixed(2)} ${(C - segLen).toFixed(2)}`;
        const dashOffset = (-offset).toFixed(2);
        offset += ratio * C;
        const safeLabel = String(item.label).replace(/'/g, "");
        return `
          <circle class="donut-seg" data-card="${cardId}" data-idx="${idx}"
            cx="${cx}" cy="${cy}" r="${r}" fill="none"
            stroke="${color}" stroke-width="22"
            stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}"
            transform="rotate(-90 ${cx} ${cy})"
            style="cursor:pointer;transition:opacity 0.2s, stroke-width 0.2s;"
            onmouseenter="highlightDonut('${cardId}', ${idx}, '${safeLabel}', 'NT$ ${Math.round(item.val).toLocaleString()}', '${pct}%')"
            onmouseleave="resetDonut('${cardId}', '總計', 'NT$ ${Math.round(total).toLocaleString()}', '${valid.length} 項')" />`;
      }).join("");

      const legend = valid.map((item, idx) => {
        const color = PIE_COLORS[idx % PIE_COLORS.length];
        const pct = ((item.val / total) * 100).toFixed(1);
        const safeLabel = String(item.label).replace(/'/g, "");
        return `
          <div class="donut-leg-row" data-card="${cardId}" data-idx="${idx}"
            style="padding:6px 8px;border-radius:10px;cursor:pointer;transition:background 0.15s, opacity 0.2s;"
            onmouseenter="highlightDonut('${cardId}', ${idx}, '${safeLabel}', 'NT$ ${Math.round(item.val).toLocaleString()}', '${pct}%')"
            onmouseleave="resetDonut('${cardId}', '總計', 'NT$ ${Math.round(total).toLocaleString()}', '${valid.length} 項')">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;">
              <span style="display:flex;align-items:center;gap:7px;min-width:0;">
                <span style="width:9px;height:9px;border-radius:50%;background:${color};flex-shrink:0;"></span>
                <span style="font-weight:700;color:#18181b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${item.label}</span>
              </span>
              <span style="white-space:nowrap;font-variant-numeric:tabular-nums;">
                <strong style="color:#18181b;">NT$ ${Math.round(item.val).toLocaleString()}</strong>
                <span style="color:#71717a;font-size:11.5px;margin-left:3px;">${pct}%</span>
              </span>
            </div>
            <div style="margin-top:4px;height:4px;background:#f1f0eb;border-radius:999px;overflow:hidden;">
              <div style="height:100%;width:${pct}%;background:${color};border-radius:999px;"></div>
            </div>
          </div>`;
      }).join("");

      return `
        <div style="background:#fff;border:1px solid #e4e2da;border-radius:18px;padding:18px 20px;box-shadow:0 8px 24px rgba(0,0,0,0.04);min-width:0;font-family:-apple-system,BlinkMacSystemFont,'PingFang TC','Noto Sans TC',sans-serif;">
          <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:14px;gap:8px;">
            <h4 style="font-size:15px;font-weight:800;color:#18181b;">${title}</h4>
            <span style="font-size:11px;color:#71717a;font-weight:600;">${subtitle}</span>
          </div>
          <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;">
            <div style="position:relative;width:172px;height:172px;flex-shrink:0;margin:0 auto;">
              <svg viewBox="0 0 172 172" width="172" height="172" style="display:block;filter:drop-shadow(0 4px 10px rgba(0,0,0,0.06));">
                <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#f3f2ed" stroke-width="22" />
                ${slices}
              </svg>
              <div style="position:absolute;inset:32px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;pointer-events:none;">
                <span id="${cardId}-lbl" style="font-size:10.5px;color:#71717a;font-weight:700;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">總計</span>
                <strong id="${cardId}-val" style="font-size:14px;font-weight:800;color:#18181b;margin:2px 0;font-variant-numeric:tabular-nums;">NT$ ${Math.round(total).toLocaleString()}</strong>
                <span id="${cardId}-sub" style="font-size:10.5px;color:#5b84b1;font-weight:700;">${valid.length} 項</span>
              </div>
            </div>
            <div style="flex:1 1 180px;min-width:0;display:flex;flex-direction:column;gap:2px;">${legend}</div>
          </div>
        </div>`;
    }

    window.highlightDonut = function (cardId, idx, lbl, val, sub) {
      document.querySelectorAll(`.donut-seg[data-card="${cardId}"]`).forEach(el => {
        const hit = Number(el.dataset.idx) === idx;
        el.style.opacity = hit ? "1" : "0.28";
        el.style.strokeWidth = hit ? "26" : "22";
      });
      document.querySelectorAll(`.donut-leg-row[data-card="${cardId}"]`).forEach(el => {
        const hit = Number(el.dataset.idx) === idx;
        el.style.background = hit ? "#f5f4f0" : "transparent";
        el.style.opacity = hit ? "1" : "0.55";
      });
      const l = document.getElementById(`${cardId}-lbl`);
      const v = document.getElementById(`${cardId}-val`);
      const s = document.getElementById(`${cardId}-sub`);
      if (l) l.textContent = lbl;
      if (v) v.textContent = val;
      if (s) s.textContent = sub;
    };

    window.resetDonut = function (cardId, lbl, val, sub) {
      document.querySelectorAll(`.donut-seg[data-card="${cardId}"]`).forEach(el => {
        el.style.opacity = "1";
        el.style.strokeWidth = "22";
      });
      document.querySelectorAll(`.donut-leg-row[data-card="${cardId}"]`).forEach(el => {
        el.style.background = "transparent";
        el.style.opacity = "1";
      });
      const l = document.getElementById(`${cardId}-lbl`);
      const v = document.getElementById(`${cardId}-val`);
      const s = document.getElementById(`${cardId}-sub`);
      if (l) l.textContent = lbl;
      if (v) v.textContent = val;
      if (s) s.textContent = sub;
    };

    let mainContent = "";
    if (activeTab === "pie") {
      const catSpentMap = {};
      finances.filter(f => f.type === "exp").forEach(f => {
        const c = f.category || "其他";
        catSpentMap[c] = (catSpentMap[c] || 0) + Number(f.amt || 0);
      });
      const spentItems = Object.entries(catSpentMap).map(([label, val]) => ({ label, val }));
      const budgetItems = Object.entries(st.monthly_budgets).map(([label, val]) => ({ label, val: Number(val || 0) }));
      const assetItems = [
        ...m.accs.filter(a => a.balance > 0).map(a => ({ label: a.name, val: a.balance })),
        ...(m.cryptoVal > 0 ? [{ label: "虛擬貨幣市值", val: m.cryptoVal }] : [])
      ];
      mainContent = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:18px;align-items:start;">
          ${buildDonutCard("donut-spent", "本月實際支出結構", "依記帳分類", spentItems)}
          ${buildDonutCard("donut-budget", "每月預計支出配置", "總預算佔比", budgetItems)}
          ${buildDonutCard("donut-assets", "總資產分佈", `另計負債 NT$ ${m.debtRemTotal.toLocaleString()}`, assetItems)}
        </div>
      `;
    } else if (isFullPage && activeTab === "all") {
      mainContent = `
        <div style="display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:18px;align-items:start;">
          <div style="border:2px solid #111;padding:14px;background:#fff;min-width:0;overflow:hidden;">
            <h4 style="font-size:14px;font-weight:800;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:10px;">🏦 銀行帳戶與收支記帳</h4>
            ${buildSectionHTML("ledger", m, true)}
          </div>
          <div style="display:flex;flex-direction:column;gap:16px;min-width:0;">
            <div style="border:2px solid #111;padding:14px;background:#fff;min-width:0;overflow:hidden;">
              <h4 style="font-size:14px;font-weight:800;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:10px;">📊 每月預計支出（預算控管）</h4>
              ${buildSectionHTML("budget", m, true)}
            </div>
            <div style="border:2px solid #111;padding:14px;background:#fff;min-width:0;overflow:hidden;">
              <h4 style="font-size:14px;font-weight:800;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:10px;">🔁 固定訂閱清單</h4>
              ${buildSectionHTML("subs", m, true)}
            </div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px;margin-top:18px;align-items:start;">
          <div style="border:2px solid #111;padding:14px;background:#fff;min-width:0;overflow:hidden;">
            <h4 style="font-size:14px;font-weight:800;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:10px;">💳 債務還款計劃</h4>
            ${buildSectionHTML("debts", m, true)}
          </div>
          <div style="border:2px solid #111;padding:14px;background:#fff;min-width:0;overflow:hidden;">
            <h4 style="font-size:14px;font-weight:800;border-bottom:2px solid #111;padding-bottom:6px;margin-bottom:10px;">🪙 虛擬貨幣投資組合</h4>
            ${buildSectionHTML("crypto", m, true)}
          </div>
        </div>
      `;
    } else {
      const targetTab = activeTab === "all" ? "ledger" : activeTab;
      mainContent = buildSectionHTML(targetTab, m, isFullPage);
    }

    container.innerHTML = `
      <h3 style="display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #111;padding-bottom:10px;margin-bottom:14px;gap:10px;flex-wrap:wrap;font-size:${isFullPage ? "18px" : "15px"};font-weight:800;">
        <span>💰 完整財務規劃表（淨資產 × 銀行帳戶 × 債務 × 投資）</span>
        ${headerRight}
      </h3>
      ${netWorthBar}
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:14px;flex-wrap:wrap;">
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          ${isFullPage ? `<button class="btn-px ${activeTab === "all" ? "dark" : ""}" onclick="${tabClick("all")}">📌 列表總覽</button>` : ""}
          <button class="btn-px ${activeTab === "pie" ? "dark" : ""}" onclick="${tabClick("pie")}">🥧 圓餅圖總覽</button>
          <button class="btn-px ${activeTab === "ledger" ? "dark" : ""}" onclick="${tabClick("ledger")}">🏦 銀行與記帳</button>
          <button class="btn-px ${activeTab === "budget" ? "dark" : ""}" onclick="${tabClick("budget")}">📊 每月預計支出</button>
          <button class="btn-px ${activeTab === "subs" ? "dark" : ""}" onclick="${tabClick("subs")}">🔁 固定訂閱</button>
          <button class="btn-px ${activeTab === "debts" ? "dark" : ""}" onclick="${tabClick("debts")}">💳 債務還款</button>
          <button class="btn-px ${activeTab === "crypto" ? "dark" : ""}" onclick="${tabClick("crypto")}">🪙 虛擬貨幣</button>
        </div>
        ${!isFullPage && isLocal ? `<a href="/api/home/export.csv" class="btn-px" style="text-decoration:none;">⬇️ 匯出 CSV</a>` : ""}
      </div>
      ${mainContent}
    `;

    bindForms(container);
  }

  window.selectFinanceTab = function (tab, isFull) {
    activeTab = tab;
    if (isFull) renderFinanceInto(document.getElementById("financeFullPageBody"), true);
    else renderFinanceInto(document.getElementById("homeFinanceModalBody"), false);
  };

  window.expandFinanceToPage = function () {
    activeTab = "all";
    closeModal("homeFinanceModal");
    switchView("finance");
  };

  window.shrinkFinanceToModal = function () {
    if (activeTab === "all") activeTab = "ledger";
    switchView(lastViewBeforeFinance || "hub");
    openHomeFinanceModal(activeTab);
  };

  const existingBox = document.querySelector("#homeFinanceModal .modal-box");
  if (existingBox) existingBox.style.maxWidth = "860px";

  const hubBtn = document.getElementById("openFinPlannerBtn");
  if (hubBtn) {
    hubBtn.textContent = "📊 完整財務規劃表（可放大全頁）";
  }

  window.openHomeFinanceModal = function (tab) {
    if (tab && tab !== "all") activeTab = tab;
    else if (activeTab === "all") activeTab = "ledger";
    renderFinanceInto(document.getElementById("homeFinanceModalBody"), false);
    openModal("homeFinanceModal");
  };

  window.finUpdateAccInit = function (aid, val) {
    const a = st.accounts.find(x => x.id === aid);
    if (a) a.initial_balance = Number(val) || 0;
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finDeleteItem = function (fid) {
    finances = finances.filter(x => x.id !== fid);
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finUpdateBudget = function (cat, val) {
    st.monthly_budgets[cat] = Math.max(0, Number(val) || 0);
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finChargeSub = function (sid) {
    const s = st.subscriptions.find(x => x.id === sid);
    if (!s) return;
    finances.unshift({ id: "f" + Date.now(), type: "exp", category: "訂閱項目", account: s.account || defaultAccount("exp", st.accounts), title: `[訂閱] ${s.name}`, amt: Number(s.amt), date: todayISO() });
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finDelSub = function (sid) {
    st.subscriptions = st.subscriptions.filter(x => x.id !== sid);
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finPayDebt = function (did) {
    const d = st.debts.find(x => x.id === did);
    if (!d) return;
    const payAmt = Math.min(Number(d.remaining || 0), Number(d.monthly_payment || 0) || Number(d.remaining || 0));
    if (payAmt <= 0) return;
    d.remaining = Math.max(0, Number(d.remaining || 0) - payAmt);
    finances.unshift({ id: "f" + Date.now(), type: "exp", category: "債務還款", account: d.account || defaultAccount("inc", st.accounts), title: `[還款] ${d.name}`, amt: payAmt, date: todayISO() });
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finDelDebt = function (did) {
    st.debts = st.debts.filter(x => x.id !== did);
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finUpdateCrypto = function (cid, val) {
    const c = st.crypto.find(x => x.id === cid);
    if (c) c.current_price_twd = Math.max(0, Number(val) || 0);
    persistAll();
    refreshActiveFinanceUI();
  };
  window.finDelCrypto = function (cid) {
    st.crypto = st.crypto.filter(x => x.id !== cid);
    persistAll();
    refreshActiveFinanceUI();
  };

  ensureFullPageShell();
  normalizeFinances();
  fetch("/api/state", { cache: "no-store" })
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (!data) return;
      isLocal = true;
      if (Array.isArray(data.accounts)) st.accounts = data.accounts;
      if (data.monthly_budgets) st.monthly_budgets = data.monthly_budgets;
      if (Array.isArray(data.subscriptions)) st.subscriptions = data.subscriptions;
      if (Array.isArray(data.debts)) st.debts = data.debts;
      if (Array.isArray(data.crypto)) st.crypto = data.crypto;
      if (Array.isArray(data.categories)) st.categories = data.categories;
      stSaver.track(ownState());
    })
    .catch(() => {});
})();
