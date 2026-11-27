'use strict';

let currentState = null;
let selectedEcid = 'ECID-W04-R1C4';
let activeTab = 'overview';
let localEngine = null;
let localAutoTickEnabled = true;

function getLocalState() {
  return { autoTickEnabled: localAutoTickEnabled, ...localEngine.getState() };
}

function dispatchLocalControl(endpoint, body = {}) {
  switch (endpoint) {
    case 'stage':
      localEngine.setStage(body.stage);
      break;
    case 'mvp':
      localEngine.setMvpFocus(body.mvpFocus);
      break;
    case 'tick':
      localEngine.tick();
      break;
    case 'autotick':
      localAutoTickEnabled = Boolean(body.enabled);
      break;
    case 'r2r/params':
      localEngine.setR2rParams(body.toolId, body);
      break;
    case 'r2r/apply':
      localEngine.applyR2rSuggestion(body.toolId);
      break;
    case 'pdm':
      localEngine.setToolMaintenance(body.toolId, body.action);
      break;
    case 'yms/rules':
      localEngine.updateYmsRules(body);
      break;
    case 'yms/hold':
      localEngine.holdLot(body.lotId, body.reason);
      break;
    case 'yms/release':
      localEngine.releaseLot(body.lotId);
      break;
    case 'rtd/policy':
      localEngine.setRtdPolicy(body.policy);
      break;
    case 'rtd/dispatch':
      localEngine.dispatchLot(body.lotId, body.toolId);
      break;
    case 'adaptive-test':
      localEngine.setAdaptiveTestConfig(body);
      break;
    case 'fault':
      localEngine.injectFault(body.faultType);
      break;
    case 'reset':
      localEngine.reset();
      break;
    default:
      throw new Error(`Unknown control endpoint: ${endpoint}`);
  }
  return getLocalState();
}

const BIN_LABELS = {
  PASS: '正常良晶',
  LITHO_CD: '微影 CD 偏移',
  ETCH_DRIFT: '蝕刻深度漂移',
  CTE_WARP: '異質封裝翹曲',
  BUMP_OPEN: '微凸塊開路',
  THERMAL_FAIL: '功耗散熱失效'
};

const LOT_STATUS_BADGE = {
  PROCESSING: 'badge-info',
  QUEUED: 'badge',
  PENDING_HOLD: 'badge-warn',
  HOLD: 'badge-danger',
  COMPLETED: 'badge-success'
};

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3000);
}

async function postControl(endpoint, body = {}) {
  try {
    if (localEngine) {
      currentState = dispatchLocalControl(endpoint, body);
      renderAll();
      return;
    }
    const res = await fetch(`./api/control/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '操作失敗');
    }
    currentState = data;
    renderAll();
  } catch (err) {
    showToast(`錯誤：${err.message}`);
  }
}

function renderSparkline(values, color, unit) {
  if (!values || values.length === 0) return '';
  const w = 220;
  const h = 56;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * (w - 8) + 4;
      const y = h - 6 - ((v - min) / span) * (h - 14);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const latest = values[values.length - 1];
  return `
    <div class="chart-title">
      <span>最新值：<strong>${latest}${unit}</strong></span>
      <span>區間：${min} ~ ${max}${unit}</span>
    </div>
    <svg width="100%" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <polyline fill="none" stroke="${color}" stroke-width="2.2" points="${pts}" />
    </svg>
  `;
}

function renderTopControls(state) {
  document.getElementById('tickBadge').textContent = `TICK #${state.tickCount}`;
  const btnAuto = document.getElementById('btnAutoTick');
  btnAuto.textContent = state.autoTickEnabled ? '自動運行：ON' : '自動運行：OFF';
  btnAuto.className = state.autoTickEnabled ? 'btn btn-primary' : 'btn btn-secondary';

  // Stage buttons
  const stageButtons = document.getElementById('stageButtons');
  stageButtons.innerHTML = state.stages
    .map(
      (s) => `
      <button class="stage-btn ${s.id === state.stage ? 'active' : ''}" data-stage="${s.id}">
        ${s.id}. ${s.name}
      </button>
    `
    )
    .join('');

  stageButtons.querySelectorAll('.stage-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      postControl('stage', { stage: Number(btn.dataset.stage) });
      showToast(`切換至階段 ${btn.dataset.stage}`);
    });
  });

  // MVP selector (populate once, update value when idle)
  const mvpSelect = document.getElementById('mvpSelect');
  if (mvpSelect.options.length === 0) {
    mvpSelect.innerHTML = state.mvpModes
      .map((m) => `<option value="${m.id}">${m.name}</option>`)
      .join('');
  }
  if (document.activeElement !== mvpSelect) {
    mvpSelect.value = state.mvpFocus;
  }

  // Stage banner
  const si = state.stageInfo;
  document.getElementById('stageBanner').innerHTML = `
    <div><strong>當前成熟度 — 階段 ${si.id}：${si.name} (${si.enName})</strong>：${si.description}</div>
    <div>
      ${si.capabilities.alerts ? '<span class="badge badge-info">建議預警 ON</span>' : '<span class="badge">純數據連通</span>'}
      ${si.capabilities.autoHold ? '<span class="badge badge-warn">YMS 自動扣留 ON</span>' : ''}
      ${si.capabilities.aiClosedLoop ? '<span class="badge badge-success">AI 預測閉迴路 ON</span>' : ''}
    </div>
  `;
}

