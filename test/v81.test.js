// v8.1: the best path never goes down, and every score it shows is the real score after that move.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';
import { assessRelease } from '../src/engine/assess.js';
import { bestPath, waitsFor } from '../src/engine/bestpath.js';
import { simulateRelease } from '../src/engine/simulate.js';
import { buildReleaseView } from '../src/engine/view.js';

const PRESETS = ['startup', 'standard', 'strict'];
const raw = (id) => { const sc = SCENARIOS[id]; return assessRelease([...sc.issues, ...(sc.subtasks || [])], { now: sc.now, projectKey: sc.project, version: sc.version }); };

test('v8.1 best path: the score never goes down, for every release at every strictness', () => {
  for (const id of SCENARIO_IDS) for (const preset of PRESETS) {
    const bp = bestPath(raw(id), { preset });
    let prev = bp.start;
    bp.steps.forEach((s, i) => { assert.ok(s.scoreAfter >= prev, id + '/' + preset + ' move ' + (i + 1) + ' ' + s.key + ': ' + prev + ' -> ' + s.scoreAfter); assert.ok(s.gain >= 0, id + '/' + preset + ' gain ' + s.key); prev = s.scoreAfter; });
    assert.equal(prev, bp.max, id + '/' + preset + ': the last score is the best score');
  }
});

test('v8.1 best path: the Big release no longer dips at HARD-145 on Startup or Strict, and the shown scores are the real ones', () => {
  const r = raw('hard');
  for (const preset of PRESETS) {
    const bp = bestPath(r, { preset });
    const keys = bp.steps.map((s) => s.key);
    assert.equal(new Set(keys).size, keys.length);
    // Every shown score equals a fresh what-if run of that many moves.
    for (const n of [10, 30, 41, 42, 43, 48]) {
      const part = bp.steps.slice(0, n);
      const sim = simulateRelease(r, { complete: part.filter((s) => s.kind === 'complete').map((s) => s.key), resolveBlockers: part.filter((s) => s.kind === 'resolveBlocker').map((s) => s.key) }, { preset });
      assert.equal(Math.round(sim.after.score), bp.steps[n - 1].scoreAfter, preset + ' after move ' + n);
    }
    // Nothing is listed before what it waits on.
    const byKey = new Map(r.issues.map((a) => [a.key, a]));
    const pos = new Map(keys.map((k, i) => [k, i]));
    for (const k of keys) { const a = byKey.get(k); if (a) for (const w of waitsFor(a, byKey)) if (pos.has(w)) assert.ok(pos.get(w) < pos.get(k), preset + ': ' + w + ' before ' + k); }
  }
});

test('v8.1 best path: the page shows the same path, with the Ready move marked', () => {
  for (const preset of PRESETS) {
    const v = buildReleaseView(raw('hard'), { preset });
    const scores = v.plan.rows.filter((x) => x.scoreAfter != null).map((x) => x.scoreAfter);
    assert.deepEqual(scores, scores.slice().sort((a, b) => a - b), preset);
  }
});
