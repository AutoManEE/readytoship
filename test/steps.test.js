import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessRelease } from '../src/engine/assess.js';
import { planPathToGreen, simulateRelease } from '../src/engine/simulate.js';
import { bestPath, bestPathMoves, bestPathText, stoppedByText } from '../src/engine/bestpath.js';
import { decisionsStep, keyList, prioritiesStep, deliverablesStep, prerequisitesStep, whatIfStep } from '../src/engine/steps.js';
import { FACE_COLORS } from '../src/frontend/chat-colors.js';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';

const assess = (id) => { const sc = SCENARIOS[id]; return assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version }); };
const R = Object.fromEntries(SCENARIO_IDS.map((id) => [id, assess(id)]));
const BP = Object.fromEntries(SCENARIO_IDS.map((id) => [id, bestPath(R[id])]));
const stepLine = (s) => s.label + ' -> ' + s.scoreAfter;

test('deliverables helper: deliverables with the tasks that feed each one, most feeders first', () => {
  const c = deliverablesStep(R.launch);
  assert.equal(c.rows.length, 11);
  assert.deepEqual(c.rows.slice(0, 4).map((x) => [x.order, x.key, x.count]), [[1, '2.0.0', 15], [2, 'LNCH-20', 8], [3, 'LNCH-16', 3], [4, 'LNCH-19', 3]]);
  assert.equal(c.rows[0].isRelease, true);
  assert.deepEqual(c.rows[2].feeders, ['LNCH-12', 'LNCH-14', 'LNCH-6']);
  assert.equal(c.also.length, 1);
  for (const id of SCENARIO_IDS) {
    const rows = deliverablesStep(R[id]).rows;
    assert.deepEqual(rows.map((x) => x.count), [...rows.map((x) => x.count)].sort((a, b) => b - a), id);
  }
  const e = deliverablesStep(R.easy);
  assert.deepEqual(e.rows.map((x) => [x.key, x.count, x.feeders.join(',')]), [['1.0.0', 4, 'EASY-4,EASY-3,EASY-5,EASY-6'], ['EASY-5', 1, 'EASY-3'], ['EASY-6', 1, 'EASY-4']]);
  const h = deliverablesStep(R.hard);
  assert.equal(h.rows.length, 39);
  assert.deepEqual(h.rows.slice(0, 3).map((x) => [x.key, x.count]), [['5.0.0', 44], ['HARD-181', 8], ['HARD-183', 8]]);
  assert.equal(h.also.length, 26);
});

test('prerequisites helper: prerequisites per task ("None" allowed) and what each task holds back', () => {
  const c = prerequisitesStep(R.launch);
  assert.equal(c.rows.length, 15);
  assert.equal(c.changes.length, 17);
  assert.deepEqual(c.rows.slice(0, 4).map((x) => [x.key, x.prerequisites.join(',') || 'None', x.holdsBack.join(',') || 'None']), [
    ['LNCH-11', 'None', 'LNCH-12,LNCH-13'], ['LNCH-12', 'LNCH-11', 'LNCH-14,LNCH-15,LNCH-16'], ['LNCH-13', 'LNCH-11', 'LNCH-14,LNCH-20'], ['LNCH-14', 'LNCH-12,LNCH-13', 'LNCH-16,LNCH-20']]);
  const e = prerequisitesStep(R.easy);
  assert.deepEqual(e.rows.map((x) => [x.key, x.prerequisites.join(',') || 'None', x.holdsBack.join(',') || 'None']), [
    ['EASY-4', 'None', 'EASY-6'], ['EASY-3', 'None', 'EASY-5'], ['EASY-5', 'EASY-3', 'None'], ['EASY-6', 'EASY-4', 'None']]);
  const h = prerequisitesStep(R.hard);
  assert.equal(h.rows.length, 44);
  assert.deepEqual(h.rows[0].holdsBack, ['HARD-104', 'HARD-112', 'HARD-122', 'HARD-134', 'HARD-162', 'HARD-182']);
  assert.deepEqual(h.rows[1].prerequisites, ['PLAT-31']);
  assert.equal(h.changes.length, 51);
});