function renderKpis(state) {
  const k = state.kpis;
  const at = state.adaptiveTestMetrics;
  const cards = [
    {
      label: '全廠綜合良率 (Avg Yield)',
      value: `${k.avgYield}%`,
      sub: 'Fab 微影/蝕刻 + OSAT 鍵合',
      color: k.avgYield >= 90 ? 'var(--success)' : 'var(--warn)'
    },
    {
      label: '瓶頸機台平均 OEE',
      value: `${k.avgOee}%`,
      sub: '含先進封裝與 EUV 產能利用率',
      color: 'var(--primary)'
    },
    {
      label: 'YMS 扣留 / 待核准批次',
      value: `${k.holdLots} / ${k.pendingHoldLots}`,
      sub: 'HOLD / PENDING_HOLD',
      color: k.holdLots > 0 ? 'var(--danger)' : k.pendingHoldLots > 0 ? 'var(--warn)' : 'var(--success)'
    },
    {
      label: 'Q-Time 急迫排隊風險',
      value: `${k.qTimeAlerts} 批`,
      sub: '剩餘 <= 20 分鐘批次數',
      color: k.qTimeAlerts > 0 ? 'var(--warn)' : 'var(--success)'
    },
    {
      label: '自適應測試工時節省',
      value: `${k.testTimeSavedPct}%`,
      sub: `節省 \$${at.costSavedPerDieUsd}/die · UPH +${at.uphGainPct}%`,
      color: 'var(--purple)'
    },
    {
      label: '預估逃逸缺陷風險',
      value: `${k.escapedDppm} DPPM`,
      sub: `早期剔除 ${at.earlyFailCulledCount} 顆 · 剪枝 ${at.prunedDieCount} 顆`,
      color: k.escapedDppm <= 45 ? 'var(--success)' : 'var(--warn)'
    }
  ];

  document.getElementById('kpiGrid').innerHTML = cards
    .map(
      (c) => `
      <div class="kpi-card">
        <div class="kpi-label">${c.label}</div>
        <div class="kpi-value" style="color:${c.color}">${c.value}</div>
        <div class="kpi-sub">${c.sub}</div>
      </div>
    `
    )
    .join('');
}

