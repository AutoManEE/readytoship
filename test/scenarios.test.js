import { withBestOrder } from '../src/engine/order.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { assessRelease } from '../src/engine/assess.js';
import { planPathToGreen, simulateRelease } from '../src/engine/simulate.js';
import { goNoGoBriefMarkdown, planText, releaseReportMarkdown, simulationText } from '../src/engine/format.js';
import { SCENARIOS, SCENARIO_IDS, NOW, build } from './scenarios.js';
import { planFrom } from '../scripts/seed-plan.mjs';

const assess = (id) => { const sc = SCENARIOS[id]; return assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version }); };
const R = Object.fromEntries(SCENARIO_IDS.map((id) => [id, assess(id)]));
const find = (r, k) => r.issues.find((a) => a.key === k);
const pct = (r) => r.statusSplit.map((s) => s.pct);

test('scenarios: all four assess cleanly, split counts add up, priorities are numbered 1..n', () => {
  assert.deepEqual(SCENARIO_IDS, ['demo', 'launch', 'easy', 'hard']);
  for (const id of SCENARIO_IDS) {
    const r = R[id];
    assert.equal(r.statusSplit.reduce((n, s) => n + s.count, 0), r.total, id);
    assert.equal(r.total, SCENARIOS[id].issues.length + (SCENARIOS[id].subtasks || []).length, id);
    assert.deepEqual(r.priorities.map((p) => p.rank), r.priorities.map((_, i) => i + 1), id);
    assert.ok(r.score >= 0 && r.score <= 100, id);
  }
});

test('scenarios: numbers stay put (demo, launch, easy, hard)', () => {
  assert.deepEqual([R.demo.score, pct(R.demo)], [59, [11, 33, 22, 33]]);
  assert.deepEqual(R.launch.priorities.slice(0, 3).map((p) => p.key), ['LNCH-11', 'LNCH-12', 'LNCH-13']);
  assert.deepEqual(withBestOrder(R.easy).priorities.slice(0, 3).map((p) => p.key), ['EASY-3', 'EASY-4', 'EASY-5']);
  assert.equal(R.hard.priorities[0].key, 'HARD-102');
});

test('launch: a generic mobile app release tracked from start to finish', () => {
  const text = SCENARIOS.launch.issues.map((i) => i.fields.summary).join('\n');
  for (const re of [/app shell with sign-in/, /offline mode/, /push notifications/, /setup guide/i, /support instructions/i, /release notes/i,
    /app store listing/i, /walkthrough video.*under 5 minutes/i, /video to the website/, /listing text and screenshots/i, /app store submission form/, /Release to the app store by Dec 21/, /crash reporting/]) {
    assert.match(text, re);
  }
  const submit = find(R.launch, 'LNCH-21');
  assert.equal(SCENARIOS.launch.issues.at(-1).fields.duedate, '2026-12-21');
  assert.deepEqual(submit.prerequisites.map((p) => p.key).sort(), ['LNCH-19', 'LNCH-20']);
  assert.ok(find(R.launch, 'LNCH-20').prerequisites.length >= 6);
  assert.deepEqual(find(R.launch, 'LNCH-10').prerequisites, []);
  assert.ok(find(R.launch, 'LNCH-11').deliverables.some((d) => d.key === 'LNCH-12'));
  assert.equal(find(R.launch, 'LNCH-1').state, 'complete');
  assert.ok(R.launch.decisions.some((d) => /crash reports stay anonymous/.test(d.decision)));
  assert.ok(R.launch.decisions.some((d) => /internal target is Dec 21/.test(d.decision) && /Dec 22/.test(d.decision)));
});

test('easy: small and clean, few dependencies, Ready within two moves', () => {
  const r = R.easy;
  assert.ok(r.total >= 5 && r.total <= 6);
  assert.ok(r.issues.every((a) => a.prerequisites.length <= 1));
  assert.ok(r.issues.every((a) => !a.findings.some((f) => ['no-assignee', 'no-acceptance-criteria', 'unanswered-question'].includes(f.id))));
  const plan = planPathToGreen(r, {});
  assert.ok(plan.steps.length <= 2);
  assert.equal(plan.steps.at(-1).scoreAfter >= plan.target, true);
});

// Longest chain of prerequisites (in the issue list or outside it).
function depth(issues) {
  const by = Object.fromEntries(issues.map((i) => [i.key, (i.fields.issuelinks || []).map((l) => l.inwardIssue.key)]));
  const memo = {};
  const d = (k) => (memo[k] ??= 1 + Math.max(0, ...(by[k] || []).map(d)));
  return Math.max(...Object.keys(by).map(d));
}

