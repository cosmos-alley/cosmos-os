/*
 * Cosmos OS 真實執行串接模組（runner-ext.js）
 * - 讀取 /api/config：動態套用公司名稱、模組開關（Core vs Home）與本機引擎就緒燈號
 * - 攔截 01 OFFICE 底部 8-bit 派工表單，真實呼叫 POST /api/dispatch 啟動本機 AI 執行（不再假 35%）
 * - 執行期間自動每 2.5 秒輪詢 /api/runs 與 /api/state，完成後自動更新跑馬燈、Token 統計與左上角拍板白板
 * - 支援 Skills 總表即時搜尋與精準帶入 skill_id，以及「⚡ 執行紀錄」檢視／中途取消功能
 */
(function () {
  const Bus = window.CosmosBus;
  const Poller = window.CosmosPoller;
  let publicCfg = null;
  let isLocalRunner = false;
  let pendingSkillId = "";
  let pendingSkillName = "";
  let recentRuns = [];

  const esc = (window.CosmosCore && window.CosmosCore.esc) || function (str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };
  const escJs = (window.CosmosCore && window.CosmosCore.escJs) || esc;

  let cachedEnginesStatus = {};

  function renderEngineMenuBadges(engs) {
    if (engs && typeof engs === "object") cachedEnginesStatus = engs;
    const statusMap = cachedEnginesStatus || {};
    const runningEngines = new Set(
      (recentRuns || [])
        .filter(r => r && r.status === "running")
        .map(r => String(r.engine_actual || "").toLowerCase())
    );

    const curAid = typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "cosmo";
    const curAgent = typeof OFFICE_AGENTS !== "undefined" ? OFFICE_AGENTS[curAid] : null;
    const shortEngineName = (raw) => {
      const low = String(raw || "").toLowerCase();
      if (low.includes("claude")) return "Claude";
      if (low.includes("codex")) return "Codex";
      if (low.includes("gemini")) return "Gemini";
      return "總長分流";
    };

    document.querySelectorAll("#engineMenu .engine-opt").forEach(btn => {
      const eid = btn.dataset.engine;
      const sm = btn.querySelector("small");
      if (!eid || !sm) return;
      if (eid === "auto") {
        const pref = curAgent ? shortEngineName(curAgent.engine) : "總長分流";
        sm.textContent = runningEngines.size > 0 ? `⚡ 執行中 (${runningEngines.size})` : (pref === "總長分流" ? "總長分流" : `→ ${pref}`);
        sm.style.color = runningEngines.size > 0 ? "#15803d" : "";
        return;
      }
      const info = statusMap[eid];
      if (!info) return;
      if (runningEngines.has(eid)) {
        sm.textContent = "⚡ 執行中";
        sm.style.color = "#15803d";
      } else if (info.ready) {
        sm.textContent = (eid === "gemini" && info.mode === "cli") ? "🟢 OAuth就緒" : "🟢 就緒";
        sm.style.color = "#15803d";
      } else {
        sm.textContent = eid === "gemini" ? "🟡 需登入/Key" : "⚪ 未裝";
        sm.style.color = eid === "gemini" ? "#a16207" : "#71717a";
      }
    });
  }

  window.refreshEngineMenuStatus = async function () {
    if (Poller) {
      await Poller.refreshEngines();
      return;
    }
    try {
      const r = await fetch("/api/engines", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        if (d && d.engines) renderEngineMenuBadges(d.engines);
      }
    } catch (e) {}
  };

  function applyPublicConfig(cfg) {
    if (!cfg) return;
    publicCfg = cfg;

    // 1. Dynamic branding (so friend / GitHub users see their own company name & owner name)
    if (cfg.company_name) {
      document.title = `${cfg.company_name} · Control Center`;
      const tagEl = document.querySelector(".sams-tag");
      if (tagEl) tagEl.textContent = cfg.company_name;
    }
    if (cfg.owner_name) {
      const heroH2 = document.querySelector(".hub-hero h2");
      if (heroH2) heroH2.textContent = `早安，${cfg.owner_name}！先看今日全局再進場`;
    }

    // 2. Module toggles (Core Office vs optional Home/Calendar)
    const mods = cfg.modules || {};
    if (mods.home === false) {
      document.querySelectorAll('.nav-tab[data-view="home"]').forEach(el => (el.style.display = "none"));
      document.querySelectorAll('.portal-card[onclick*="home"]').forEach(el => (el.style.display = "none"));
      document.querySelectorAll('#todoScope option[value="home"], #todoFilters [data-f="home"]').forEach(el => (el.style.display = "none"));
    }
    if (mods.calendar === false) {
      document.querySelectorAll('.nav-tab[data-view="calendar"]').forEach(el => (el.style.display = "none"));
    }

    // 3. Real engine readiness badges on #engineMenu
    renderEngineMenuBadges(cfg.engines_status || {});
  }

  function routeTargetAgent(text) {
    if (typeof activeSpeakerId !== "undefined" && activeSpeakerId !== "cosmo") {
      return activeSpeakerId;
    }
    const low = text.toLowerCase();
    if (low.includes("影片") || low.includes("短影音") || low.includes("youtube") || low.includes("字幕") || low.includes("音樂") || low.includes("剪輯") || low.includes("nova")) return "nova";
    if (low.includes("視覺") || low.includes("海報") || low.includes("生圖") || low.includes("簡報") || low.includes("deck") || low.includes("ppt") || low.includes("圖卡") || low.includes("aura")) return "aura";
    if (low.includes("策略") || low.includes("定位") || low.includes("目標") || low.includes("篩選") || low.includes("文章整理") || low.includes("polaris")) return "polaris";
    if (low.includes("競品") || low.includes("輿情") || low.includes("情報") || low.includes("seo") || low.includes("受眾") || low.includes("orion")) return "orion";
    if (low.includes("程式") || low.includes("bug") || low.includes("銷售頁") || low.includes("資安") || low.includes("測試") || low.includes("landing") || low.includes("atlas")) return "atlas";
    if (low.includes("數據") || low.includes("報表") || low.includes("復盤") || low.includes("中位數") || low.includes("去ai") || low.includes("查證") || low.includes("vega")) return "vega";
    if (low.includes("文案") || low.includes("切角") || low.includes("靈感") || low.includes("主張") || low.includes("標題") || low.includes("貼文") || low.includes("電子報") || low.includes("lyra")) return "lyra";
    if (low.includes("網紅") || low.includes("kol") || low.includes("客戶") || low.includes("報價") || low.includes("會議") || low.includes("廣告") || low.includes("juno")) return "juno";
    return "cosmo";
  }

  async function syncStateFromServer() {
    try {
      const stRes = await fetch("/api/state", { cache: "no-store" });
      if (stRes.ok) {
        const st = await stRes.json();
        if (Array.isArray(st.todos) && typeof todos !== "undefined") {
          todos.splice(0, todos.length, ...st.todos);
        }
        if (Array.isArray(st.approvals) && typeof approvals !== "undefined") {
          approvals.splice(0, approvals.length, ...st.approvals);
        }
        if (st.agent_tasks && typeof OFFICE_AGENTS !== "undefined") {
          Object.entries(st.agent_tasks).forEach(([aid, info]) => {
            if (OFFICE_AGENTS[aid] && info && info.task) {
              OFFICE_AGENTS[aid].status = info.status || OFFICE_AGENTS[aid].status;
              OFFICE_AGENTS[aid].engine = info.engine || OFFICE_AGENTS[aid].engine;
              if (!isIdleIntro(info)) OFFICE_AGENTS[aid].task = info.task;
            }
          });
        }
        if (typeof window.__cosmosCollectState === "function") {
          const now = window.__cosmosCollectState();
          window.CosmosState.track({ todos: now.todos, approvals: now.approvals, agent_tasks: now.agent_tasks });
        }
        if (typeof currentView !== "undefined") {
          if (currentView === "office") {
            if (typeof renderSpatialMap === "function") renderSpatialMap("office");
            if (typeof window.renderOfficeBoard === "function") window.renderOfficeBoard();
            if (typeof window.renderOfficeEnhancements === "function") window.renderOfficeEnhancements();
          } else if (currentView === "hub" && typeof renderHub === "function") {
            renderHub();
          }
        }
        if (typeof window.renderApprovalWhiteboard === "function") {
          window.renderApprovalWhiteboard();
        }
        if (Bus) Bus.emit("state:synced", {});
      }
    } catch (e) {}
  }

  function handleRunsUpdated({ runs, active, newlyFinished }) {
    recentRuns = Array.isArray(runs) ? runs : [];

    // Notify user immediately on newly completed or failed runs
    (newlyFinished || []).forEach(finished => {
      if (finished && typeof sayRPG === "function") {
        const dur = ((finished.duration_ms || 0) / 1000).toFixed(1);
        if (finished.status === "done") {
          sayRPG(`✅ 【${finished.agent_name}】執行完成（${dur}s · ${(finished.tokens_total || 0).toLocaleString()} tok）！成品已釘上左上角拍板白板，點「📄 閱覽」即可查看。`);
        } else if (finished.status === "cancelled") {
          sayRPG(`⏸ 【${finished.agent_name}】任務已取消。`);
        } else {
          sayRPG(`❌ 【${finished.agent_name}】執行失敗：${finished.error || "請查看執行紀錄"}`);
        }
      }
    });

    if (typeof window.refreshRunningBar === "function") window.refreshRunningBar();
    if (typeof window.refreshEnvSidebar === "function") window.refreshEnvSidebar();
    renderEngineMenuBadges();
    if (document.getElementById("runsHistoryModal")?.classList.contains("open")) {
      renderRunsModal();
    }

    if ((active && active.length > 0) || (newlyFinished && newlyFinished.length > 0)) {
      syncStateFromServer();
    }
  }

  async function syncFromServer() {
    await syncStateFromServer();
    if (Poller) await Poller.triggerNow();
  }

  window.cosmosSyncRunsAndPoll = async function () {
    await syncStateFromServer();
    if (Poller) await Poller.triggerNow();
  };

  window.cosmosTrackRunId = function (runId) {
    if (runId && Poller) Poller.trackRun(runId);
  };

  function hookOfficeRealDispatch() {
    const rpgForm = document.getElementById("rpgForm");
    if (!rpgForm || rpgForm.__realDispatchHooked) return;
    rpgForm.__realDispatchHooked = true;

    rpgForm.addEventListener("submit", async (e) => {
      if (typeof currentView === "undefined" || currentView !== "office" || !isLocalRunner) return;
      const inp = document.getElementById("rpgInput");
      const text = inp ? inp.value.trim() : "";
      if (!text) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      inp.value = "";

      const skillToUse = pendingSkillId;
      pendingSkillId = "";
      pendingSkillName = "";

      // Discuss-first mode: talk with the colleague first, propose a clean task name, and only launch after confirmation
      if (window.__cosmosChatMode !== "direct" && typeof window.handleOfficeDiscussSubmit === "function") {
        const curSpeaker = typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "cosmo";
        window.handleOfficeDiscussSubmit(text, curSpeaker, skillToUse);
        return;
      }

      const targetId = routeTargetAgent(text);
      const target = (typeof OFFICE_AGENTS !== "undefined" && OFFICE_AGENTS[targetId]) || { id: targetId, name: targetId };

      if (typeof sayRPG === "function") {
        sayRPG(`🚀 正在啟動本機真實執行 → 【${target.name}】${skillToUse ? `（套用 Skill：${skillToUse}）` : ""}...`);
      }

      try {
        const res = await fetch("/api/dispatch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            map: "office",
            speaker_id: typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "cosmo",
            target_id: targetId,
            target_name: target.name,
            engine: typeof selectedEngine !== "undefined" ? selectedEngine : "auto",
            skill_id: skillToUse,
            brand_id: window.__cosmosActiveBrandId || "",
            text,
            run_local: true
          })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          if (typeof sayRPG === "function") {
            sayRPG(`❌ 無法啟動執行：${data.error || "請確認本機 AI 引擎設定"}`);
          }
          return;
        }

        if (data.run && data.run.id) {
          if (Poller) Poller.trackRun(data.run.id);
          const note = data.run.fallback_note ? `（${data.run.fallback_note}）` : "";
          const cleanTitle = data.record?.task_title || data.run.task_text || "";
          const msg = `⚡ 【${target.name}】已透過【${data.run.engine_label}】開跑《${cleanTitle}》${note}！完成後會自動將 Markdown 成品釘上拍板白板。`;
          if (typeof chatLogs !== "undefined" && typeof activeSpeakerId !== "undefined") {
            chatLogs[activeSpeakerId] = msg;
          }
          if (typeof sayRPG === "function") sayRPG(msg);
          await syncFromServer();
        } else if (data.mode === "n8n") {
          if (typeof sayRPG === "function") {
            sayRPG(`☁️ 已轉發至雲端 n8n Webhook（${data.record?.n8n_detail || "OK"}）！`);
          }
        }
      } catch (err) {
        if (typeof sayRPG === "function") {
          sayRPG("❌ 無法連線本機伺服器，請確認 server.py 正在執行。");
        }
      }
    }, true);
  }

  // Enhanced launchSkill: binds exact skill_id & switches to its assigned Cosmic Crew member!
  window.launchSkill = function (name, src, skillId, agentId) {
    pendingSkillId = skillId || "";
    pendingSkillName = name || "";
    if (typeof selectedEngine !== "undefined") {
      selectedEngine = "auto";
      document.querySelectorAll(".engine-opt").forEach(b => b.classList.toggle("active", b.dataset.engine === "auto"));
      const tag = document.getElementById("deskEngineTag");
      if (tag) tag.textContent = "ENGINE: AUTO";
    }
    if (typeof switchView === "function") switchView("office");
    if (agentId && typeof switchSpeaker === "function") {
      switchSpeaker(agentId);
    }
    const inp = document.getElementById("rpgInput");
    if (inp) {
      inp.value = `使用 ${name}：`;
      inp.focus();
    }
    if (typeof sayRPG === "function") {
      sayRPG(`已掛載 Skill【${name}】${skillId ? `（${skillId}）` : ""}，補上你的任務背景後按送出，就會自動讀取 SKILL.md＋品牌大腦真實執行！`);
    }
  };

  // BYOS Skills Registry: Department Filters + Live Re-Assign Dropdown + Custom Folder Manager
  let skillsMeta = { agents: [], scanned_dirs: [], dept_counts: {} };
  let activeDeptFilter = "all";

  function syncMountedSkillsToOffice(agentSkillsMap) {
    if (!agentSkillsMap || typeof OFFICE_AGENTS === "undefined") return;
    Object.entries(agentSkillsMap).forEach(([aid, sids]) => {
      if (OFFICE_AGENTS[aid] && Array.isArray(sids)) {
        OFFICE_AGENTS[aid].skills = sids.slice(0, 18);
      }
    });
  }

  function renderDeptFilterPills() {
    const filterBar = document.getElementById("skillFilters");
    if (!filterBar) return;
    const total = typeof ALL_SKILLS !== "undefined" ? ALL_SKILLS.length : 0;
    const depts = Object.entries(skillsMeta.dept_counts || {});
    const searchVal = document.getElementById("skillSearchInp")?.value || "";

    filterBar.innerHTML =
      `<button class="f-pill ${activeDeptFilter === "all" ? "active" : ""}" data-dept="all">全部 (${total})</button>` +
      depts.map(([d, c]) => `<button class="f-pill ${activeDeptFilter === d ? "active" : ""}" data-dept="${esc(d)}">${esc(d)} (${c})</button>`).join("") +
      `<input id="skillSearchInp" type="text" value="${esc(searchVal)}" placeholder="🔍 搜尋 Skill 名稱、ID 或用途..." style="border:1.5px solid #d4d1c7;border-radius:999px;padding:5px 12px;font-size:12px;min-width:200px;background:#fff;" />` +
      `<button type="button" class="btn-px" style="font-size:11px;border-radius:999px;" onclick="openSkillDirsModal()">📁 管理 Skill 資料夾</button>`;

    filterBar.querySelectorAll(".f-pill").forEach(btn => {
      btn.onclick = () => {
        activeDeptFilter = btn.dataset.dept || "all";
        renderDeptFilterPills();
        window.renderSkillsTable();
      };
    });
    const inp = document.getElementById("skillSearchInp");
    if (inp) {
      inp.addEventListener("input", () => window.renderSkillsTable());
    }
  }

  function enhanceSkillsSearch() {
    window.renderSkillsTable = function renderFilteredSkills() {
      const q = (document.getElementById("skillSearchInp")?.value || "").trim().toLowerCase();
      if (typeof ALL_SKILLS === "undefined") return;
      const agentsList = skillsMeta.agents || [];
      const list = ALL_SKILLS.filter(s => {
        if (activeDeptFilter !== "all" && s.dept_group !== activeDeptFilter) return false;
        if (!q) return true;
        return (
          String(s.name || "").toLowerCase().includes(q) ||
          String(s.id || "").toLowerCase().includes(q) ||
          String(s.desc || "").toLowerCase().includes(q) ||
          String(s.dept || "").toLowerCase().includes(q)
        );
      });
      const tbody = document.getElementById("skillTableBody");
      if (!tbody) return;
      tbody.innerHTML = list.map(s => {
        const srcTag = s.src === "builtin" ? "內建開源" : "本機 BYOS";
        const assignTag = s.assigned_by === "manual" ? "✋ 自訂" : (s.assigned_by === "auto" ? "✨ 自動推薦" : "📌 預設");
        const opts = agentsList.map(a =>
          `<option value="${esc(a.id)}" ${a.id === s.agent_id ? "selected" : ""}>${esc(a.dept)} · ${esc(a.name)}</option>`
        ).join("") + (s.assigned_by === "manual" ? `<option value="auto">↩️ 還原自動分類</option>` : "");
        return `
          <tr>
            <td><strong>${esc(s.name)}</strong><div style="font-size:11px;color:var(--muted);">${esc(s.id)}</div></td>
            <td><span class="src-badge ${s.src === "builtin" ? "src-pocket" : "src-claude"}">${srcTag}</span></td>
            <td>
              <select style="border:1.5px solid #d4d1c7;border-radius:8px;padding:3px 6px;font-size:11.5px;background:#fff;max-width:210px;" onchange="reassignSkillDept('${esc(s.id)}', this.value)" title="${esc(s.reason || "")}">
                ${opts}
              </select>
              <div style="font-size:10px;color:#71717a;margin-top:2px;" title="${esc(s.reason || "")}">${assignTag} · ${esc((s.reason || "").slice(0, 26))}</div>
            </td>
            <td style="font-family:monospace;font-size:11.5px;font-weight:700;">${esc(s.engine)}</td>
            <td style="color:var(--muted);font-size:12px;">${esc(s.desc)}</td>
            <td><button class="btn-px dark" onclick="launchSkill('${escJs(s.name)}','${escJs(s.src)}','${escJs(s.id)}','${escJs(s.agent_id)}')">派工 ▶</button></td>
          </tr>
        `;
      }).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:20px;">找不到符合條件的 Skill。</td></tr>`;
    };

    if (Bus) {
      Bus.on("view:change", ({ view }) => {
        if (view === "skills") refreshSkillsRegistry();
      });
    }
  }

  async function refreshSkillsRegistry() {
    try {
      const r = await fetch("/api/skills", { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json();
      if (Array.isArray(d.skills) && typeof ALL_SKILLS !== "undefined") {
        ALL_SKILLS.splice(0, ALL_SKILLS.length, ...d.skills);
      }
      skillsMeta = {
        agents: d.agents || [],
        scanned_dirs: d.scanned_dirs || [],
        dept_counts: d.dept_counts || {}
      };
      syncMountedSkillsToOffice(d.agent_skills_map);
      renderDeptFilterPills();
      if (typeof window.renderSkillsTable === "function") window.renderSkillsTable();
    } catch (e) {}
  }

  window.reassignSkillDept = async function (skillId, agentId) {
    try {
      const r = await fetch("/api/skills/assign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skill_id: skillId, agent_id: agentId })
      });
      if (r.ok) {
        await refreshSkillsRegistry();
        if (typeof window.refreshEnvSidebar === "function") window.refreshEnvSidebar();
      }
    } catch (e) {}
  };

  window.openSkillDirsModal = function () {
    let m = document.getElementById("skillDirsModal");
    if (!m) {
      m = document.createElement("div");
      m.className = "modal-backdrop";
      m.id = "skillDirsModal";
      m.innerHTML = `<div class="modal-box" style="max-width:600px;" id="skillDirsModalBody"></div>`;
      m.addEventListener("click", (e) => { if (e.target === m) m.classList.remove("open"); });
      document.body.appendChild(m);
    }
    const rows = (skillsMeta.scanned_dirs || []).map(d => `
      <div class="step-row" style="justify-content:space-between;gap:8px;font-size:12px;">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:800;overflow:hidden;text-overflow:ellipsis;">${d.exists ? "🟢" : "⚪"} ${esc(d.raw)}</div>
          <div style="font-size:10.5px;color:#666;">掃描到 ${d.count} 支 Skill（${esc(d.resolved)}）</div>
        </div>
        ${d.is_custom ? `<button class="btn-px" style="font-size:10.5px;" onclick="manageSkillDir('remove','${escJs(d.raw)}')">移除</button>` : `<span style="font-size:10.5px;color:#71717a;">設定檔預設</span>`}
      </div>
    `).join("");

    document.getElementById("skillDirsModalBody").innerHTML = `
      <h3><span>📁 BYOS 本機 Skill 資料夾管理</span><button class="btn-px" onclick="closeModal('skillDirsModal')">關閉 ✕</button></h3>
      <p style="font-size:11.5px;color:#555;margin-bottom:10px;line-height:1.5;">
        貼上你電腦裡任何存放 <code>SKILL.md</code> 的資料夾路徑，系統會立刻自動收編並智慧分類到對應宇宙部門（絕不修改原檔）。
      </p>
      <form id="addSkillDirForm" style="display:flex;gap:6px;margin-bottom:12px;">
        <input id="newSkillDirInp" type="text" placeholder="例如：~/Downloads/my-skills 或 /path/to/skills" style="flex:1;border:2px solid #111;padding:6px 8px;font-size:12px;" />
        <button type="submit" class="btn-px dark">＋ 加入掃描</button>
      </form>
      <div id="skillDirErr" style="font-size:11.5px;color:#dc2626;margin-bottom:8px;"></div>
      <div style="max-height:280px;overflow-y:auto;">${rows}</div>
    `;
    document.getElementById("addSkillDirForm").onsubmit = async (e) => {
      e.preventDefault();
      const v = document.getElementById("newSkillDirInp").value.trim();
      if (!v) return;
      await window.manageSkillDir("add", v);
    };
    if (typeof openModal === "function") openModal("skillDirsModal");
  };

  window.manageSkillDir = async function (action, dir) {
    try {
      const r = await fetch("/api/skills/dirs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, dir })
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        const el = document.getElementById("skillDirErr");
        if (el) el.textContent = "❌ " + (d.error || "操作失敗");
        return;
      }
      await refreshSkillsRegistry();
      window.openSkillDirsModal();
    } catch (e) {}
  };

  // Runs History & Live Cancel Modal
  function ensureRunsModal() {
    if (document.getElementById("runsHistoryModal")) return;
    const modal = document.createElement("div");
    modal.className = "modal-backdrop";
    modal.id = "runsHistoryModal";
    modal.innerHTML = `<div class="modal-box" style="max-width:720px;" id="runsHistoryModalBody"></div>`;
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });
    document.body.appendChild(modal);

    // Add a quick button in top nav-right
    const navRight = document.querySelector(".nav-right");
    if (navRight && !document.getElementById("openRunsBtn")) {
      const btn = document.createElement("button");
      btn.id = "openRunsBtn";
      btn.className = "ghost-btn";
      btn.textContent = "⚡ 執行紀錄";
      btn.onclick = () => window.openRunsHistoryModal();
      navRight.insertBefore(btn, navRight.firstChild);
    }
  }

  function renderRunsModal() {
    const body = document.getElementById("runsHistoryModalBody");
    if (!body) return;
    const rows = recentRuns.map(r => {
      const stBadge =
        r.status === "running" ? "🟢 執行中" :
        r.status === "done" ? "✅ 已完成" :
        r.status === "cancelled" ? "⏸ 已取消" : "❌ 失敗";
      const dur = r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : "進行中";
      const tok = r.tokens_total ? `${Number(r.tokens_total).toLocaleString()} tok` : "-";
      const acts = r.status === "running"
        ? `<button class="btn-px" style="font-size:10.5px;" onclick="cancelLocalRun('${esc(r.id)}')">🛑 中止</button>`
        : (r.output_file ? `<button class="btn-px dark" style="font-size:10.5px;" onclick="openRunArtifact('${escJs(r.output_file)}')">📄 閱覽成品</button>` : "");
      return `
        <div class="step-row ${r.status === "running" ? "running" : (r.status === "done" ? "done" : "")}" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div style="flex:1;min-width:240px;">
            <div style="font-size:12.5px;font-weight:800;">${stBadge} · ${esc(r.agent_name)} — ${esc(r.task_text?.slice(0, 48))}</div>
            <div style="font-size:10.5px;color:#555;margin-top:2px;">
              引擎：${esc(r.engine_label || r.engine_actual)} ｜ 耗時：${dur} ｜ Token：${tok}
              ${r.skill_id ? `｜ Skill：${esc(r.skill_id)}` : ""}
            </div>
            ${r.error ? `<div style="font-size:10.5px;color:#dc2626;margin-top:2px;">錯誤：${esc(r.error)}</div>` : ""}
          </div>
          <div style="display:flex;gap:5px;align-items:center;">${acts}</div>
        </div>
      `;
    }).join("");

    body.innerHTML = `
      <h3>
        <span>⚡ 本機真實執行紀錄（Local Runner）</span>
        <button class="btn-px" onclick="closeModal('runsHistoryModal')">關閉 ✕</button>
      </h3>
      <p style="font-size:11.5px;color:#555;margin-bottom:10px;line-height:1.5;">
        所有透過 01 OFFICE 送出的任務都會由本機真實執行並留下紀錄，完成後會自動將 Markdown 成品釘上左上角拍板白板。
      </p>
      <div style="max-height:420px;overflow-y:auto;">
        ${rows || `<p style="font-size:12px;color:#666;padding:10px 2px;">尚無真實執行紀錄，到 01 OFFICE 底部對話框試派一個任務吧！</p>`}
      </div>
    `;
  }

  window.openRunsHistoryModal = async function () {
    ensureRunsModal();
    await syncFromServer();
    renderRunsModal();
    if (typeof openModal === "function") openModal("runsHistoryModal");
  };

  window.cancelLocalRun = async function (runId) {
    try {
      await fetch("/api/runs/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ run_id: runId })
      });
      await syncFromServer();
    } catch (e) {}
  };

  window.openRunArtifact = async function (filePath) {
    if (typeof closeModal === "function") closeModal("runsHistoryModal");
    const sh = document.getElementById("officeFocusShell");
    if (sh && sh.classList.contains("open") && typeof window.openDrawerDocFile === "function") {
      const aid = typeof activeSpeakerId !== "undefined" ? activeSpeakerId : "cosmo";
      window.openDrawerDocFile(aid, filePath, null);
      return;
    }
    if (typeof openApprovalFilePreview === "function") {
      const m = document.getElementById("approvalModal");
      if (m) m.classList.add("open");
      await openApprovalFilePreview(null, filePath);
    }
  };

  async function init() {
    ensureRunsModal();
    enhanceSkillsSearch();
    if (Bus) {
      Bus.on("runs:updated", handleRunsUpdated);
      Bus.on("engines:updated", ({ engines }) => renderEngineMenuBadges(engines));
      Bus.on("speaker:change", () => renderEngineMenuBadges());
    }
    try {
      const res = await fetch("/api/config", { cache: "no-store" });
      if (!res.ok) return;
      const cfg = await res.json();
      isLocalRunner = !!cfg.runner_enabled;
      applyPublicConfig(cfg);
      hookOfficeRealDispatch();
      await Promise.all([syncStateFromServer(), refreshSkillsRegistry()]);
      if (Poller) await Poller.triggerNow({ includeEngines: true });
    } catch (e) {
      isLocalRunner = false;
    }
  }

  init();
})();