function renderOverview(state) {
  const hist = state.telemetryHistory;
  const yields = hist.map((h) => h.avgYield);
  const warpages = hist.map((h) => h.warpageUm);
  const cds = hist.map((h) => h.lithoCdNm);
  const testSecs = hist.map((h) => h.testTimeSec);

  document.getElementById('trendCharts').innerHTML = `
    <div class="chart-box">
      <div style="font-size:12.5px;font-weight:700;margin-bottom:4px;">綜合良率 (%)</div>
      ${renderSparkline(yields, '#22c55e', '%')}
    </div>
    <div class="chart-box">
      <div style="font-size:12.5px;font-weight:700;margin-bottom:4px;">OSAT 基板翹曲 (µm)</div>
      ${renderSparkline(warpages, '#f59e0b', 'µm')}
    </div>
    <div class="chart-box">
      <div style="font-size:12.5px;font-weight:700;margin-bottom:4px;">EUV 微影關鍵尺寸 CD (nm)</div>
      ${renderSparkline(cds, '#38bdf8', 'nm')}
    </div>
    <div class="chart-box">
      <div style="font-size:12.5px;font-weight:700;margin-bottom:4px;">單顆測試平均工時 (sec)</div>
      ${renderSparkline(testSecs, '#a78bfa', 's')}
    </div>
  `;

  document.getElementById('sitesGrid').innerHTML = state.sites
    .map((s) => {
      const siteLots = state.lots.filter((l) => l.site === s.id).length;
      return `
        <div class="site-card">
          <h3>${s.name}</h3>
          <div>類型：<strong>${s.type}</strong> · 在製批次：<strong>${siteLots}</strong></div>
          <div>折舊/單片成本：<strong>\$${s.capexPerWaferUsd.toLocaleString()}</strong></div>
          <div>營運成本係數：<strong>${s.opCostIndex}x</strong> · 交期：<strong>${s.supplyChainLeadDays} 天</strong></div>
          <div>廠務散熱上限：<strong>${s.powerLimitWcm2} W/cm²</strong></div>
        </div>
      `;
    })
    .join('');

  document.getElementById('eventCountBadge').textContent = `${state.events.length} 筆`;
  document.getElementById('eventLogOverview').innerHTML = state.events
    .slice(0, 25)
    .map(
      (e) => `
      <div class="event-item ${e.severity}">
        <span class="event-tick">T#${e.tick}</span>
        <span class="badge">${e.module}</span>
        <span>${e.message}</span>
      </div>
    `
    )
    .join('');
}

