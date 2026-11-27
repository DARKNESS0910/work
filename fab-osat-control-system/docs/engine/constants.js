(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SemiControlConstants = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

const STAGES = {
  1: {
    id: 1,
    code: 'DATA_CONNECT',
    name: '資料連通',
    enName: 'Data Connectivity',
    description: 'ECID 綁定 Fab/CP/OSAT/FT 全流程履歷，即時感測數據匯流，僅供查詢與人工檢視。',
    capabilities: { telemetry: true, alerts: false, autoHold: false, aiClosedLoop: false }
  },
  2: {
    id: 2,
    code: 'REALTIME_MONITOR',
    name: '即時監控',
    enName: 'Real-time Monitoring',
    description: '開啟跨站良率預警與 VM/PdM 建議提示（建議預警模式），由工程師確認後執行扣留或調參。',
    capabilities: { telemetry: true, alerts: true, autoHold: false, aiClosedLoop: false }
  },
  3: {
    id: 3,
    code: 'RULE_AUTOMATION',
    name: '規則自動化',
    enName: 'Rule Automation',
    description: '依 YMS 規則自動扣留異常批次 (Auto-HOLD)、Q-Time 優先派工與早期失效剔除。',
    capabilities: { telemetry: true, alerts: true, autoHold: true, aiClosedLoop: false }
  },
  4: {
    id: 4,
    code: 'AI_CLOSED_LOOP',
    name: 'AI 預測閉迴路',
    enName: 'AI Closed-Loop Control',
    description: 'VM+R2R 自動微調機台參數、PdM 動態避開劣化機台派工、自適應測試即時縮減工時。',
    capabilities: { telemetry: true, alerts: true, autoHold: true, aiClosedLoop: true }
  }
};

const MVP_MODES = {
  all: { id: 'all', name: '全廠域協同模式', focusArea: 'All Modules' },
  'mvp-yms': { id: 'mvp-yms', name: 'MVP-1：ECID + YMS 跨站扣留', focusArea: 'yms' },
  'mvp-r2r': { id: 'mvp-r2r', name: 'MVP-2：VM/R2R 蝕刻與翹曲補償', focusArea: 'r2r' },
  'mvp-rtd': { id: 'mvp-rtd', name: 'MVP-3：瓶頸 RTD 與 Q-Time 防護', focusArea: 'rtd' },
  'mvp-at': { id: 'mvp-at', name: 'MVP-4：自適應測試與失效剔除', focusArea: 'at' }
};

const SITES = [
  {
    id: 'Fab-TW',
    name: 'Fab-TW (新竹 3nm 先進節點)',
    type: 'Fab',
    capexPerWaferUsd: 16800,
    opCostIndex: 1.0,
    supplyChainLeadDays: 4,
    powerLimitWcm2: 145
  },
  {
    id: 'Fab-US',
    name: 'Fab-US (亞利桑那跨國擴廠)',
    type: 'Fab',
    capexPerWaferUsd: 21400,
    opCostIndex: 1.38,
    supplyChainLeadDays: 14,
    powerLimitWcm2: 140
  },
  {
    id: 'OSAT-TW',
    name: 'OSAT-TW (龍潭 CoWoS 先進封裝)',
    type: 'OSAT',
    capexPerWaferUsd: 4200,
    opCostIndex: 1.08,
    supplyChainLeadDays: 7,
    powerLimitWcm2: 160
  },
  {
    id: 'OSAT-MY',
    name: 'OSAT-MY (檳城高階終測基地)',
    type: 'OSAT',
    capexPerWaferUsd: 1850,
    opCostIndex: 0.86,
    supplyChainLeadDays: 9,
    powerLimitWcm2: 120
  }
];

const TEST_SUITE = [
  { id: 'dc', name: 'DC 電性參數測試', baseSec: 4.5, costUsd: 0.18, skippable: false },
  { id: 'scan', name: 'Scan / ATPG 結構掃描', baseSec: 8.0, costUsd: 0.34, skippable: false },
  { id: 'hs_io', name: '高頻 SerDes / RF 傳輸測試', baseSec: 18.5, costUsd: 0.92, skippable: true, adaptiveTag: 'prunable' },
  { id: 'thermal', name: '高功耗密度熱應力與 Burn-In', baseSec: 22.0, costUsd: 1.15, skippable: true, adaptiveTag: 'efc' },
  { id: 'bump', name: '微凸塊開路與訊號完整性驗證', baseSec: 9.0, costUsd: 0.45, skippable: true, adaptiveTag: 'prunable' }
];

function createInitialTools() {
  return [
    {
      id: 'EUV-01',
      name: 'EUV 微影機台 #01',
      site: 'Fab-TW',
      category: 'Litho',
      paramName: 'Exposure Dose',
      paramUnit: 'mJ/cm²',
      targetSetpoint: 32.0,
      actualSetpoint: 32.0,
      r2rOffset: 0.0,
      metricName: 'Critical Dimension (CD)',
      metricUnit: 'nm',
      metricTarget: 3.0,
      metricActual: 3.01,
      vmPredicted: 3.02,
      drift: 0.0,
      powerDensityWcm2: 128.4,
      coolingDeltaC: 4.2,
      rulHours: 420,
      rulMaxHours: 500,
      status: 'RUN',
      r2rEnabled: true,
      r2rGain: 0.55,
      utilizationPct: 91,
      pendingSuggestion: null
    },
    {
      id: 'ETCH-02',
      name: '電漿蝕刻機台 #02',
      site: 'Fab-TW',
      category: 'Etch',
      paramName: 'RF Source Power',
      paramUnit: 'W',
      targetSetpoint: 1200,
      actualSetpoint: 1200,
      r2rOffset: 0.0,
      metricName: 'Etch Depth',
      metricUnit: 'nm',
      metricTarget: 45.0,
      metricActual: 45.1,
      vmPredicted: 45.15,
      drift: 0.0,
      powerDensityWcm2: 118.0,
      coolingDeltaC: 5.1,
      rulHours: 360,
      rulMaxHours: 500,
      status: 'RUN',
      r2rEnabled: true,
      r2rGain: 0.5,
      utilizationPct: 87,
      pendingSuggestion: null
    },
    {
      id: 'ETCH-US01',
      name: '跨國擴廠蝕刻機 #US01',
      site: 'Fab-US',
      category: 'Etch',
      paramName: 'RF Source Power',
      paramUnit: 'W',
      targetSetpoint: 1200,
      actualSetpoint: 1205,
      r2rOffset: 0.0,
      metricName: 'Etch Depth',
      metricUnit: 'nm',
      metricTarget: 45.0,
      metricActual: 45.4,
      vmPredicted: 45.45,
      drift: 0.35,
      powerDensityWcm2: 124.5,
      coolingDeltaC: 6.4,
      rulHours: 295,
      rulMaxHours: 500,
      status: 'RUN',
      r2rEnabled: true,
      r2rGain: 0.45,
      utilizationPct: 79,
      pendingSuggestion: null
    },
    {
      id: 'BOND-01',
      name: 'CoWoS 熱壓混合鍵合機 #01',
      site: 'OSAT-TW',
      category: 'Packaging',
      paramName: 'Bonding Temp',
      paramUnit: '°C',
      targetSetpoint: 260.0,
      actualSetpoint: 260.0,
      r2rOffset: 0.0,
      metricName: 'Substrate Warpage',
      metricUnit: 'µm',
      metricTarget: 28.0,
      metricActual: 29.5,
      vmPredicted: 30.1,
      drift: 0.0,
      powerDensityWcm2: 136.0,
      coolingDeltaC: 7.2,
      rulHours: 310,
      rulMaxHours: 450,
      status: 'RUN',
      r2rEnabled: true,
      r2rGain: 0.6,
      utilizationPct: 96,
      pendingSuggestion: null
    },
    {
      id: 'ATE-01',
      name: '高階高速測試機台 #01',
      site: 'OSAT-MY',
      category: 'Test',
      paramName: 'Test Clock Freq',
      paramUnit: 'GHz',
      targetSetpoint: 6.4,
      actualSetpoint: 6.4,
      r2rOffset: 0.0,
      metricName: 'Test Cycle Time',
      metricUnit: 'sec/die',
      metricTarget: 40.0,
      metricActual: 62.0,
      vmPredicted: 62.0,
      drift: 0.0,
      powerDensityWcm2: 109.0,
      coolingDeltaC: 5.8,
      rulHours: 480,
      rulMaxHours: 600,
      status: 'RUN',
      r2rEnabled: false,
      r2rGain: 0.4,
      utilizationPct: 94,
      pendingSuggestion: null
    }
  ];
}

function createInitialLots() {
  return [
    {
      id: 'LOT-N3-801',
      product: 'AI-Accel-X100 (3nm)',
      site: 'Fab-TW',
      stage: 'FAB_LITHO',
      assignedTool: 'EUV-01',
      status: 'PROCESSING',
      priority: 'RUSH',
      qTimeRemainingMin: 42,
      qTimeLimitMin: 120,
      yieldPct: 93.4,
      warpageUm: 24.5,
      powerWcm2: 129.0,
      microBumpOpenPpm: 12,
      holdReason: null
    },
    {
      id: 'LOT-N3-802',
      product: 'AI-Accel-X100 (3nm)',
      site: 'Fab-TW',
      stage: 'FAB_ETCH',
      assignedTool: 'ETCH-02',
      status: 'QUEUED',
      priority: 'HIGH',
      qTimeRemainingMin: 26,
      qTimeLimitMin: 90,
      yieldPct: 92.8,
      warpageUm: 26.0,
      powerWcm2: 121.0,
      microBumpOpenPpm: 15,
      holdReason: null
    },
    {
      id: 'LOT-US-304',
      product: 'HPC-Compute-G4',
      site: 'Fab-US',
      stage: 'FAB_ETCH',
      assignedTool: 'ETCH-US01',
      status: 'QUEUED',
      priority: 'NORMAL',
      qTimeRemainingMin: 68,
      qTimeLimitMin: 120,
      yieldPct: 89.2,
      warpageUm: 27.2,
      powerWcm2: 124.5,
      microBumpOpenPpm: 19,
      holdReason: null
    },
    {
      id: 'LOT-COWOS-401',
      product: 'CoWoS-2.5D-HBM4',
      site: 'OSAT-TW',
      stage: 'OSAT_BOND',
      assignedTool: 'BOND-01',
      status: 'PROCESSING',
      priority: 'RUSH',
      qTimeRemainingMin: 19,
      qTimeLimitMin: 60,
      yieldPct: 91.5,
      warpageUm: 31.2,
      powerWcm2: 135.4,
      microBumpOpenPpm: 28,
      holdReason: null
    },
    {
      id: 'LOT-FT-905',
      product: 'AI-Accel-X100 (Final)',
      site: 'OSAT-MY',
      stage: 'FT_TEST',
      assignedTool: 'ATE-01',
      status: 'QUEUED',
      priority: 'HIGH',
      qTimeRemainingMin: 55,
      qTimeLimitMin: 150,
      yieldPct: 94.1,
      warpageUm: 25.8,
      powerWcm2: 112.0,
      microBumpOpenPpm: 10,
      holdReason: null
    }
  ];
}

function createInitialWaferDies() {
  // 6x6 grid with corners removed -> 28 active dies on Wafer W04
  const dies = [];
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 6; col++) {
      const isCorner = (row === 0 || row === 5) && (col === 0 || col === 5);
      const isSecondCorner =
        (row === 0 && (col === 1 || col === 4)) ||
        (row === 5 && (col === 1 || col === 4));
      if (isCorner || isSecondCorner) continue;

      const edgeDist = Math.hypot(row - 2.5, col - 2.5);
      const isHotEdge = edgeDist > 2.2;
      const ecid = `ECID-W04-R${row}C${col}`;

      let bin = 'PASS';
      let lithoCd = 3.0 + (row - 2.5) * 0.015;
      let etchDepth = 45.0 + (col - 2.5) * 0.08;
      let warpageUm = 24.0 + edgeDist * 3.4;
      let bumpResOhm = 0.42 + edgeDist * 0.04;
      let powerDensity = 122 + (row === 2 || row === 3 ? 9 : 0);

      if (row === 1 && col === 4) {
        bin = 'CTE_WARP';
        warpageUm = 48.6;
        bumpResOhm = 1.85;
      } else if (row === 4 && col === 2) {
        bin = 'ETCH_DRIFT';
        etchDepth = 49.4;
      } else if (row === 2 && col === 3) {
        bin = 'THERMAL_FAIL';
        powerDensity = 154.2;
      } else if (isHotEdge && row === 3 && col === 5) {
        bin = 'BUMP_OPEN';
        bumpResOhm = 3.9;
        warpageUm = 44.1;
      }

      const healthScore =
        bin === 'PASS'
          ? Math.max(0.75, +(0.98 - edgeDist * 0.04).toFixed(3))
          : 0.32;

      dies.push({
        ecid,
        lotId: 'LOT-COWOS-401',
        waferId: 'W04',
        row,
        col,
        bin,
        healthScore,
        stations: {
          fabLitho: { toolId: 'EUV-01', cdNm: +lithoCd.toFixed(2), doseMj: 32.0 },
          fabEtch: { toolId: 'ETCH-02', depthNm: +etchDepth.toFixed(2), rfPowerW: 1200 },
          cpProbe: { bin: bin === 'ETCH_DRIFT' ? 'FAIL_CP' : 'PASS_CP', leakageMa: +(1.2 + edgeDist * 0.15).toFixed(2), powerWcm2: +powerDensity.toFixed(1) },
          osatBond: { toolId: 'BOND-01', warpageUm: +warpageUm.toFixed(1), bumpResOhm: +bumpResOhm.toFixed(2), delaminationRisk: warpageUm > 40 ? 'HIGH' : 'LOW' },
          ftTest: { toolId: 'ATE-01', result: bin === 'PASS' ? 'PASS' : 'FAIL', skippedTests: [], testTimeSec: 62.0 }
        }
      });
    }
  }
  return dies;
}

  return {
    STAGES,
    MVP_MODES,
    SITES,
    TEST_SUITE,
    createInitialTools,
    createInitialLots,
    createInitialWaferDies
  };
});
