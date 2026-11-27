'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FabOsatControlEngine } = require('../src/engine/simulator');
const { createAppServer } = require('../src/server');

test('Stage 2 (Advisory) marks violating lot as PENDING_HOLD and provides R2R suggestion instead of auto-applying', () => {
  const engine = new FabOsatControlEngine({ rng: () => 0.5 });
  assert.equal(engine.getState().stage, 2);

  engine.injectFault('CTE_WARPAGE');
  const state = engine.getState();

  const cowosLot = state.lots.find((l) => l.id === 'LOT-COWOS-401');
  assert.equal(cowosLot.status, 'PENDING_HOLD');

  const bondTool = state.tools.find((t) => t.id === 'BOND-01');
  assert.ok(bondTool.pendingSuggestion, 'Stage 2 should surface pending R2R suggestion');

  // Engineer manually approves R2R suggestion
  engine.applyR2rSuggestion('BOND-01');
  const afterApply = engine.getState().tools.find((t) => t.id === 'BOND-01');
  assert.equal(afterApply.pendingSuggestion, null);
  assert.notEqual(afterApply.r2rOffset, 0);
});

test('Stage 3 (Rule Automation) automatically HOLDs violating lots', () => {
  const engine = new FabOsatControlEngine({ rng: () => 0.5 });
  engine.setStage(3);
  engine.injectFault('LITHO_DRIFT');

  const lithoLot = engine.getState().lots.find((l) => l.id === 'LOT-N3-801');
  assert.equal(lithoLot.status, 'HOLD');
  assert.ok(lithoLot.holdReason.includes('良率'));

  // Release after inspection
  engine.releaseLot('LOT-N3-801');
  const released = engine.getState().lots.find((l) => l.id === 'LOT-N3-801');
  assert.equal(released.status, 'QUEUED');
});

test('Stage 4 (AI Closed-Loop) auto-adjusts R2R parameters, reroutes away from degraded tools, and prunes adaptive tests', () => {
  const engine = new FabOsatControlEngine({ rng: () => 0.5 });
  engine.setStage(4);
  engine.injectFault('CTE_WARPAGE');

  const state = engine.getState();
  const bondTool = state.tools.find((t) => t.id === 'BOND-01');
  assert.notEqual(bondTool.r2rOffset, 0, 'Stage 4 should auto-apply R2R offset');
  assert.equal(bondTool.pendingSuggestion, null);

  // Adaptive testing saves time in Stage 4
  assert.ok(state.adaptiveTestMetrics.timeSavedPct > 15);
  assert.ok(state.adaptiveTestMetrics.prunedDieCount > 0);
  assert.ok(state.adaptiveTestMetrics.earlyFailCulledCount > 0);

  // PdM thermal fault triggers WARN & YMS auto-HOLD on LOT-N3-802; once released, AI RTD reroutes away from WARN ETCH-02
  engine.injectFault('POWER_THERMAL');
  const etch02 = engine.getState().tools.find((t) => t.id === 'ETCH-02');
  assert.equal(etch02.status, 'WARN');
  assert.equal(engine.getState().lots.find((l) => l.id === 'LOT-N3-802').status, 'HOLD');

  engine.releaseLot('LOT-N3-802');
  engine.tick();
  const lot802 = engine.getState().lots.find((l) => l.id === 'LOT-N3-802');
  assert.equal(lot802.assignedTool, 'ETCH-US01', 'AI RTD should reroute away from degraded ETCH-02');
  assert.equal(lot802.status, 'PROCESSING');
});

test('ECID traceability links Fab, CP, OSAT, and FT station genealogy', () => {
  const engine = new FabOsatControlEngine({ rng: () => 0.5 });
  const die = engine.getDieByEcid('ECID-W04-R1C4');
  assert.equal(die.bin, 'CTE_WARP');
  assert.ok(die.stations.fabLitho.cdNm > 0);
  assert.ok(die.stations.fabEtch.depthNm > 0);
  assert.ok(die.stations.cpProbe.powerWcm2 > 0);
  assert.ok(die.stations.osatBond.warpageUm > 40);
  assert.equal(die.stations.ftTest.result, 'FAIL');
});

test('HTTP Server API handles state, stage control, ECID query, and fault injection', async () => {
  const { server } = createAppServer({ autoTick: false });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const resState = await fetch(`${baseUrl}/api/state`);
    assert.equal(resState.status, 200);
    const initial = await resState.json();
    assert.equal(initial.stage, 2);

    const resStage = await fetch(`${baseUrl}/api/control/stage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage: 4 })
    });
    assert.equal(resStage.status, 200);
    const updated = await resStage.json();
    assert.equal(updated.stage, 4);

    const resEcid = await fetch(`${baseUrl}/api/ecid/ECID-W04-R1C4`);
    assert.equal(resEcid.status, 200);
    const die = await resEcid.json();
    assert.equal(die.ecid, 'ECID-W04-R1C4');

    const resEngineAsset = await fetch(`${baseUrl}/engine/simulator.js`);
    assert.equal(resEngineAsset.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('UMD browser bundle executes cleanly without CommonJS module (GitHub Pages static mode)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');

  const sandbox = {};
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const constantsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'engine', 'constants.js'), 'utf8');
  const simSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'engine', 'simulator.js'), 'utf8');

  vm.runInContext(constantsSrc, sandbox);
  vm.runInContext(simSrc, sandbox);

  const engine = new sandbox.SemiControlEngine.FabOsatControlEngine({ rng: () => 0.5 });
  engine.setStage(4);
  engine.injectFault('CTE_WARPAGE');
  assert.equal(engine.getState().stage, 4);
  assert.ok(engine.getState().adaptiveTestMetrics.timeSavedPct > 15);
});