test('hard: big and messy, and the engine stays correct and fast', () => {
  const sc = SCENARIOS.hard; const r = R.hard;
  assert.ok(sc.issues.length >= 40 && sc.issues.length <= 60, String(sc.issues.length));
  assert.ok(depth(sc.issues) >= 7, 'deep prerequisite chains');
  const outside = new Set(sc.issues.flatMap((i) => i.fields.issuelinks.map((l) => l.inwardIssue.key)).filter((k) => !sc.issues.some((i) => i.key === k)));
  assert.ok(outside.size >= 4, 'cross-release blockers');
  const has = (id) => r.issues.filter((a) => a.findings.some((f) => f.id === id)).length;
  assert.ok(has('no-assignee') >= 5, 'missing owners');
  assert.ok(has('no-acceptance-criteria') >= 8, 'missing acceptance criteria');
  assert.ok(has('unanswered-question') >= 3, 'open questions');
  assert.ok(has('unresolved-blockers') >= 20, 'blocked work');
  assert.ok(r.stillNeeds.length >= 40 && r.couldChange.length >= 30);
  assert.ok(r.priorities.some((p) => p.key.startsWith('PLAT-')), 'outside blockers rank too');
  assert.equal(r.statusSplit.reduce((n, s) => n + s.pct, 0), 100);

  const t0 = performance.now();
  const again = assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version });
  const plan = planPathToGreen(again, {});
  const sim = simulateRelease(again, plan.scenario, {});
  const out = [releaseReportMarkdown(again), goNoGoBriefMarkdown(again, plan), planText(plan), simulationText(sim)].join('\n');
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, 'took ' + Math.round(ms) + ' ms');
  assert.ok(out.length > 1000);
  assert.ok(sim.after.score >= again.score);
  assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify(R.hard)), 'same input, same output');
});

test('dependency loop (A blocks B blocks C blocks A, plus a self-link) never breaks the engine', () => {
  const specs = [
    { k: 'LOOP-1', s: 'Alpha', st: 'prog', by: ['LOOP-3', 'LOOP-1'] },
    { k: 'LOOP-2', s: 'Beta', st: 'open', by: ['LOOP-1'] },
    { k: 'LOOP-3', s: 'Gamma', st: 'open', by: ['LOOP-2'] },
    { k: 'LOOP-4', s: 'Free', st: 'open' },
  ];
  const issues = build(specs, { version: '1.0' });
  const r = assessRelease(issues, { now: NOW, projectKey: 'LOOP', version: '1.0' });
  assert.equal(r.total, 4);
  assert.equal(r.statusSplit.reduce((n, s) => n + s.pct, 0), 100);
  assert.deepEqual(r.priorities.map((p) => p.rank), [1, 2, 3, 4]);
  assert.equal(new Set(r.priorities.map((p) => p.key)).size, 4);
  const plan = planPathToGreen(r, {});
  const sim = simulateRelease(r, plan.scenario, {});
  assert.ok(releaseReportMarkdown(r).length > 100 && goNoGoBriefMarkdown(r, plan).length > 100 && simulationText(sim).length > 10);
  assert.ok(Number.isFinite(sim.after.score));
});

test('a loop buried in the big release is fine too', () => {
  const issues = structuredClone(SCENARIOS.hard.issues);
  // Make the first design task wait on the last rollback task: closes a long loop.
  issues[0].fields.issuelinks.push({ type: { name: 'Blocks' }, inwardIssue: { key: 'HARD-184', fields: { summary: 'Plan the rollback', status: issues.at(-1).fields.status } } });
  const r = assessRelease(issues, { now: NOW, projectKey: 'HARD', version: '5.0.0' });
  assert.equal(r.total, issues.length);
  assert.deepEqual(r.priorities.map((p) => p.rank), r.priorities.map((_, i) => i + 1));
  assert.ok(planPathToGreen(r, {}).steps.length >= 0);
});

test('no scenario output explains the ranking method', () => {
  for (const id of SCENARIO_IDS) {
    const text = releaseReportMarkdown(R[id]) + goNoGoBriefMarkdown(R[id], planPathToGreen(R[id], {}));
    assert.doesNotMatch(text, /weight|formula|because it (holds|blocks)|fan-in|downstream|ranked by|calculated/i, id);
  }
});

test('seeder: scenario flag and dry run work offline for every scenario', () => {
  for (const id of SCENARIO_IDS) {
    const sc = SCENARIOS[id];
    const out = execFileSync('node', ['scripts/seed-jira-demo.mjs', '--dry-run', '--scenario', id], { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1', JIRA_SITE: '', JIRA_API_TOKEN: '' } });
    assert.match(out, new RegExp('Scenario: ' + id));
    assert.match(out, new RegExp('Project:  ' + sc.project));
    assert.match(out, new RegExp('Totals:   ' + sc.issues.length + ' release issues'));
    const plan = planFrom(sc);
    assert.equal(plan.release.length, sc.issues.length);
    for (const l of plan.links) assert.ok(out.includes('[' + l.blocker + '] blocks [' + l.blocked + ']'));
  }
  const bad = spawnSync('node', ['scripts/seed-jira-demo.mjs', '--scenario', 'nope'], { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /demo, launch, easy, hard/);
  const live = spawnSync('node', ['scripts/seed-jira-demo.mjs', '--scenario', 'easy'], { encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1', JIRA_SITE: '', JIRA_EMAIL: '', JIRA_API_TOKEN: '' } });
  assert.equal(live.status, 2, 'a live run without credentials stops before any network call');
});

test('seeder plan: outside blockers go to their own releases', () => {
  const plan = planFrom(SCENARIOS.hard);
  assert.deepEqual(plan.externals.map((e) => e.fixtureKey).sort(), ['PLAT-12', 'PLAT-31', 'PLAT-44', 'PLAT-57', 'PLAT-63']);
  assert.ok(plan.externals.every((e) => e.otherVersion && !e.inRelease));
  assert.deepEqual(plan.versions.sort(), ['5.0.0', '5.1.0', '6.0.0']);
  assert.equal(planFrom(SCENARIOS.demo).externals[0].fixtureKey, 'SHIP-140');
});
