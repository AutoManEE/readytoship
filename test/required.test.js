import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessRelease } from '../src/engine/assess.js';
import { listLevers, planPathToGreen, simulateRelease } from '../src/engine/simulate.js';
import { planText, goNoGoBriefMarkdown } from '../src/engine/format.js';
import { SCENARIOS } from './scenarios.js';
import { NOW, issues as DEMO } from './fixtures.js';

const assess = (id) => { const sc = SCENARIOS[id]; return assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version }); };

test('required: every launch task is labeled must-ship and is never offered a move to the next release', () => {
  const r = assess('launch');
  assert.equal(r.issues.length, 21);
  assert.ok(r.issues.every((a) => a.required));
  const levers = listLevers(r);
  assert.equal(levers.filter((l) => l.kind === 'descope').length, 0);
  assert.ok(levers.every((l) => ['complete', 'fix', 'resolveBlocker'].includes(l.kind)));
  assert.ok(!r.couldChange.some((v) => /could move/.test(v.text)));
});

test('required: a scenario cannot move a required task, and other releases keep their moves', () => {
  const r = assess('launch');
  const sim = simulateRelease(r, { descope: 'LNCH-9,LNCH-20' }, {});
  assert.equal(sim.after.score, sim.before.score);
  assert.deepEqual(sim.changes, []);
  const demo = assessRelease(DEMO, { now: NOW, projectKey: 'SHIP', version: '2.4.0' });
  assert.ok(listLevers(demo).some((l) => l.kind === 'descope'));
});

test('required: one labeled task is protected while its neighbours can still move', () => {
  const copy = structuredClone(DEMO);
  copy.find((i) => i.key === 'SHIP-108').fields.labels = ['must-ship'];
  const r = assessRelease(copy, { now: NOW, projectKey: 'SHIP', version: '2.4.0' });
  const moves = listLevers(r).filter((l) => l.kind === 'descope').map((l) => l.key);
  assert.ok(!moves.includes('SHIP-108'));
  assert.ok(moves.includes('SHIP-105'));
});

test('required: the best plan on launch has no moves and names the work to finish to reach Ready', () => {
  const r = assess('launch');
  const plan = planPathToGreen(r, {});
  assert.ok(plan.steps.every((s) => s.kind !== 'descope'));
  assert.ok(!plan.reached);
  assert.ok(plan.finishToReady);
  assert.ok(plan.finishToReady.reached);
  assert.ok(plan.finishToReady.scoreAfter >= plan.target);
  assert.match(plan.finishToReady.label, /^Finish LNCH-\d+.* to reach Ready$/);
  // Every task it names is open, and finishing them really gets there.
  const open = new Set(r.issues.filter((a) => a.statusCategory !== 'done').map((a) => a.key));
  assert.ok(plan.finishToReady.keys.every((k) => open.has(k)));
  const done = simulateRelease(r, { ...plan.scenario, complete: plan.finishToReady.keys }, {});
  assert.ok(done.after.score >= plan.target);
  assert.match(planText(plan), /to reach Ready/);
  assert.match(goNoGoBriefMarkdown(r, plan), /to reach Ready/);
});

test('Launch as of Dec 13: the signing certificate is Complete and the release build waits on it', () => {
  const sc = SCENARIOS.launch;
  const t10 = sc.issues.find((i) => i.key === 'LNCH-10');
  const t11 = sc.issues.find((i) => i.key === 'LNCH-11');
  assert.equal(t10.fields.status.statusCategory.key, 'done');
  assert.doesNotMatch(t10.fields.summary, /login/i);
  assert.match(t11.fields.summary, /release build/);
  const r = assess('launch');
  assert.deepEqual([r.score, r.verdict.label], [55, 'Ship with caveats']);
  assert.deepEqual(r.statusSplit.map((s) => [s.pct, s.count]), [[19, 4], [48, 10], [5, 1], [29, 6]]);
  assert.deepEqual(r.priorities.slice(0, 3).map((p) => p.key), ['LNCH-11', 'LNCH-12', 'LNCH-13']);
});
