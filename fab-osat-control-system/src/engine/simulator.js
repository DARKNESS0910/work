(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./constants'));
  } else {
    root.SemiControlEngine = factory(root.SemiControlConstants);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants) {
  'use strict';

  const {
    STAGES,
    MVP_MODES,
    SITES,
    TEST_SUITE,
    createInitialTools,
    createInitialLots,
    createInitialWaferDies
  } = constants;

class FabOsatControlEngine {
  constructor(options = {}) {
    this.rng = typeof options.rng === 'function' ? options.rng : Math.random;
    this.reset();
  }

  reset() {
    this.tickCount = 0;
    this.stage = 2; // Start at Stage 2 (Real-time Monitoring / Advisory) per rollout principle
    this.mvpFocus = 'all';
    this.rtdPolicy = 'AI_BOTTLENECK_AWARE'; // 'FIFO' | 'QTIME_FIRST' | 'AI_BOTTLENECK_AWARE'
    this.ymsRules = {
      minYieldPct: 88.0,
      maxWarpageUm: 40.0,
      maxPowerWcm2: 145.0,
      maxMicroBumpOpenPpm: 60
    };
    this.adaptiveTestConfig = {
      earlyFailCulling: true,
      adaptivePruning: true,
      confidenceThreshold: 0.92
    };

    this.tools = createInitialTools();
    this.lots = createInitialLots();
    this.dies = createInitialWaferDies();
    this.sites = SITES.map((s) => ({ ...s }));
    this.events = [];
    this.telemetryHistory = [];

    this._recomputeAdaptiveTestMetrics();
    this._recordEvent('INFO', 'SYSTEM', '系統初始化完成：目前處於「階段 2：即時監控（建議預警模式）」，可切換至規則自動化或 AI 閉迴路。');
    this._snapshotTelemetry();
  }

  _recordEvent(severity, moduleName, message, meta = {}) {
    const entry = {
      id: `EVT-${this.tickCount}-${this.events.length + 1}`,
      tick: this.tickCount,
      timestamp: new Date().toISOString(),
      severity, // 'INFO' | 'WARN' | 'ACTION' | 'CRITICAL'
      module: moduleName,
      message,
      meta
    };
    this.events.unshift(entry);
    if (this.events.length > 60) {
      this.events.length = 60;
    }
  }

  _capabilities() {
    return STAGES[this.stage].capabilities;
  }

  _recomputeAdaptiveTestMetrics() {
    const baseSec = TEST_SUITE.reduce((acc, item) => acc + item.baseSec, 0);
    const baseCost = TEST_SUITE.reduce((acc, item) => acc + item.costUsd, 0);
    const caps = this._capabilities();
    const atActiveInStage = this.stage >= 3 || this.mvpFocus === 'mvp-at';

    const failingDies = this.dies.filter((d) => d.bin !== 'PASS').length;
    const healthyHighConfDies = this.dies.filter(
      (d) => d.bin === 'PASS' && d.healthScore >= this.adaptiveTestConfig.confidenceThreshold
    ).length;
    const totalDies = this.dies.length || 1;

    let totalActualSec = 0;
    let totalActualCost = 0;

    for (const die of this.dies) {
      let dieSec = baseSec;
      let dieCost = baseCost;
      const skipped = [];

      if (atActiveInStage) {
        if (this.adaptiveTestConfig.earlyFailCulling && die.bin !== 'PASS') {
          // Early fail culling skips thermal burn-in & high-freq RF once early scan/ECID flags defect
          for (const t of TEST_SUITE) {
            if (t.adaptiveTag === 'efc' || t.id === 'hs_io') {
              dieSec -= t.baseSec;
              dieCost -= t.costUsd;
              skipped.push(t.id);
            }
          }
        } else if (
          caps.aiClosedLoop &&
          this.adaptiveTestConfig.adaptivePruning &&
          die.healthScore >= this.adaptiveTestConfig.confidenceThreshold
        ) {
          // Adaptive pruning skips redundant micro-bump / partial high-freq when ECID Fab+CP confidence is ultra-high
          for (const t of TEST_SUITE) {
            if (t.adaptiveTag === 'prunable') {
              const factor = t.id === 'hs_io' ? 0.45 : 1.0;
              dieSec -= t.baseSec * factor;
              dieCost -= t.costUsd * factor;
              skipped.push(t.id);
            }
          }
        }
      }

      die.stations.ftTest.skippedTests = skipped;
      die.stations.ftTest.testTimeSec = +Math.max(12.5, dieSec).toFixed(2);
      totalActualSec += die.stations.ftTest.testTimeSec;
      totalActualCost += Math.max(0.52, dieCost);
    }

    const avgSec = +(totalActualSec / totalDies).toFixed(2);
    const avgCost = +(totalActualCost / totalDies).toFixed(2);
    const timeSavedPct = +(((baseSec - avgSec) / baseSec) * 100).toFixed(1);
    const uphGainPct = avgSec > 0 ? +(((baseSec / avgSec) - 1) * 100).toFixed(1) : 0;

    // Escaped defect DPPM trades off slightly as confidenceThreshold lowers below 0.90
    const thresholdSlack = Math.max(0, 0.96 - this.adaptiveTestConfig.confidenceThreshold);
    const escapedDppm =
      atActiveInStage && this.adaptiveTestConfig.adaptivePruning && caps.aiClosedLoop
        ? Math.round(18 + thresholdSlack * 650)
        : 12;

    const ateTool = this.tools.find((t) => t.id === 'ATE-01');
    if (ateTool) {
      ateTool.metricActual = avgSec;
    }

    this.adaptiveTestMetrics = {
      baselineSec: +baseSec.toFixed(1),
      actualSec: avgSec,
      timeSavedPct,
      baselineCostUsd: +baseCost.toFixed(2),
      actualCostUsd: avgCost,
      costSavedPerDieUsd: +(baseCost - avgCost).toFixed(2),
      uphGainPct,
      escapedDppm,
      earlyFailCulledCount: atActiveInStage && this.adaptiveTestConfig.earlyFailCulling ? failingDies : 0,
      prunedDieCount: atActiveInStage && caps.aiClosedLoop && this.adaptiveTestConfig.adaptivePruning ? healthyHighConfDies : 0
    };
  }

  _snapshotTelemetry() {
    const avgYield = +(
      this.lots.reduce((sum, l) => sum + l.yieldPct, 0) / (this.lots.length || 1)
    ).toFixed(2);
    const bondTool = this.tools.find((t) => t.id === 'BOND-01');
    const euvTool = this.tools.find((t) => t.id === 'EUV-01');
    const holdCount = this.lots.filter((l) => l.status === 'HOLD').length;

    this.telemetryHistory.push({
      tick: this.tickCount,
      avgYield,
      warpageUm: bondTool ? +bondTool.metricActual.toFixed(2) : 28,
      lithoCdNm: euvTool ? +euvTool.metricActual.toFixed(3) : 3.0,
      testTimeSec: this.adaptiveTestMetrics.actualSec,
      holdCount
    });
    if (this.telemetryHistory.length > 30) {
      this.telemetryHistory.shift();
    }
  }

  // ---- Control Actions ----

  setStage(stageId) {
    const id = Number(stageId);
    if (!STAGES[id]) {
      throw new Error(`Invalid stage id: ${stageId}`);
    }
    this.stage = id;
    this._recomputeAdaptiveTestMetrics();
    this._recordEvent(
      'ACTION',
      'MATURITY',
      `切換落地階段至「階段 ${id}：${STAGES[id].name} (${STAGES[id].enName})」`
    );
    return this.getState();
  }

  setMvpFocus(mvpId) {
    if (!MVP_MODES[mvpId]) {
      throw new Error(`Invalid MVP mode: ${mvpId}`);
    }
    this.mvpFocus = mvpId;
    this._recomputeAdaptiveTestMetrics();
    this._recordEvent('ACTION', 'MVP', `切換單一痛點聚焦模式：${MVP_MODES[mvpId].name}`);
    return this.getState();
  }

  setR2rParams(toolId, { r2rEnabled, r2rGain, targetSetpoint }) {
    const tool = this.tools.find((t) => t.id === toolId);
    if (!tool) throw new Error(`Tool not found: ${toolId}`);

    if (typeof r2rEnabled === 'boolean') tool.r2rEnabled = r2rEnabled;
    if (typeof r2rGain === 'number' && !Number.isNaN(r2rGain)) {
      tool.r2rGain = Math.min(0.95, Math.max(0.05, +r2rGain.toFixed(2)));
    }
    if (typeof targetSetpoint === 'number' && !Number.isNaN(targetSetpoint)) {
      tool.targetSetpoint = +targetSetpoint.toFixed(2);
    }

    this._recordEvent(
      'ACTION',
      'VM/R2R',
      `更新機台 ${tool.id} R2R 參數 (Enabled=${tool.r2rEnabled}, Gain=${tool.r2rGain}, Target=${tool.targetSetpoint}${tool.paramUnit})`
    );
    return this.getState();
  }

  applyR2rSuggestion(toolId) {
    const tool = this.tools.find((t) => t.id === toolId);
    if (!tool) throw new Error(`Tool not found: ${toolId}`);
    if (!tool.pendingSuggestion) {
      throw new Error(`No pending R2R suggestion for tool: ${toolId}`);
    }
    const { delta } = tool.pendingSuggestion;
    tool.r2rOffset = +(tool.r2rOffset + delta).toFixed(3);
    tool.actualSetpoint = +(tool.targetSetpoint + tool.r2rOffset).toFixed(3);
    // Immediate correction feedback on metric
    tool.drift = +(tool.drift * 0.25).toFixed(3);
    tool.metricActual = +(tool.metricTarget + tool.drift).toFixed(3);
    tool.pendingSuggestion = null;

    this._recordEvent(
      'ACTION',
      'VM/R2R',
      `人工核准並套用 ${tool.id} R2R 補償偏移 (${delta >= 0 ? '+' : ''}${delta} ${tool.paramUnit})`
    );
    return this.getState();
  }

  setToolMaintenance(toolId, action) {
    const tool = this.tools.find((t) => t.id === toolId);
    if (!tool) throw new Error(`Tool not found: ${toolId}`);

    if (action === 'PM_NOW') {
      tool.status = 'PM';
      tool.rulHours = tool.rulMaxHours;
      tool.coolingDeltaC = 4.0;
      tool.drift = 0;
      tool.metricActual = tool.metricTarget;
      tool.pendingSuggestion = null;
      this._recordEvent('ACTION', 'PdM', `執行預防性維護 (PM)：${tool.id} 剩餘壽命重置為 ${tool.rulHours} 小時`);
    } else if (action === 'RESUME') {
      tool.status = 'RUN';
      this._recordEvent('ACTION', 'PdM', `機台 ${tool.id} 完成維護並恢復投產 (RUN)`);
    } else if (action === 'BOOST_COOLING') {
      tool.coolingDeltaC = +Math.max(3.2, tool.coolingDeltaC - 2.1).toFixed(1);
      tool.powerDensityWcm2 = +Math.max(95, tool.powerDensityWcm2 - 11.5).toFixed(1);
      this._recordEvent('ACTION', 'THERMAL', `強化機台 ${tool.id} 液冷散熱迴路，溫升 ΔT 降至 ${tool.coolingDeltaC}°C`);
    } else {
      throw new Error(`Unknown maintenance action: ${action}`);
    }
    return this.getState();
  }

  updateYmsRules(rules) {
    for (const key of ['minYieldPct', 'maxWarpageUm', 'maxPowerWcm2', 'maxMicroBumpOpenPpm']) {
      if (typeof rules[key] === 'number' && !Number.isNaN(rules[key])) {
        this.ymsRules[key] = rules[key];
      }
    }
    this._recordEvent(
      'ACTION',
      'YMS',
      `更新 YMS 扣留規則：良率下限 ${this.ymsRules.minYieldPct}%、翹曲上限 ${this.ymsRules.maxWarpageUm}µm、功耗上限 ${this.ymsRules.maxPowerWcm2}W/cm²`
    );
    return this.getState();
  }

  holdLot(lotId, reason = '人工手動扣留 (Manual HOLD)') {
    const lot = this.lots.find((l) => l.id === lotId);
    if (!lot) throw new Error(`Lot not found: ${lotId}`);
    lot.status = 'HOLD';
    lot.holdReason = reason;
    this._recordEvent('WARN', 'YMS', `批次 ${lot.id} 已扣留 (HOLD)：${reason}`);
    return this.getState();
  }

  releaseLot(lotId) {
    const lot = this.lots.find((l) => l.id === lotId);
    if (!lot) throw new Error(`Lot not found: ${lotId}`);
    lot.status = 'QUEUED';
    lot.holdReason = null;
    lot.yieldPct = Math.max(lot.yieldPct, this.ymsRules.minYieldPct + 1.2);
    lot.warpageUm = Math.min(lot.warpageUm, this.ymsRules.maxWarpageUm - 4.0);
    lot.powerWcm2 = Math.min(lot.powerWcm2, this.ymsRules.maxPowerWcm2 - 8.0);
    this._recordEvent('ACTION', 'YMS', `工程師複檢放行批次 ${lot.id} (RELEASED → QUEUED)`);
    return this.getState();
  }

  setRtdPolicy(policy) {
    if (!['FIFO', 'QTIME_FIRST', 'AI_BOTTLENECK_AWARE'].includes(policy)) {
      throw new Error(`Invalid RTD policy: ${policy}`);
    }
    this.rtdPolicy = policy;
    this._recordEvent('ACTION', 'RTD', `切換即時派工策略為：${policy}`);
    return this.getState();
  }

  dispatchLot(lotId, targetToolId) {
    const lot = this.lots.find((l) => l.id === lotId);
    if (!lot) throw new Error(`Lot not found: ${lotId}`);
    if (lot.status === 'HOLD') {
      throw new Error(`Cannot dispatch HOLD lot: ${lotId}`);
    }
    if (targetToolId) {
      const tool = this.tools.find((t) => t.id === targetToolId);
      if (!tool) throw new Error(`Tool not found: ${targetToolId}`);
      if (tool.status === 'PM' || tool.status === 'DOWN') {
        throw new Error(`Target tool ${targetToolId} is unavailable (${tool.status})`);
      }
      lot.assignedTool = tool.id;
      lot.site = tool.site;
    }
    lot.status = 'PROCESSING';
    this._recordEvent('ACTION', 'RTD', `即時派工：批次 ${lot.id} 已指派至機台 ${lot.assignedTool} 執行加工`);
    return this.getState();
  }

  setAdaptiveTestConfig(cfg) {
    if (typeof cfg.earlyFailCulling === 'boolean') {
      this.adaptiveTestConfig.earlyFailCulling = cfg.earlyFailCulling;
    }
    if (typeof cfg.adaptivePruning === 'boolean') {
      this.adaptiveTestConfig.adaptivePruning = cfg.adaptivePruning;
    }
    if (typeof cfg.confidenceThreshold === 'number' && !Number.isNaN(cfg.confidenceThreshold)) {
      this.adaptiveTestConfig.confidenceThreshold = Math.min(0.99, Math.max(0.75, +cfg.confidenceThreshold.toFixed(2)));
    }
    this._recomputeAdaptiveTestMetrics();
    this._recordEvent(
      'ACTION',
      'ADAPTIVE_TEST',
      `更新自適應測試設定：EarlyFail=${this.adaptiveTestConfig.earlyFailCulling}, Prune=${this.adaptiveTestConfig.adaptivePruning}, 信心門檻=${this.adaptiveTestConfig.confidenceThreshold}`
    );
    return this.getState();
  }

  injectFault(faultType) {
    switch (faultType) {
      case 'LITHO_DRIFT': {
        const euv = this.tools.find((t) => t.id === 'EUV-01');
        euv.drift = 0.42;
        euv.metricActual = +(euv.metricTarget + euv.drift).toFixed(2);
        euv.vmPredicted = +(euv.metricActual + 0.05).toFixed(2);
        const lot = this.lots.find((l) => l.id === 'LOT-N3-801');
        if (lot) lot.yieldPct = 85.4;
        // Bind faulty dies in wafer map
        this.dies.slice(0, 3).forEach((d) => {
          d.bin = 'LITHO_CD';
          d.healthScore = 0.28;
          d.stations.fabLitho.cdNm = 3.45;
        });
        this._recordEvent('CRITICAL', 'FAULT_INJECT', '注入異常：EUV-01 微影聚焦/劑量漂移，CD 超出物理極限並影響 ECID 晶粒良率！');
        break;
      }
      case 'CTE_WARPAGE': {
        const bond = this.tools.find((t) => t.id === 'BOND-01');
        bond.drift = 16.5;
        bond.metricActual = +(bond.metricTarget + bond.drift).toFixed(1);
        bond.vmPredicted = +(bond.metricActual + 1.4).toFixed(1);
        const lot = this.lots.find((l) => l.id === 'LOT-COWOS-401');
        if (lot) {
          lot.warpageUm = 46.8;
          lot.microBumpOpenPpm = 88;
          lot.yieldPct = 86.2;
        }
        this.dies.slice(6, 9).forEach((d) => {
          d.bin = 'CTE_WARP';
          d.healthScore = 0.25;
          d.stations.osatBond.warpageUm = 47.2;
          d.stations.osatBond.bumpResOhm = 2.4;
          d.stations.osatBond.delaminationRisk = 'HIGH';
        });
        this._recordEvent('CRITICAL', 'FAULT_INJECT', '注入異常：異質材質熱膨脹 (CTE) 失配導致基板翹曲飆升至 46.8µm，伴隨微凸塊開路風險！');
        break;
      }
      case 'POWER_THERMAL': {
        const etch = this.tools.find((t) => t.id === 'ETCH-02');
        etch.powerDensityWcm2 = 158.0;
        etch.coolingDeltaC = 11.4;
        etch.rulHours = Math.min(etch.rulHours, 42);
        etch.status = 'WARN';
        const lot = this.lots.find((l) => l.id === 'LOT-N3-802');
        if (lot) lot.powerWcm2 = 152.5;
        this._recordEvent('CRITICAL', 'FAULT_INJECT', '注入異常：高算力晶片功耗密度驟升與散熱瓶頸，ETCH-02 溫升 ΔT 達 11.4°C 且 RUL 急劇下降！');
        break;
      }
      case 'QTIME_CRISIS': {
        this.lots.forEach((l) => {
          if (l.status === 'QUEUED') {
            l.qTimeRemainingMin = Math.min(l.qTimeRemainingMin, 9);
          }
        });
        this._recordEvent('CRITICAL', 'FAULT_INJECT', '注入異常：先進封裝與蝕刻瓶頸排隊阻塞，多個批次 Q-Time 剩餘低於 10 分鐘！');
        break;
      }
      default:
        throw new Error(`Unknown fault type: ${faultType}`);
    }

    this._recomputeAdaptiveTestMetrics();
    // Run one immediate evaluation pass so stage-appropriate reactions fire immediately
    this.tick({ advanceClockOnly: false });
    return this.getState();
  }

  // ---- Simulation Tick ----

  tick() {
    this.tickCount += 1;
    const caps = this._capabilities();

    // 1. Update Tool Sensors, VM predictions, R2R control & PdM
    for (const tool of this.tools) {
      if (tool.status === 'PM' || tool.status === 'DOWN') continue;

      // Natural minor drift + wear
      const noise = (this.rng() - 0.45) * 0.08;
      if (tool.category === 'Packaging') {
        tool.drift = +(tool.drift + (this.rng() - 0.38) * 0.9).toFixed(2);
        tool.metricActual = +(tool.metricTarget + tool.drift).toFixed(2);
        tool.vmPredicted = +(tool.metricActual + (this.rng() - 0.4) * 0.6).toFixed(2);
      } else if (tool.category === 'Litho' || tool.category === 'Etch') {
        tool.drift = +(tool.drift + noise).toFixed(3);
        tool.metricActual = +(tool.metricTarget + tool.drift).toFixed(3);
        tool.vmPredicted = +(tool.metricActual + noise * 0.5).toFixed(3);
      }

      // PdM RUL decay accelerated by coolingDeltaC
      const thermalWearFactor = tool.coolingDeltaC > 8 ? 6 : 1.5;
      tool.rulHours = Math.max(0, +(tool.rulHours - thermalWearFactor).toFixed(1));

      if (tool.rulHours <= 45 && tool.status === 'RUN') {
        tool.status = 'WARN';
        if (caps.alerts) {
          this._recordEvent('WARN', 'PdM', `預警：機台 ${tool.id} 預測剩餘壽命 (RUL) 僅剩 ${tool.rulHours} 小時，建議安排維護或避開派工。`);
        }
      }

      if (caps.aiClosedLoop && tool.rulHours <= 15 && tool.status !== 'PM') {
        tool.status = 'PM';
        tool.rulHours = tool.rulMaxHours;
        tool.coolingDeltaC = 4.0;
        this._recordEvent('ACTION', 'PdM', `AI 閉迴路自動切換 ${tool.id} 進入預防性維護窗口，防止非計畫停機。`);
      }

      // VM + R2R Control
      const absDrift = Math.abs(tool.vmPredicted - tool.metricTarget);
      const driftThreshold = tool.category === 'Packaging' ? 3.0 : 0.12;

      if (tool.r2rEnabled && absDrift >= driftThreshold && tool.category !== 'Test') {
        const error = tool.vmPredicted - tool.metricTarget;
        // Compensation sensitivity mapping
        const scale = tool.category === 'Litho' ? -1.8 : tool.category === 'Etch' ? -14.0 : -0.65;
        const suggestedDelta = +(error * tool.r2rGain * scale).toFixed(2);

        if (caps.aiClosedLoop) {
          tool.r2rOffset = +(tool.r2rOffset + suggestedDelta).toFixed(2);
          tool.actualSetpoint = +(tool.targetSetpoint + tool.r2rOffset).toFixed(2);
          tool.drift = +(tool.drift * 0.35).toFixed(3);
          tool.metricActual = +(tool.metricTarget + tool.drift).toFixed(3);
          tool.pendingSuggestion = null;
          this._recordEvent(
            'ACTION',
            'VM/R2R',
            `AI 閉迴路自動微調 ${tool.id} ${tool.paramName} (${suggestedDelta >= 0 ? '+' : ''}${suggestedDelta} ${tool.paramUnit})，抑制 ${tool.metricName} 漂移。`
          );
        } else if (caps.alerts) {
          tool.pendingSuggestion = {
            delta: suggestedDelta,
            reason: `VM 預測 ${tool.metricName}=${tool.vmPredicted}${tool.metricUnit} 偏離目標 ${tool.metricTarget}${tool.metricUnit}`,
            predictedImprovement: `預估拉回誤差 ${Math.round(tool.r2rGain * 100)}%`
          };
        }
      } else {
        tool.pendingSuggestion = null;
      }
    }

    // 2. YMS Cross-Station Check & Auto-HOLD / Pending HOLD
    for (const lot of this.lots) {
      if (lot.status === 'HOLD' || lot.status === 'COMPLETED') continue;

      // Subtle lot yield response from assigned tool health
      const tool = this.tools.find((t) => t.id === lot.assignedTool);
      if (tool && tool.category === 'Packaging') {
        lot.warpageUm = +Math.max(20, tool.metricActual).toFixed(1);
      }

      const violationReasons = [];
      if (lot.yieldPct < this.ymsRules.minYieldPct) {
        violationReasons.push(`良率 ${lot.yieldPct}% < ${this.ymsRules.minYieldPct}%`);
      }
      if (lot.warpageUm > this.ymsRules.maxWarpageUm) {
        violationReasons.push(`翹曲 ${lot.warpageUm}µm > ${this.ymsRules.maxWarpageUm}µm`);
      }
      if (lot.powerWcm2 > this.ymsRules.maxPowerWcm2) {
        violationReasons.push(`功耗密度 ${lot.powerWcm2}W/cm² > ${this.ymsRules.maxPowerWcm2}W/cm²`);
      }
      if (lot.microBumpOpenPpm > this.ymsRules.maxMicroBumpOpenPpm) {
        violationReasons.push(`微凸塊開路 ${lot.microBumpOpenPpm}ppm > ${this.ymsRules.maxMicroBumpOpenPpm}ppm`);
      }

      if (violationReasons.length > 0) {
        const reasonStr = violationReasons.join('；');
        if (caps.autoHold) {
          lot.status = 'HOLD';
          lot.holdReason = reasonStr;
          this._recordEvent('CRITICAL', 'YMS_AUTO_HOLD', `YMS 規則觸發自動扣留 (Auto-HOLD) 批次 ${lot.id}：${reasonStr}`);
        } else if (caps.alerts && lot.status !== 'PENDING_HOLD') {
          lot.status = 'PENDING_HOLD';
          lot.holdReason = reasonStr;
          this._recordEvent('WARN', 'YMS_ADVISORY', `建議預警：批次 ${lot.id} 觸發異常 (${reasonStr})，請工程師確認是否 HOLD。`);
        }
      }
    }

    // 3. RTD & Q-Time Management
    for (const lot of this.lots) {
      if (lot.status === 'QUEUED') {
        lot.qTimeRemainingMin = Math.max(0, lot.qTimeRemainingMin - 3);
      } else if (lot.status === 'PROCESSING') {
        // Recover slight yield if tool is stable
        const tool = this.tools.find((t) => t.id === lot.assignedTool);
        if (tool && tool.status === 'RUN' && Math.abs(tool.drift) < 0.15 && lot.yieldPct < 96.5) {
          lot.yieldPct = +(lot.yieldPct + 0.3).toFixed(1);
        }
      }
    }

    if (caps.autoHold || caps.aiClosedLoop) {
      const queuedLots = this.lots.filter((l) => l.status === 'QUEUED');
      if (queuedLots.length > 0) {
        queuedLots.sort((a, b) => {
          if (this.rtdPolicy === 'QTIME_FIRST') {
            return a.qTimeRemainingMin - b.qTimeRemainingMin;
          }
          if (this.rtdPolicy === 'AI_BOTTLENECK_AWARE') {
            const scoreA = a.qTimeRemainingMin - (a.priority === 'RUSH' ? 25 : a.priority === 'HIGH' ? 12 : 0);
            const scoreB = b.qTimeRemainingMin - (b.priority === 'RUSH' ? 25 : b.priority === 'HIGH' ? 12 : 0);
            return scoreA - scoreB;
          }
          return 0; // FIFO
        });

        for (const lot of queuedLots) {
          const currentTool = this.tools.find((t) => t.id === lot.assignedTool);
          // In Stage 4 AI Closed Loop, reroute away from WARN/PM tools automatically
          if (caps.aiClosedLoop && this.rtdPolicy === 'AI_BOTTLENECK_AWARE' && currentTool && currentTool.status !== 'RUN') {
            const healthyAlt = this.tools.find(
              (t) => t.category === currentTool.category && t.status === 'RUN' && t.id !== currentTool.id
            );
            if (healthyAlt) {
              lot.assignedTool = healthyAlt.id;
              lot.site = healthyAlt.site;
              lot.status = 'PROCESSING';
              this._recordEvent(
                'ACTION',
                'RTD',
                `AI 派工避開劣化機台 ${currentTool.id}，將批次 ${lot.id} 改派至 ${healthyAlt.id}。`
              );
              continue;
            }
          }
          if (lot.qTimeRemainingMin <= 18 && currentTool && currentTool.status === 'RUN') {
            lot.status = 'PROCESSING';
            this._recordEvent(
              'ACTION',
              'RTD',
              `RTD 緊急派工：批次 ${lot.id} (Q-Time 剩餘 ${lot.qTimeRemainingMin} 分) 優先插隊進入 ${currentTool.id}。`
            );
          }
        }
      }
    }

    this._recomputeAdaptiveTestMetrics();
    this._snapshotTelemetry();
    return this.getState();
  }

  getDieByEcid(ecid) {
    const die = this.dies.find((d) => d.ecid === ecid);
    if (!die) throw new Error(`ECID not found: ${ecid}`);
    return die;
  }

  getState() {
    const avgYield = +(
      this.lots.reduce((sum, l) => sum + l.yieldPct, 0) / (this.lots.length || 1)
    ).toFixed(2);
    const holdLots = this.lots.filter((l) => l.status === 'HOLD').length;
    const pendingHoldLots = this.lots.filter((l) => l.status === 'PENDING_HOLD').length;
    const qTimeAlerts = this.lots.filter((l) => l.status === 'QUEUED' && l.qTimeRemainingMin <= 20).length;
    const avgOee = +(
      this.tools.reduce((sum, t) => sum + (t.status === 'PM' ? 0 : t.utilizationPct), 0) / this.tools.length
    ).toFixed(1);

    return {
      tickCount: this.tickCount,
      stage: this.stage,
      stageInfo: STAGES[this.stage],
      stages: Object.values(STAGES),
      mvpFocus: this.mvpFocus,
      mvpModes: Object.values(MVP_MODES),
      rtdPolicy: this.rtdPolicy,
      ymsRules: { ...this.ymsRules },
      adaptiveTestConfig: { ...this.adaptiveTestConfig },
      adaptiveTestMetrics: { ...this.adaptiveTestMetrics },
      testSuite: TEST_SUITE,
      kpis: {
        avgYield,
        avgOee,
        holdLots,
        pendingHoldLots,
        qTimeAlerts,
        testTimeSavedPct: this.adaptiveTestMetrics.timeSavedPct,
        escapedDppm: this.adaptiveTestMetrics.escapedDppm
      },
      sites: this.sites,
      tools: this.tools,
      lots: this.lots,
      dies: this.dies,
      telemetryHistory: this.telemetryHistory,
      events: this.events
    };
  }
}

  return { FabOsatControlEngine };
});