function renderYmsAndWafer(state) {
  const mapEl = document.getElementById('waferMap');
  const dieLookup = new Map(state.dies.map((d) => [`${d.row}-${d.col}`, d]));
  let cellsHtml = '';
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      const die = dieLookup.get(`${r}-${c}`);
      if (!die) {
        cellsHtml += `<div class="die-cell empty"></div>`;
      } else {
        const isSel = die.ecid === selectedEcid ? 'selected' : '';
        cellsHtml += `<div class="die-cell ${die.bin} ${isSel}" data-ecid="${die.ecid}" title="${die.ecid} (${BIN_LABELS[die.bin] || die.bin})">${r}${c}</div>`;
      }
    }
  }
  mapEl.innerHTML = cellsHtml;
  mapEl.querySelectorAll('.die-cell[data-ecid]').forEach((cell) => {
    cell.addEventListener('click', () => {
      selectedEcid = cell.dataset.ecid;
      renderYmsAndWafer(currentState);
    });
  });

  // ECID detail
  const die = state.dies.find((d) => d.ecid === selectedEcid) || state.dies[0];
  if (die) {
    selectedEcid = die.ecid;
    const s = die.stations;
    document.getElementById('ecidDetail').innerHTML = `
      <div class="inline-row">
        <strong>${die.ecid}</strong>
        <span class="badge ${die.bin === 'PASS' ? 'badge-success' : 'badge-danger'}">${BIN_LABELS[die.bin] || die.bin}</span>
      </div>
      <div class="kpi-sub">綁定批次：${die.lotId} · 健康信心度：${(die.healthScore * 100).toFixed(1)}%</div>
      <div class="ecid-station-list">
        <div class="ecid-station"><strong>1. Fab 微影 (${s.fabLitho.toolId})</strong>：CD = ${s.fabLitho.cdNm} nm · Dose = ${s.fabLitho.doseMj} mJ/cm²</div>
        <div class="ecid-station"><strong>2. Fab 蝕刻 (${s.fabEtch.toolId})</strong>：Depth = ${s.fabEtch.depthNm} nm · RF = ${s.fabEtch.rfPowerW} W</div>
        <div class="ecid-station"><strong>3. CP 晶圓針測</strong>：${s.cpProbe.bin} · 漏電 ${s.cpProbe.leakageMa} mA · 功耗 ${s.cpProbe.powerWcm2} W/cm²</div>
        <div class="ecid-station"><strong>4. OSAT 鍵合 (${s.osatBond.toolId})</strong>：翹曲 ${s.osatBond.warpageUm} µm · 微凸塊電阻 ${s.osatBond.bumpResOhm} Ω · 分層風險 ${s.osatBond.delaminationRisk}</div>
        <div class="ecid-station"><strong>5. FT 終測 (${s.ftTest.toolId})</strong>：${s.ftTest.result} · 實測工時 ${s.ftTest.testTimeSec}s · 省略測項：[${s.ftTest.skippedTests.join(', ') || '無'}]</div>
      </div>
    `;
  }

  // Sync YMS Rules form only if user isn't actively editing inside it
  const activeId = document.activeElement?.id;
  if (!['ruleMinYield', 'ruleMaxWarpage', 'ruleMaxPower', 'ruleMaxBump'].includes(activeId)) {
    document.getElementById('ruleMinYield').value = state.ymsRules.minYieldPct;
    document.getElementById('ruleMaxWarpage').value = state.ymsRules.maxWarpageUm;
    document.getElementById('ruleMaxPower').value = state.ymsRules.maxPowerWcm2;
    document.getElementById('ruleMaxBump').value = state.ymsRules.maxMicroBumpOpenPpm;
  }

  // Lots table
  const rows = state.lots
    .map(
      (l) => `
      <tr>
        <td><strong>${l.id}</strong><br><span class="kpi-sub">${l.product}</span></td>
        <td>${l.site}<br><span class="kpi-sub">${l.assignedTool}</span></td>
        <td><span class="badge ${LOT_STATUS_BADGE[l.status] || 'badge'}">${l.status}</span></td>
        <td>${l.yieldPct}%</td>
        <td>${l.warpageUm} µm</td>
        <td>${l.powerWcm2} W/cm²</td>
        <td>${l.holdReason || '<span class="kpi-sub">正常</span>'}</td>
        <td>
          ${
            l.status === 'HOLD'
              ? `<button class="btn btn-success btn-sm" data-lot-release="${l.id}">複檢放行</button>`
              : l.status === 'PENDING_HOLD'
              ? `<button class="btn btn-danger btn-sm" data-lot-hold="${l.id}">確認扣留</button>
                 <button class="btn btn-secondary btn-sm" data-lot-release="${l.id}">忽略放行</button>`
              : `<button class="btn btn-warn btn-sm" data-lot-hold="${l.id}">手動扣留</button>`
          }
        </td>
      </tr>
    `
    )
    .join('');

  document.getElementById('lotsTable').innerHTML = `
    <thead>
      <tr>
        <th>批次 / 產品</th>
        <th>廠區 / 機台</th>
        <th>狀態</th>
        <th>良率</th>
        <th>翹曲</th>
        <th>功耗密度</th>
        <th>異常 / 扣留原因</th>
        <th>人工操作</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  `;

  document.querySelectorAll('[data-lot-hold]').forEach((btn) => {
    btn.addEventListener('click', () => {
      postControl('yms/hold', { lotId: btn.dataset.lotHold, reason: '工程師核准/手動扣留' });
      showToast(`已扣留批次 ${btn.dataset.lotHold}`);
    });
  });

  document.querySelectorAll('[data-lot-release]').forEach((btn) => {
    btn.addEventListener('click', () => {
      postControl('yms/release', { lotId: btn.dataset.lotRelease });
      showToast(`已放行批次 ${btn.dataset.lotRelease}`);
    });
  });
}