test('step 4 Priorities: one row per task, yes/no columns and the rank, results only', () => {
  for (const id of SCENARIO_IDS) {
    const { rows } = prioritiesStep(R[id]);
    assert.equal(rows.length, R[id].total, id);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row), ['key', 'summary', 'blocked', 'holdingOthers', 'onPath', 'done', 'rank'], row.key);
      for (const k of ['blocked', 'holdingOthers', 'onPath', 'done']) assert.equal(typeof row[k], 'boolean', row.key + ' ' + k);
      if (row.done) { assert.equal(row.rank, null); assert.equal(row.blocked || row.holdingOthers || row.onPath, false); }
      else assert.ok(Number.isInteger(row.rank) && row.rank >= 1, row.key);
    }
    const ranks = rows.filter((x) => !x.done).map((x) => x.rank);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), id);
  }
  const c = prioritiesStep(R.launch).rows;
  assert.deepEqual(c.slice(0, 3).map((x) => [x.rank, x.key, x.blocked, x.holdingOthers, x.onPath, x.done]), [
    [1, 'LNCH-11', false, true, true, false], [2, 'LNCH-12', true, true, true, false], [3, 'LNCH-13', true, true, true, false]]);
  // On the path to Ready = the best-path moves up to the one that first reaches Ready (launch: 10 moves, LNCH-19 takes it to 80).
  assert.deepEqual([c.filter((x) => x.blocked).length, c.filter((x) => x.holdingOthers).length, c.filter((x) => x.onPath).length, c.filter((x) => x.done).length], [10, 14, 14, 6]); // Ready now also needs nothing blocked, so it takes 14 moves
  const e = prioritiesStep(R.easy).rows;
  assert.deepEqual(e.map((x) => [x.key, x.rank, x.blocked, x.holdingOthers, x.onPath, x.done]), [
    ['EASY-4', 1, false, true, true, false], ['EASY-3', 2, false, true, true, false], ['EASY-5', 3, true, false, false, false], ['EASY-6', 4, true, false, false, false],
    ['EASY-1', null, false, false, false, true], ['EASY-2', null, false, false, false, true]]);
  const h = prioritiesStep(R.hard).rows;
  assert.deepEqual([h.filter((x) => x.blocked).length, h.filter((x) => x.holdingOthers).length, h.filter((x) => x.onPath).length, h.filter((x) => x.done).length], [38, 41, 41, 8]);
  assert.deepEqual(h.slice(0, 2).map((x) => [x.rank, x.key]), [[1, 'HARD-102'], [2, 'HARD-111']]);
});

