/*
 * Cosmos OS「🔑 連線與金鑰中心」（connections-ext.js）
 * - 統一管理所有 AI 引擎與服務登入／API Key：Claude Code / Gemini / Codex / OpenRouter・9router / Antigravity / AlleyVerse (Firebase)
 * - 僅寫入本機 .env（chmod 600、已 gitignore），不讀回明文金鑰、不存瀏覽器 localStorage
 */
(function () {
  let connData = null;

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function injectStyles() {
    if (document.getElementById("cosmosConnExtStyle")) return;
    const style = document.createElement("style");
    style.id = "cosmosConnExtStyle";
    style.textContent = `
      .conn-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 10px; }
      @media (max-width: 780px) { .conn-grid { grid-template-columns: 1fr; } }
      .conn-card {
        border: 2px solid #18181b; border-radius: 12px; padding: 12px 14px; background: #fbfaf7;
        display: flex; flex-direction: column; gap: 8px;
      }
      .conn-card.ready { background: #fff; border-color: #18181b; }
      .conn-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
      .conn-title { font-size: 13px; font-weight: 800; color: #18181b; }
      .conn-badge {
        font-size: 10.5px; font-weight: 800; padding: 2px 7px; border-radius: 999px;
        background: #f4f4f5; color: #52525b; white-space: nowrap;
      }
      .conn-badge.ok { background: #dcfce7; color: #166534; }
      .conn-badge.warn { background: #fef9c3; color: #854d0e; }
      .conn-row { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
      .conn-inp, .conn-sel {
        flex: 1; min-width: 140px; border: 1.5px solid #27272a; border-radius: 7px;
        padding: 5px 8px; font-size: 11.5px; font-family: ui-monospace, Menlo, monospace; background: #fff;
      }
      .conn-meta { font-size: 11px; color: #52525b; line-height: 1.45; }
      .conn-feedback {
        font-size: 11px; font-weight: 700; padding: 5px 8px; border-radius: 7px;
        background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; display: none;
      }
      .conn-feedback.show { display: block; }
      .conn-feedback.err { background: #fef2f2; color: #991b1b; border-color: #fecaca; }
    `;
    document.head.appendChild(style);
  }

  function mountShell() {
    injectStyles();
    if (!document.getElementById("connectionsModal")) {
      const m = document.createElement("div");
      m.className = "modal-backdrop";
      m.id = "connectionsModal";
      m.innerHTML = `<div class="modal-box" style="max-width:860px;max-height:88vh;overflow-y:auto;" id="connectionsModalBody"></div>`;
      m.addEventListener("click", (e) => { if (e.target === m) m.classList.remove("open"); });
      document.body.appendChild(m);
    }

    const navRight = document.querySelector(".nav-right");
    if (navRight && !document.getElementById("openConnHubBtn")) {
      const btn = document.createElement("button");
      btn.id = "openConnHubBtn";
      btn.className = "ghost-btn";
      btn.textContent = "🔑 連線與金鑰";
      btn.title = "統一登入 Claude / Codex / Firebase 或輸入 Gemini / OpenRouter API Key";
      btn.onclick = () => window.openConnectionsModal();
      navRight.insertBefore(btn, navRight.firstChild);
    }
  }

  function showCardFeedback(id, msg, isErr) {
    const el = document.getElementById(`connFb_${id}`);
    if (!el) return;
    el.textContent = msg;
    el.className = "conn-feedback show" + (isErr ? " err" : "");
  }

  async function refreshEngineBadgesEverywhere() {
    if (typeof window.refreshEngineMenuStatus === "function") {
      await window.refreshEngineMenuStatus();
    }
    if (typeof window.refreshEnvSidebar === "function") window.refreshEnvSidebar();
  }

  function renderModal() {
    const body = document.getElementById("connectionsModalBody");
    if (!body) return;
    const p = (connData && connData.providers) || {};
    const cl = p.claude || {};
    const gm = p.gemini || {};
    const cx = p.codex || {};
    const or = p.openrouter || {};
    const ag = p.antigravity || {};
    const av = p.alleyverse || {};
    const th = p.threads || {};
    const ig = p.instagram || {};
    const ih = p.image_host || {};

    const gemModels = ["gemini-4-neon", "gemini-4-hydrogen", "gemini-2.5-pro", "gemini-2.5-flash"];
    if (gm.model_pro && !gemModels.includes(gm.model_pro)) gemModels.unshift(gm.model_pro);

    body.innerHTML = `
      <h3>
        <span>🔑 AI 引擎與服務連線中心（統一登入 / API 串接）</span>
        <div style="display:flex;gap:6px;">
          <button class="btn-px" onclick="refreshConnectionsModal()">↻ 重新檢查</button>
          <button class="btn-px" onclick="closeModal('connectionsModal')">關閉 ✕</button>
        </div>
      </h3>
      <p style="font-size:11.5px;color:#52525b;line-height:1.5;margin-bottom:8px;">
        🔒 所有 API Key 只寫入你本機專案的 <code>.env</code>（權限 <code>600</code>、已列入 <code>.gitignore</code>），絕不進瀏覽器快取、絕不上傳 GitHub。存檔後立即生效，免重啟伺服器。
      </p>

      <div class="conn-grid">
        <!-- 1. GEMINI -->
        <div class="conn-card ${gm.ready ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">✨ Gemini / Google AI Studio</div>
              <div class="conn-meta">${esc(gm.status_label || "")}</div>
            </div>
            <span class="conn-badge ${gm.ready ? "ok" : "warn"}">${gm.ready ? "已連線" : "需設定"}</span>
          </div>
          <div class="conn-row">
            <input id="inpGeminiKey" type="password" class="conn-inp" placeholder="${gm.api_configured ? `已設定 (${esc(gm.api_masked)})，輸入新 Key 可覆蓋` : "貼上 GEMINI_API_KEY (AIza...)"}" autocomplete="off" />
          </div>
          <div class="conn-row">
            <select id="selGeminiModel" class="conn-sel">
              ${gemModels.map(m => `<option value="${esc(m)}" ${gm.model_pro === m ? "selected" : ""}>主模型：${esc(m)}</option>`).join("")}
            </select>
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" class="btn-px" style="text-decoration:none;font-size:10.5px;">↗ 取得 Key</a>
          </div>
          <div class="conn-row">
            ${gm.can_launch_login ? `<button class="btn-px dark" style="font-size:11px;" onclick="launchConnLogin('gemini')">🔐 啟動 gemini login</button>` : ""}
            <button class="btn-px ${gm.can_launch_login ? "" : "dark"}" style="font-size:11px;" onclick="saveConnEnv('gemini')">💾 存 Key</button>
            <button class="btn-px" style="font-size:11px;" onclick="testConnProvider('gemini')">🧪 測試連線</button>
            ${gm.api_configured ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('gemini','GEMINI_API_KEY')">✕ 清除</button>` : ""}
          </div>
          <div id="connFb_gemini" class="conn-feedback"></div>
        </div>

        <!-- 2. CLAUDE CODE -->
        <div class="conn-card ${cl.ready ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">🟣 Claude Code / Anthropic</div>
              <div class="conn-meta">${esc(cl.status_label || "")}</div>
            </div>
            <span class="conn-badge ${cl.ready ? "ok" : "warn"}">${cl.ready ? "已就緒" : "未就緒"}</span>
          </div>
          <div class="conn-meta">本機已裝 CLI 可直接走 Max 訂閱額度（免額外付 API 費）；若給朋友或無 CLI 環境用，也可填下方 API Key。</div>
          <div class="conn-row">
            <input id="inpAnthropicKey" type="password" class="conn-inp" placeholder="${cl.api_configured ? `API Key 已設 (${esc(cl.api_masked)})` : "選填：ANTHROPIC_API_KEY (sk-ant-...)"}" autocomplete="off" />
          </div>
          <div class="conn-row">
            ${cl.can_launch_login ? `<button class="btn-px dark" style="font-size:11px;" onclick="launchConnLogin('claude')">🔐 啟動 claude login</button>` : ""}
            <button class="btn-px" style="font-size:11px;" onclick="saveConnEnv('claude')">💾 存 Key</button>
            <button class="btn-px" style="font-size:11px;" onclick="testConnProvider('claude')">🧪 測試</button>
          </div>
          <div id="connFb_claude" class="conn-feedback"></div>
        </div>

        <!-- 3. CODEX / OPENAI -->
        <div class="conn-card ${cx.ready ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">🟢 Codex / OpenAI</div>
              <div class="conn-meta">${esc(cx.status_label || "")}</div>
            </div>
            <span class="conn-badge ${cx.ready ? "ok" : "warn"}">${cx.ready ? "已就緒" : "未就緒"}</span>
          </div>
          <div class="conn-row">
            <input id="inpOpenaiKey" type="password" class="conn-inp" placeholder="${cx.api_configured ? `API Key 已設 (${esc(cx.api_masked)})` : "選填：OPENAI_API_KEY (sk-...)"}" autocomplete="off" />
          </div>
          <div class="conn-row">
            ${cx.can_launch_login ? `<button class="btn-px dark" style="font-size:11px;" onclick="launchConnLogin('codex')">🔐 啟動 codex login</button>` : ""}
            <button class="btn-px" style="font-size:11px;" onclick="saveConnEnv('codex')">💾 存 Key</button>
            <button class="btn-px" style="font-size:11px;" onclick="testConnProvider('codex')">🧪 測試</button>
          </div>
          <div id="connFb_codex" class="conn-feedback"></div>
        </div>

        <!-- 4. OPENROUTER / 9ROUTER -->
        <div class="conn-card ${or.ready ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">🔀 OpenRouter / 本機 9router</div>
              <div class="conn-meta">${esc(or.status_label || "")}</div>
            </div>
            <span class="conn-badge ${or.ready ? "ok" : ""}">${or.ready ? "已設定" : "選配"}</span>
          </div>
          <div class="conn-row">
            <input id="inpOrUrl" type="text" class="conn-inp" value="${esc(or.base_url || "https://openrouter.ai/api/v1")}" placeholder="Base URL" />
            <button class="btn-px" style="font-size:10px;" onclick="document.getElementById('inpOrUrl').value='http://localhost:20128/v1'">套用 9router</button>
          </div>
          <div class="conn-row">
            <input id="inpOrModel" type="text" class="conn-inp" value="${esc(or.model || "google/gemini-2.5-pro")}" placeholder="模型名稱（例：google/gemini-2.5-pro）" />
          </div>
          <div class="conn-row">
            <input id="inpOrKey" type="password" class="conn-inp" placeholder="${or.api_configured ? `Key 已設 (${esc(or.api_masked)})` : "貼上 OPENROUTER_API_KEY"}" autocomplete="off" />
          </div>
          <div class="conn-row">
            <button class="btn-px dark" style="font-size:11px;" onclick="saveConnEnv('openrouter')">💾 儲存閘道</button>
            <button class="btn-px" style="font-size:11px;" onclick="testConnProvider('openrouter')">🧪 測試連線</button>
          </div>
          <div id="connFb_openrouter" class="conn-feedback"></div>
        </div>

        <!-- 5. ANTIGRAVITY -->
        <div class="conn-card ${ag.installed ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">🚀 Antigravity（桌面 AI 代理）</div>
              <div class="conn-meta">${esc(ag.status_label || "")}</div>
            </div>
            <span class="conn-badge ${ag.installed ? "ok" : ""}">${ag.installed ? "已同步" : "未偵測"}</span>
          </div>
          <div class="conn-meta">${esc(ag.note || "")}</div>
          <div class="conn-meta">
            共用規則 <code>AGENTS.md</code>：${ag.rules_synced ? "✅ 已對齊" : "⚪ 未連結"} ｜
            交接 Hook：${ag.hooks_enabled ? "✅ 已啟用" : "⚪ 未啟用"}
          </div>
        </div>

        <!-- 6. ALLEYVERSE (OWNER DIRECT FREE / PRO SUBSCRIPTION UNLOCK) -->
        <div class="conn-card ${(av.mode === "owner_direct" ? (av.enabled && av.auth_ready) : av.unlocked) ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">🔗 AlleyVerse 雲端橋接</div>
              <div class="conn-meta">${esc(av.status_label || "")}</div>
            </div>
            <span class="conn-badge ${(av.mode === "owner_direct" ? (av.enabled && av.auth_ready) : av.unlocked) ? "ok" : "warn"}">
              ${av.mode === "owner_direct"
                ? (av.auth_ready ? "已連線" : "需登入")
                : (av.unlocked ? `💎 ${esc(String(av.plan || "pro").toUpperCase())} 已解鎖` : "🔒 訂閱解鎖")}
            </span>
          </div>
          ${av.mode === "owner_direct" ? `
            <div class="conn-meta">
              工作區：<code>${esc(av.workspace_id || "未設定")}</code> ｜
              已同步客戶：<strong>${av.clients_count || 0}</strong> 家
              ${av.synced_at ? `｜上次同步：${esc(av.synced_at)}` : ""}
            </div>
            <div class="conn-row">
              ${av.can_launch_login ? `<button class="btn-px dark" style="font-size:11px;" onclick="launchConnLogin('firebase')">🔐 啟動 firebase login</button>` : `<span class="conn-meta">（本機未安裝 firebase CLI）</span>`}
              ${av.enabled ? `<button class="btn-px" style="font-size:11px;" onclick="testConnProvider('alleyverse')">🧪 測試並同步</button>` : ""}
            </div>
          ` : `
            <div class="conn-meta" style="line-height:1.5;">
              雙向同步 AlleyVerse 客戶與任務進 HUB、SOP-04 完稿一鍵推雲端內容看板（由 AlleyVerse 雲端伺服器驗證訂閱）。
              ${av.unlocked ? `<br/>工作區：<strong>${esc(av.workspace_name || av.workspace_id || "已連線")}</strong>${av.expires_at ? ` ｜到期日：${esc(String(av.expires_at).slice(0, 10))}` : " ｜不限期"}` : ""}
            </div>
            <div class="conn-row">
              <input id="inpAvBridgeToken" type="password" class="conn-inp" placeholder="${av.token_configured ? `已設定金鑰 (${esc(av.token_masked)})，輸入新值覆蓋` : "貼上 AlleyVerse Pro 專屬連線金鑰 (avk_...)"}" autocomplete="off" />
            </div>
            <div class="conn-row">
              <button class="btn-px dark" style="font-size:11px;" onclick="saveAndVerifyAlleyverseToken()">🔓 儲存並驗證解鎖</button>
              <a href="${esc(av.subscribe_url || "https://alleyverse.com")}" target="_blank" rel="noopener" class="btn-px" style="text-decoration:none;font-size:11px;">✨ 訂閱解鎖 Pro</a>
              ${av.unlocked ? `<button class="btn-px" style="font-size:11px;" onclick="testConnProvider('alleyverse')">🧪 立即同步</button>` : ""}
              ${av.token_configured ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('alleyverse','ALLEYVERSE_BRIDGE_TOKEN')">✕ 清除</button>` : ""}
            </div>
          `}
          <div id="connFb_alleyverse" class="conn-feedback"></div>
        </div>

        <!-- 7. THREADS OFFICIAL API -->
        <div class="conn-card ${th.ready ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">🧵 Threads 官方直發 API</div>
              <div class="conn-meta">${esc(th.status_label || "")}</div>
            </div>
            <span class="conn-badge ${th.ready ? "ok" : "warn"}">${th.ready ? "已就緒" : "待設定"}</span>
          </div>
          <div class="conn-row">
            <input id="inpThreadsUid" type="text" class="conn-inp" value="${esc(th.user_id && th.user_id !== "me" ? th.user_id : "")}" placeholder="THREADS_USER_ID（留空預設 me）" />
          </div>
          <div class="conn-row">
            <input id="inpThreadsToken" type="password" class="conn-inp" placeholder="${th.api_configured ? `Token 已設 (${esc(th.api_masked)})，輸入新值覆蓋` : "貼上長效 THREADS_ACCESS_TOKEN"}" autocomplete="off" />
          </div>
          <div class="conn-meta" style="font-size:10.5px;">權限需求：<code>threads_basic</code>、<code>threads_content_publish</code>、<code>threads_manage_insights</code></div>
          <div class="conn-row">
            <button class="btn-px dark" style="font-size:11px;" onclick="saveConnEnv('threads')">💾 儲存</button>
            <button class="btn-px" style="font-size:11px;" onclick="testConnProvider('threads')">🧪 測試連線</button>
            <a href="https://developers.facebook.com/apps/" target="_blank" rel="noopener" class="btn-px" style="text-decoration:none;font-size:10.5px;">↗ Meta 開發者後台</a>
            ${th.api_configured ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('threads','THREADS_ACCESS_TOKEN')">✕ 清除</button>` : ""}
          </div>
          <div id="connFb_threads" class="conn-feedback"></div>
        </div>

        <!-- 8. INSTAGRAM GRAPH API -->
        <div class="conn-card ${ig.ready ? "ready" : ""}">
          <div class="conn-head">
            <div>
              <div class="conn-title">📸 Instagram 官方 Graph API</div>
              <div class="conn-meta">${esc(ig.status_label || "")}</div>
            </div>
            <span class="conn-badge ${ig.ready ? "ok" : "warn"}">${ig.ready ? "已就緒" : "待設定"}</span>
          </div>
          <div class="conn-row">
            <input id="inpIgAccountId" type="text" class="conn-inp" value="${esc(ig.account_id || "")}" placeholder="IG_BUSINESS_ACCOUNT_ID（專業帳號數字 ID）" />
          </div>
          <div class="conn-row">
            <input id="inpMetaToken" type="password" class="conn-inp" placeholder="${ig.api_configured ? `Token 已設 (${esc(ig.api_masked)})，輸入新值覆蓋` : "貼上長效 META_ACCESS_TOKEN"}" autocomplete="off" />
          </div>
          <div class="conn-meta" style="font-size:10.5px;">權限需求：<code>instagram_basic</code>、<code>instagram_content_publish</code>、<code>instagram_manage_insights</code></div>
          <div class="conn-row">
            <button class="btn-px dark" style="font-size:11px;" onclick="saveConnEnv('instagram')">💾 儲存</button>
            <button class="btn-px" style="font-size:11px;" onclick="testConnProvider('instagram')">🧪 測試連線</button>
            ${ig.api_configured ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('instagram','META_ACCESS_TOKEN')">✕ 清除</button>` : ""}
          </div>
          <div id="connFb_instagram" class="conn-feedback"></div>
        </div>

        <!-- 9. PUBLIC IMAGE HOST (FOR IG / THREADS / CANVA EXPORTS) -->
        <div class="conn-card ${ih.ready ? "ready" : ""}" style="grid-column:1 / -1;">
          <div class="conn-head">
            <div>
              <div class="conn-title">🖼️ 公開 HTTPS 圖床（本機圖片／Canva 匯出自動轉連結）</div>
              <div class="conn-meta">${esc(ih.status_label || "")}</div>
            </div>
            <span class="conn-badge ${ih.ready ? "ok" : "warn"}">${ih.ready ? `使用 ${esc(ih.active_provider)}` : "選配"}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px;">
            <div>
              <div class="conn-meta" style="font-size:10.5px;margin-bottom:4px;"><strong>方案 A（最快 1 格）</strong>：imgbb 免費 API Key</div>
              <input id="inpImgbbKey" type="password" class="conn-inp" placeholder="${ih.imgbb_configured ? `imgbb 已設 (${esc(ih.imgbb_masked)})` : "貼上 IMGBB_API_KEY"}" autocomplete="off" />
            </div>
            <div>
              <div class="conn-meta" style="font-size:10.5px;margin-bottom:4px;"><strong>方案 B（品牌推薦）</strong>：Cloudinary Unsigned</div>
              <div style="display:flex;gap:5px;">
                <input id="inpCloudName" type="text" class="conn-inp" value="${esc(ih.cloud_name || "")}" placeholder="Cloud Name" />
                <input id="inpCloudPreset" type="text" class="conn-inp" value="${esc(ih.upload_preset || "")}" placeholder="Upload Preset" />
              </div>
            </div>
            <div>
              <div class="conn-meta" style="font-size:10.5px;margin-bottom:4px;"><strong>方案 C（自建 R2 / n8n）</strong>：HTTPS Webhook</div>
              <input id="inpImgWebhook" type="password" class="conn-inp" placeholder="${ih.webhook_configured ? `Webhook 已設 (${esc(ih.webhook_masked)})` : "https://your-worker.example.com/upload"}" autocomplete="off" />
            </div>
          </div>
          <div class="conn-row">
            <button class="btn-px dark" style="font-size:11px;" onclick="saveConnEnv('image_host')">💾 儲存圖床設定</button>
            <a href="https://api.imgbb.com/" target="_blank" rel="noopener" class="btn-px" style="text-decoration:none;font-size:10.5px;">↗ 免費領 imgbb Key</a>
            <a href="https://cloudinary.com/users/register_free" target="_blank" rel="noopener" class="btn-px" style="text-decoration:none;font-size:10.5px;">↗ Cloudinary 免費帳號</a>
            ${ih.imgbb_configured ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('image_host','IMGBB_API_KEY')">✕ 清除 imgbb</button>` : ""}
            ${ih.cloud_name ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('image_host','CLOUDINARY_CLOUD_NAME')">✕ 清除 Cloudinary</button>` : ""}
            ${ih.webhook_configured ? `<button class="btn-px" style="font-size:11px;" onclick="clearConnKey('image_host','IMAGE_UPLOAD_WEBHOOK_URL')">✕ 清除 Webhook</button>` : ""}
          </div>
          <div id="connFb_image_host" class="conn-feedback"></div>
        </div>
      </div>
    `;
  }

  window.saveConnEnv = async function (provider) {
    const env = {};
    if (provider === "gemini") {
      const k = (document.getElementById("inpGeminiKey")?.value || "").trim();
      const m = (document.getElementById("selGeminiModel")?.value || "").trim();
      if (k) env.GEMINI_API_KEY = k;
      if (m) env.GEMINI_MODEL_PRO = m;
    } else if (provider === "claude") {
      const k = (document.getElementById("inpAnthropicKey")?.value || "").trim();
      if (k) env.ANTHROPIC_API_KEY = k;
    } else if (provider === "codex") {
      const k = (document.getElementById("inpOpenaiKey")?.value || "").trim();
      if (k) env.OPENAI_API_KEY = k;
    } else if (provider === "openrouter") {
      const u = (document.getElementById("inpOrUrl")?.value || "").trim();
      const m = (document.getElementById("inpOrModel")?.value || "").trim();
      const k = (document.getElementById("inpOrKey")?.value || "").trim();
      if (u) env.OPENROUTER_BASE_URL = u;
      if (m) env.OPENROUTER_MODEL = m;
      if (k) env.OPENROUTER_API_KEY = k;
    } else if (provider === "threads") {
      const u = (document.getElementById("inpThreadsUid")?.value || "").trim();
      const t = (document.getElementById("inpThreadsToken")?.value || "").trim();
      if (u) env.THREADS_USER_ID = u;
      if (t) env.THREADS_ACCESS_TOKEN = t;
    } else if (provider === "instagram") {
      const id = (document.getElementById("inpIgAccountId")?.value || "").trim();
      const t = (document.getElementById("inpMetaToken")?.value || "").trim();
      if (id) env.IG_BUSINESS_ACCOUNT_ID = id;
      if (t) env.META_ACCESS_TOKEN = t;
    } else if (provider === "image_host") {
      const k = (document.getElementById("inpImgbbKey")?.value || "").trim();
      const cn = (document.getElementById("inpCloudName")?.value || "").trim();
      const cp = (document.getElementById("inpCloudPreset")?.value || "").trim();
      const wh = (document.getElementById("inpImgWebhook")?.value || "").trim();
      if (k) env.IMGBB_API_KEY = k;
      if (cn) env.CLOUDINARY_CLOUD_NAME = cn;
      if (cp) env.CLOUDINARY_UPLOAD_PRESET = cp;
      if (wh) env.IMAGE_UPLOAD_WEBHOOK_URL = wh;
    } else if (provider === "alleyverse") {
      const tok = (document.getElementById("inpAvBridgeToken")?.value || "").trim();
      if (tok) env.ALLEYVERSE_BRIDGE_TOKEN = tok;
    }
    if (Object.keys(env).length === 0) {
      showCardFeedback(provider, "請先輸入要儲存的金鑰或設定值。", true);
      return;
    }
    try {
      const r = await fetch("/api/connections/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ env })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        connData = d.status;
        renderModal();
        showCardFeedback(provider, `✅ 已安全儲存至本機 .env（${(d.saved_keys || []).join(", ")}）並立即生效！`, false);
        refreshEngineBadgesEverywhere();
        if (typeof window.refreshPublishView === "function" && document.getElementById("view-publish")?.classList.contains("active")) {
          window.refreshPublishView();
        }
      } else {
        showCardFeedback(provider, `❌ 儲存失敗：${d.error || "未知錯誤"}`, true);
      }
    } catch (e) {
      showCardFeedback(provider, "❌ 無法連線本機伺服器。", true);
    }
  };

  window.clearConnKey = async function (provider, keyName) {
    if (!confirm(`確定要從本機 .env 清除 ${keyName} 嗎？`)) return;
    try {
      const r = await fetch("/api/connections/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ env: { [keyName]: "" } })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        connData = d.status;
        renderModal();
        showCardFeedback(provider, `✅ 已清除 ${keyName}。`, false);
        refreshEngineBadgesEverywhere();
        if (typeof window.refreshPublishView === "function" && document.getElementById("view-publish")?.classList.contains("active")) {
          window.refreshPublishView();
        }
        if (typeof window.refreshAlleyverseHubState === "function") {
          window.refreshAlleyverseHubState();
        }
      }
    } catch (e) {}
  };

  window.saveAndVerifyAlleyverseToken = async function () {
    const tok = (document.getElementById("inpAvBridgeToken")?.value || "").trim();
    if (tok) {
      await window.saveConnEnv("alleyverse");
    }
    await window.testConnProvider("alleyverse");
    if (typeof window.refreshAlleyverseHubState === "function") {
      window.refreshAlleyverseHubState();
    }
  };

  window.launchConnLogin = async function (provider) {
    const cardKey = provider === "firebase" ? "alleyverse" : provider;
    showCardFeedback(cardKey, "⏳ 正在開啟終端機登入流程...", false);
    try {
      const r = await fetch("/api/connections/launch-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        showCardFeedback(cardKey, `🔐 ${d.message}`, false);
      } else {
        showCardFeedback(cardKey, `❌ ${d.error || "無法啟動登入"}`, true);
      }
    } catch (e) {
      showCardFeedback(cardKey, "❌ 無法連線本機伺服器。", true);
    }
  };

  window.testConnProvider = async function (provider) {
    showCardFeedback(provider, "🧪 測試連線中...", false);
    try {
      const r = await fetch("/api/connections/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider })
      });
      const d = await r.json();
      if (r.ok && d.ok) {
        showCardFeedback(provider, d.message, false);
        await refreshConnectionsModal(true);
        refreshEngineBadgesEverywhere();
      } else {
        showCardFeedback(provider, `❌ ${d.error || "測試失敗"}`, true);
      }
    } catch (e) {
      showCardFeedback(provider, "❌ 測試連線請求失敗。", true);
    }
  };

  function renderNotice(title, detail, canRetry) {
    const body = document.getElementById("connectionsModalBody");
    if (!body) return;
    body.innerHTML = `
      <h3>
        <span>🔑 連線與金鑰中心</span>
        <button type="button" class="btn-px" onclick="closeModal('connectionsModal')">關閉 ✕</button>
      </h3>
      <div role="status" style="padding:18px 4px;font-size:13px;line-height:1.7;">
        <strong style="font-size:15px;">${title}</strong>
        <p style="margin:6px 0 14px;">${detail}</p>
        ${canRetry ? `<button type="button" class="btn-px dark" onclick="openConnectionsModal()">重新連線</button>` : ""}
      </div>`;
  }

  window.refreshConnectionsModal = async function (keepFeedback) {
    try {
      const r = await fetch("/api/connections", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      connData = await r.json();
      if (!keepFeedback) renderModal();
    } catch (e) {
      if (keepFeedback) return;
      if (e instanceof TypeError) {
        renderNotice("連不到本機主控台", `這個網址（${location.host}）的主控台已經關閉。請在專案資料夾執行 <code>python3 start.py</code>，再按重新連線。已儲存的金鑰不會受影響。`, true);
      } else {
        renderNotice("連線設定讀取失敗", "主控台有回應，但讀不到連線資料。請重新啟動主控台後再試一次。已儲存的金鑰不會受影響。", true);
      }
    }
  };

  window.openConnectionsModal = async function () {
    mountShell();
    if (!connData) renderNotice("讀取中…", "正在檢查各項連線狀態。", false);
    if (typeof openModal === "function") openModal("connectionsModal");
    await window.refreshConnectionsModal(false);
  };

  mountShell();
})();