function renderTools(state) {
  const grid = document.getElementById('toolsGrid');
  grid.innerHTML = state.tools
    .map((t) => {
      const rulPct = Math.round((t.rulHours / t.rulMaxHours) * 100);
      const rulClass = rulPct < 20 ? 'danger' : rulPct < 45 ? 'warn' : '';
      const statusBadge =
        t.status === 'RUN' ? 'badge-success' : t.status === 'WARN' ? 'badge-warn' : 'badge-danger';

      return `
        <div class="tool-card">
          <div class="card-header" style="margin-bottom:0">
            <div>
              <h2>${t.id} · ${t.name}</h2>
              <span class="kpi-sub">${t.site} · ${t.category} · 利用率 ${t.utilizationPct}%</span>
            </div>
            <span class="badge ${statusBadge}">${t.status}</span>
          </div>

          <div class="tool-metrics">
            <div class="metric-box">
              <div class="kpi-label">${t.paramName} (目標 / 實際)</div>
              <strong>${t.targetSetpoint} / ${t.actualSetpoint} ${t.paramUnit}</strong>
              <div class="kpi-sub">R2R 累積偏移：${t.r2rOffset >= 0 ? '+' : ''}${t.r2rOffset}</div>
            </div>
            <div class="metric-box">
              <div class="kpi-label">${t.metricName} (VM預測 / 目標)</div>
              <strong>${t.vmPredicted} / ${t.metricTarget} ${t.metricUnit}</strong>
              <div class="kpi-sub">實測：${t.metricActual} ${t.metricUnit}</div>
            </div>
            <div class="metric-box">
              <div class="kpi-label">功耗密度 / 散熱溫升 ΔT</div>
              <strong>${t.powerDensityWcm2} W/cm² · ${t.coolingDeltaC}°C</strong>
            </div>
            <div class="metric-box">
              <div class="kpi-label">PdM 預測剩餘壽命 (RUL)</div>
              <strong>${t.rulHours} / ${t.rulMaxHours} hrs (${rulPct}%)</strong>
              <div class="progress-track"><div class="progress-fill ${rulClass}" style="width:${rulPct}%"></div></div>
            </div>
          </div>

          ${
            t.pendingSuggestion
              ? `
            <div class="suggestion-box">
              <div>
                <strong>VM/R2R 建議預警：</strong>${t.pendingSuggestion.reason}，建議微調 <strong>${t.pendingSuggestion.delta >= 0 ? '+' : ''}${t.pendingSuggestion.delta} ${t.paramUnit}</strong> (${t.pendingSuggestion.predictedImprovement})
              </div>
              <button class="btn btn-warn btn-sm" data-apply-r2r="${t.id}">核准套用</button>
            </div>
          `
              : ''
          }

          <div class="tool-controls">
            <div class="inline-row">
              <label>
                <input type="checkbox" data-r2r-toggle="${t.id}" ${t.r2rEnabled ? 'checked' : ''} />
                啟用 VM + R2R 補償
              </label>
              <label>
                R2R 增益 (${t.r2rGain})
                <input type="range" min="0.1" max="0.9" step="0.05" value="${t.r2rGain}" data-r2r-gain="${t.id}" />
              </label>
            </div>
            <div class="inline-row">
              <button class="btn btn-secondary btn-sm" data-pdm-cool="${t.id}">強化液冷散熱</button>
              ${
                t.status === 'PM'
                  ? `<button class="btn btn-success btn-sm" data-pdm-resume="${t.id}">完成維護恢復投產</button>`
                  : `<button class="btn btn-warn btn-sm" data-pdm-pm="${t.id}">立即執行 PM 維護</button>`
              }
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-apply-r2r]').forEach((btn) => {
    btn.addEventListener('click', () => {
      postControl('r2r/apply', { toolId: btn.dataset.applyR2r });
      showToast(`已套用 ${btn.dataset.applyR2r} R2R 補償`);
    });
  });

  grid.querySelectorAll('[data-r2r-toggle]').forEach((chk) => {
    chk.addEventListener('change', () => {
      postControl('r2r/params', { toolId: chk.dataset.r2rToggle, r2rEnabled: chk.checked });
    });
  });

  grid.querySelectorAll('[data-r2r-gain]').forEach((rng) => {
    rng.addEventListener('change', () => {
      postControl('r2r/params', { toolId: rng.dataset.r2rGain, r2rGain: Number(rng.value) });
    });
  });

  grid.querySelectorAll('[data-pdm-cool]').forEach((btn) => {
    btn.addEventListener('click', () => postControl('pdm', { toolId: btn.dataset.pdmCool, action: 'BOOST_COOLING' }));
  });

  grid.querySelectorAll('[data-pdm-pm]').forEach((btn) => {
    btn.addEventListener('click', () => postControl('pdm', { toolId: btn.dataset.pdmPm, action: 'PM_NOW' }));
  });

  grid.querySelectorAll('[data-pdm-resume]').forEach((btn) => {
    btn.addEventListener('click', () => postControl('pdm', { toolId: btn.dataset.pdmResume, action: 'RESUME' }));
  });
}

function renderRtdAndAdaptive(state) {
  document.getElementById('rtdPolicySelect').value = state.rtdPolicy;

  const availableTools = state.tools.filter((t) => t.status === 'RUN' || t.status === 'WARN');

  document.getElementById('rtdQueue').innerHTML = state.lots
    .map((l) => {
      const qPct = Math.round((l.qTimeRemainingMin / l.qTimeLimitMin) * 100);
      const qClass = l.qTimeRemainingMin <= 15 ? 'danger' : l.qTimeRemainingMin <= 30 ? 'warn' : '';
      return `
        <div class="rtd-item">
          <div class="inline-row">
            <div>
              <strong>${l.id}</strong> (${l.priority}) · <span class="badge ${LOT_STATUS_BADGE[l.status]}">${l.status}</span>
            </div>
            <span>指派機台：<strong>${l.assignedTool}</strong></span>
          </div>
          <div>
            <div class="inline-row kpi-sub">
              <span>Q-Time 剩餘：${l.qTimeRemainingMin} / ${l.qTimeLimitMin} 分鐘</span>
              <span>${l.site}</span>
            </div>
            <div class="progress-track"><div class="progress-fill ${qClass}" style="width:${qPct}%"></div></div>
          </div>
          ${
            l.status === 'QUEUED'
              ? `
            <div class="inline-row" style="margin-top:4px;">
              <select class="select-input" data-dispatch-tool="${l.id}">
                ${availableTools
                  .map((t) => `<option value="${t.id}" ${t.id === l.assignedTool ? 'selected' : ''}>${t.id} (${t.site}, ${t.status})</option>`)
                  .join('')}
              </select>
              <button class="btn btn-primary btn-sm" data-dispatch-btn="${l.id}">立即派工投產</button>
            </div>
          `
              : ''
          }
        </div>
      `;
    })
    .join('');

  document.querySelectorAll('[data-dispatch-btn]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lotId = btn.dataset.dispatchBtn;
      const sel = document.querySelector(`[data-dispatch-tool="${lotId}"]`);
      postControl('rtd/dispatch', { lotId, toolId: sel ? sel.value : undefined });
      showToast(`已派工批次 ${lotId}`);
    });
  });

  // Adaptive testing
  const cfg = state.adaptiveTestConfig;
  const m = state.adaptiveTestMetrics;
  document.getElementById('atSavingsBadge').textContent = `省時 ${m.timeSavedPct}% · UPH +${m.uphGainPct}%`;

  document.getElementById('atControls').innerHTML = `
    <div class="inline-row">
      <label><input type="checkbox" id="chkEarlyFail" ${cfg.earlyFailCulling ? 'checked' : ''} /> 早期失效剔除 (Early Fail Culling：異常晶粒跳過高頻與 Burn-In)</label>
    </div>
    <div class="inline-row">
      <label><input type="checkbox" id="chkAdaptivePrune" ${cfg.adaptivePruning ? 'checked' : ''} /> AI 自適應測項剪枝 (階段 4 或 MVP-4 啟用)</label>
    </div>
    <div class="inline-row">
      <span>ECID 健康信心門檻：<strong>${(cfg.confidenceThreshold * 100).toFixed(0)}%</strong></span>
      <input type="range" id="rngAtThreshold" min="0.75" max="0.99" step="0.01" value="${cfg.confidenceThreshold}" />
    </div>
    <div class="kpi-sub">
      基準測試工時：<strong>${m.baselineSec}s</strong> → 實測平均工時：<strong>${m.actualSec}s</strong> ｜ 單顆成本：<strong>\$${m.baselineCostUsd} → \$${m.actualCostUsd}</strong> ｜ 逃逸風險：<strong>${m.escapedDppm} DPPM</strong>
    </div>
  `;

  document.getElementById('chkEarlyFail').addEventListener('change', (e) => {
    postControl('adaptive-test', { earlyFailCulling: e.target.checked });
  });
  document.getElementById('chkAdaptivePrune').addEventListener('change', (e) => {
    postControl('adaptive-test', { adaptivePruning: e.target.checked });
  });
  document.getElementById('rngAtThreshold').addEventListener('change', (e) => {
    postControl('adaptive-test', { confidenceThreshold: Number(e.target.value) });
  });

  document.getElementById('atBreakdown').innerHTML = state.testSuite
    .map((item) => {
      const pct = Math.round((item.baseSec / m.baselineSec) * 100);
      const tagLabel =
        item.adaptiveTag === 'efc'
          ? '可由早期失效剔除跳過'
          : item.adaptiveTag === 'prunable'
          ? '可由高信心自適應剪枝'
          : '必要基礎測項';
      return `
        <div class="at-bar-row">
          <div class="inline-row">
            <strong>${item.name}</strong>
            <span>${item.baseSec}s · \$${item.costUsd} · <span class="kpi-sub">${tagLabel}</span></span>
          </div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    })
    .join('');
}