test('step 4 Priorities: no method talk anywhere a person can read it', () => {
  const files = ['README.md', 'src/engine/steps.js', 'src/engine/bestpath.js', 'src/engine/view.js', 'src/frontend/components.jsx', 'src/custom-ui/release-page/main.jsx', 'src/custom-ui/release-page/app.css'];
  const text = files.map((f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8')).join('\n');
  assert.ok(!/formula|how the rank|rank is (computed|calculated)|ranked by|ranking (logic|method)/i.test(text));
  assert.ok(!/\bweights?\b/i.test(readFileSync(new URL('../README.md', import.meta.url), 'utf8')));
});

test('decisions helper: one entry per decision or recommendation, brief text under each', () => {
  const c = decisionsStep(R.launch).entries;
  assert.equal(c.length, 5);
  assert.deepEqual(c.slice(0, 3).map((e) => e.title), ['Ship call: NOT YET (55/100, Ship with caveats)', 'Finish LNCH-11 first', 'Best path: 15 moves to 100/100']);
  assert.equal(c[1].lines[0], 'Do this first: LNCH-11, finish the release build and install it on test devices. 2 tasks are stuck waiting on it, and finishing it raises the score from 55% to 58%.');
  assert.match(c[0].markdown, /^# Go\/No-Go: LNCH 2.0.0\n\n\*\*Not yet: 55%\. Unblock 10 tasks to ship with caveats\.\*\*/);
  assert.ok(!c.some((e) => e.id.startsWith('keep:')), 'no must-ship entries');
  assert.equal(c.filter((e) => e.id.startsWith('move:')).length, 0);
  assert.deepEqual(c.filter((e) => e.kind === 'logged').map((e) => e.title), ['Decision logged in LNCH-9', 'Decision logged in LNCH-21']);
  for (const id of SCENARIO_IDS) for (const e of decisionsStep(R[id]).entries) { assert.ok(e.title && e.lines.length >= 1, id + ' ' + e.id); assert.ok(!/undefined|NaN/.test(e.title + e.lines.join(' ')), id + ' ' + e.id); }
  const e = decisionsStep(R.easy).entries;
  assert.deepEqual(e.map((x) => x.title), ['Ship call: NOT YET (67/100, Ship with caveats)', 'Finish EASY-3 first', 'Best path: 4 moves to 100/100', 'Decision logged in EASY-3']);
  const h = decisionsStep(R.hard).entries;
  assert.equal(h.length, 5);
  assert.equal(h[0].title, 'Ship call: NO-GO (38/100, Hold)');
  assert.equal(h[2].title, 'Best path: 48 moves to 100/100');
  assert.ok(!h.some((x) => x.id.startsWith('keep:')));
  assert.ok(!JSON.stringify([c, e, h]).match(/must.?ship/i));
});

test('What-If (step 7): launch best path finishes all 15 open tasks and reaches 100', () => {
  const b = BP.launch;
  assert.equal(b.start, 55);
  assert.equal(b.max, 100);
  assert.equal(b.reached100, true);
  assert.equal(b.exact, true);
  assert.deepEqual(b.steps.map(stepLine), [
    'Finish LNCH-11 -> 58', 'Finish LNCH-12 -> 62', 'Finish LNCH-13 -> 64', 'Finish LNCH-14 -> 66', 'Finish LNCH-6 -> 68',
    'Finish LNCH-16 -> 70', 'Finish LNCH-17 -> 73', 'Finish LNCH-18 -> 75', 'Finish LNCH-8 -> 77', 'Finish LNCH-19 -> 80',
    'Finish LNCH-9 -> 81', 'Finish LNCH-15 -> 84', 'Finish LNCH-7 -> 89', 'Finish LNCH-20 -> 98', 'Finish LNCH-21 -> 100']);
  assert.equal(b.summary, 'Finish 15 tasks, in this order (15 moves).');
  assert.deepEqual(stoppedByText(b), []);
  assert.equal(bestPathText(b), 'These 15 moves reach 100/100.');
  const w = whatIfStep(R.launch);
  assert.equal(w.toReady, undefined);
  assert.equal(w.summary, 'Finish 15 tasks, in this order (15 moves).');
  // Not Started tasks are finish moves too, not only tasks in progress.
  const finishes = bestPathMoves(R.launch).filter((m) => m.kind === 'complete').map((m) => m.key);
  assert.equal(finishes.length, 15);
  assert.ok(finishes.includes('LNCH-11'));
});

test('What-If (step 7): easy best path reaches 100 in four finishes', () => {
  const b = BP.easy;
  assert.equal(b.start, 67);
  assert.equal(b.max, 100);
  assert.equal(b.reached100, true);
  assert.equal(b.exact, true);
  assert.deepEqual(b.steps.map(stepLine), ['Finish EASY-3 -> 76', 'Finish EASY-4 -> 87', 'Finish EASY-5 -> 93', 'Finish EASY-6 -> 100']);
  assert.equal(b.summary, 'Finish 4 tasks, in this order (4 moves).');
  assert.equal(bestPathText(b), 'These 4 moves reach 100/100.');
  assert.deepEqual(stoppedByText(b), []);
  assert.equal(whatIfStep(R.easy).summary, '');
});

test('What-If (step 7): hard best path reaches 100 in 48 moves (44 finishes and 4 resolves)', () => {
  const b = BP.hard;
  assert.equal(b.start, 38);
  assert.equal(b.max, 100);
  assert.equal(b.reached100, true);
  assert.equal(b.exact, false);
  assert.equal(b.steps.length, 48);
  assert.deepEqual(b.steps.slice(0, 8).map(stepLine), [
    'Finish HARD-102 -> 40', 'Finish HARD-131 -> 41', 'Finish HARD-133 -> 42', 'Resolve PLAT-57 -> 43',
    'Finish HARD-132 -> 44', 'Finish HARD-124 -> 45', 'Finish HARD-172 -> 46', 'Finish HARD-174 -> 47']);
  assert.deepEqual(b.steps.slice(-3).map(stepLine), ['Finish HARD-182 -> 98', 'Finish HARD-183 -> 99', 'Finish HARD-184 -> 100']);
  assert.equal(b.steps.filter((x) => x.kind === 'complete').length, 44);
  assert.equal(b.steps.filter((x) => x.kind === 'resolveBlocker').length, 4);
  assert.equal(b.steps.filter((x) => x.kind === 'descope').length, 0);
  assert.equal(b.summary, 'Finish 44 tasks, resolve 4 outside prerequisites, in this order (48 moves).');
  assert.deepEqual(stoppedByText(b), []);
  assert.equal(whatIfStep(R.hard).summary, b.summary);
});

test('what-if best path: the "what stops 100" line agrees with the path', () => {
  for (const id of SCENARIO_IDS) {
    const b = BP[id];
    if (b.reached100) { assert.deepEqual(stoppedByText(b), [], id); assert.equal(b.sim.after.issues.filter((a) => a.statusCategory !== 'done').length, 0, id); }
    else assert.ok(stoppedByText(b).length >= 1, id);
    // Nothing left open can be finished by the path and was skipped: every open task is a finish move on offer.
    const open = R[id].issues.filter((a) => a.statusCategory !== 'done').map((a) => a.key);
    const finishes = new Set(bestPathMoves(R[id]).filter((m) => m.kind === 'complete').map((m) => m.key));
    assert.ok(open.every((k) => finishes.has(k)), id);
  }
});

test('what-if best path: hard reaches 100 with the fewest moves possible (lower bound 48)', () => {
  // Every open task must be finished or moved out to reach 100. A task that cannot be moved out (highest priority), and
  // everything it waits on, must be finished; each other open task costs one move; each outside prerequisite of a finished task costs one.
  const r = R.hard;
  const open = r.issues.filter((a) => a.statusCategory !== 'done');
  const openKeys = new Set(open.map((a) => a.key));
  const blk = new Map(open.map((a) => [a.key, a.findings.filter((f) => f.id === 'unresolved-blockers').flatMap((f) => f.refs)]));
  const must = new Set(open.map((a) => a.key)); // every task is required
  const stack = [...must];
  while (stack.length) { const k = stack.pop(); for (const x of blk.get(k)) if (openKeys.has(x) && !must.has(x)) { must.add(x); stack.push(x); } }
  const outside = new Set(); for (const k of must) for (const x of blk.get(k)) if (!openKeys.has(x)) outside.add(x);
  const lower = must.size + outside.size + (open.length - must.size);
  assert.equal(lower, 48);
  assert.equal(BP.hard.max, 100);
  assert.equal(BP.hard.steps.length, lower);
});

test('what-if best path: the score is what the engine gives, and every path is valid', () => {
  for (const id of SCENARIO_IDS) {
    const b = BP[id];
    const sim = simulateRelease(R[id], b.scenario);
    assert.equal(sim.after.score, b.max, id);
    assert.ok(b.max >= b.start, id);
    assert.ok(b.steps.every((s, i) => i === 0 || s.scoreAfter >= b.steps[i - 1].scoreAfter - 1), id);
    if (b.steps.length) assert.equal(b.steps.at(-1).scoreAfter, b.max, id);
    // A finish only comes after everything it waits on is finished or resolved earlier in the path.
    const seen = new Set();
    for (const s of b.steps) {
      if (s.kind === 'complete') for (const f of R[id].issues.find((a) => a.key === s.key).findings.filter((x) => x.id === 'unresolved-blockers').flatMap((x) => x.refs)) assert.ok(seen.has(f), id + ': ' + s.key + ' before ' + f);
      seen.add(s.key);
    }
  }
});

test('what-if best path: every task is required, so no best path ever moves a task to the next release', () => {
  for (const id of SCENARIO_IDS) {
    assert.ok(bestPathMoves(R[id]).every((m) => m.kind !== 'descope'), id);
    assert.equal(BP[id].scenario.descope.length, 0, id);
    assert.ok(BP[id].steps.every((s) => s.kind !== 'descope'), id);
  }
});

test('what-if best path (exact search): nothing scores higher than the best path', () => {
  for (const id of ['launch', 'easy', 'demo']) {
    const moves = bestPathMoves(R[id]);
    assert.ok(moves.length <= 20, id);
    let top = 0;
    const issues = R[id].issues;
    for (let mask = 0; mask < (1 << moves.length); mask++) {
      const ids = moves.filter((_, i) => mask & (1 << i));
      const sc = { complete: ids.filter((m) => m.kind === 'complete').map((m) => m.key), resolveBlockers: ids.filter((m) => m.kind === 'resolveBlocker').map((m) => m.key), descope: ids.filter((m) => m.kind === 'descope').map((m) => m.key) };
      const needed = (m) => (m.kind === 'complete' ? issues.find((a) => a.key === m.key).findings.filter((f) => f.id === 'unresolved-blockers').flatMap((f) => f.refs) : []);
      if (!ids.every((m) => needed(m).every((k) => sc.complete.includes(k) || sc.resolveBlockers.includes(k)))) continue;
      top = Math.max(top, simulateRelease(R[id], sc).after.score);
    }
    assert.equal(BP[id].max, top, id);
  }
});

test('what-if best path: deterministic', () => {
  for (const id of SCENARIO_IDS) assert.deepEqual(bestPath(R[id]).steps.map(stepLine), BP[id].steps.map(stepLine), id);
});

test('what-if: the Best path button applies the whole path, so the page shows its max score', () => {
  const sim = simulateRelease(R.easy, BP.easy.scenario);
  assert.equal(sim.after.score, 100);
  assert.equal(sim.after.verdict.key, 'ready');
  assert.equal(simulateRelease(R.launch, BP.launch.scenario).after.score, 100);
  assert.equal(simulateRelease(R.hard, BP.hard.scenario).after.score, 100);
});

test('keyList shortens long lists', () => {
  assert.equal(keyList(['A-1', 'A-2', 'A-3'], 8), 'A-1, A-2, A-3');
  assert.equal(keyList(['A-1', 'A-2', 'A-3', 'A-4'], 2), 'A-1, A-2 and 2 more');
});

test('chat colors: Available is amber, Thinking is blue, the other four stay, all in one file', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(FACE_COLORS).map(([k, c]) => [k, c.name])), { available: 'amber', reading: 'purple', thinking: 'blue', responding: 'teal', waiting: 'orange', complete: 'green' });
  assert.match(FACE_COLORS.available.border, /yellow/);
  assert.match(FACE_COLORS.thinking.border, /blue/);
  assert.equal(FACE_COLORS.available.preview.border, '#F5CD47');
  assert.equal(FACE_COLORS.thinking.preview.border, '#579DFF');
  // The Custom UI chat card takes every face color from chat-colors.js; no face color is written anywhere else.
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/custom-ui/release-page/app.css', import.meta.url), 'utf8');
  assert.match(ui, /import \{ FACE_COLORS[^}]*\} from '..\/..\/frontend\/chat-colors\.js'/);
  for (const c of Object.values(FACE_COLORS)) for (const hex of [c.preview.border, c.preview.pill]) {
    assert.ok(!ui.toUpperCase().includes(hex.toUpperCase()), 'main.jsx hardcodes ' + hex);
  }
  assert.match(css, /var\(--face\)/);
});