function renderAll() {
  if (!currentState) return;
  renderTopControls(currentState);
  renderKpis(currentState);
  renderOverview(currentState);
  renderYmsAndWafer(currentState);
  renderTools(currentState);
  renderRtdAndAdaptive(currentState);
}

// Event bindings
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${activeTab}`));
  });
});

document.getElementById('btnStep').addEventListener('click', () => postControl('tick'));
document.getElementById('btnAutoTick').addEventListener('click', () => {
  postControl('autotick', { enabled: !currentState?.autoTickEnabled });
});
document.getElementById('btnInjectFault').addEventListener('click', () => {
  const faultType = document.getElementById('faultSelect').value;
  postControl('fault', { faultType });
  showToast('已注入異常情境，請觀察各模組反應！');
});
document.getElementById('btnReset').addEventListener('click', () => {
  postControl('reset');
  showToast('系統已重置');
});
document.getElementById('mvpSelect').addEventListener('change', (e) => {
  postControl('mvp', { mvpFocus: e.target.value });
});
document.getElementById('rtdPolicySelect').addEventListener('change', (e) => {
  postControl('rtd/policy', { policy: e.target.value });
});
document.getElementById('ymsRulesForm').addEventListener('submit', (e) => {
  e.preventDefault();
  postControl('yms/rules', {
    minYieldPct: Number(document.getElementById('ruleMinYield').value),
    maxWarpageUm: Number(document.getElementById('ruleMaxWarpage').value),
    maxPowerWcm2: Number(document.getElementById('ruleMaxPower').value),
    maxMicroBumpOpenPpm: Number(document.getElementById('ruleMaxBump').value)
  });
  showToast('YMS 扣留規則已更新');
});

document.getElementById('btnSearchEcid').addEventListener('click', () => {
  const val = document.getElementById('ecidSearchInput').value.trim().toUpperCase();
  if (!val) return;
  const match = currentState?.dies.find((d) => d.ecid === val);
  if (match) {
    selectedEcid = match.ecid;
    renderYmsAndWafer(currentState);
  } else {
    showToast(`找不到晶粒：${val}`);
  }
});

function startBrowserFallback() {
  localEngine = new window.SemiControlEngine.FabOsatControlEngine();
  currentState = getLocalState();
  renderAll();
  setInterval(() => {
    if (localAutoTickEnabled && localEngine) {
      localEngine.tick();
      currentState = getLocalState();
      renderAll();
    }
  }, 3500);
}

// Connect backend SSE stream when server is present; otherwise run client-side engine (for GitHub Pages / static hosting)
if (window.location.protocol === 'file:') {
  startBrowserFallback();
} else {
  fetch('./api/state')
    .then((r) => {
      if (!r.ok) throw new Error('Static host mode');
      const ct = r.headers.get('content-type') || '';
      if (!ct.includes('application/json')) throw new Error('Static host mode');
      return r.json();
    })
    .then((data) => {
      currentState = data;
      renderAll();
      const evtSource = new EventSource('./api/stream');
      evtSource.onmessage = (event) => {
        currentState = JSON.parse(event.data);
        renderAll();
      };
    })
    .catch(() => {
      startBrowserFallback();
    });
}
