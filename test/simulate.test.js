import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessIssue, assessRelease, finishIssue } from '../src/engine/assess.js';
import { DEFAULT_RULES, PRESETS, PRESET_IDS, getRules, penaltyFor, verdictFor } from '../src/engine/rules.js';
import { EMPTY_SCENARIO, listLevers, mergeScenarios, normalizeScenario, planPathToGreen, scenarioHas, simulateRelease, toggleInScenario } from '../src/engine/simulate.js';
import { goNoGoBriefMarkdown, planText, recommendationFor, releaseReportMarkdown, simulationText } from '../src/engine/format.js';
import { STATES, stateOf, stateSplit } from '../src/engine/status.js';
import { buildGraph, linksFor, rankTasks } from '../src/engine/graph.js';
import { APP_NAME } from '../src/config.js';
import { NOW, issues } from './fixtures.js';

const release = (preset) => assessRelease(issues, { now: NOW, projectKey: 'SHIP', version: '2.4.0', rules: getRules(preset) });
const R = release();
const task = (k, r = R) => r.issues.find((a) => a.key === k);

// ---- Four states ----
test('states: fixed order and colors', () => {
  assert.deepEqual(STATES.map((s) => s.label), ['Not Started', 'Blocked or missing info', 'Work In Progress', 'Complete']);
  assert.deepEqual(STATES.map((s) => s.color), ['blue', 'red', 'yellow', 'green']);
});

test('states: every task maps to exactly one state', () => {
  assert.deepEqual(Object.fromEntries(R.issues.map((a) => [a.key, a.state])), {
    'SHIP-101': 'pending', 'SHIP-104': 'complete', 'SHIP-105': 'pending', 'SHIP-106': 'wip', 'SHIP-107': 'complete', 'SHIP-108': 'pending', 'SHIP-109': 'not-started',
    'SHIP-102': 'complete', 'SHIP-103': 'wip', // sub-tasks of SHIP-101 are part of the release
  });
});

test('states: pending covers blockers, open questions, missing criteria and missing owner only; started work stays in progress unless blocked', () => {
  const base = { statusCategory: 'indeterminate', findings: [] };
  assert.equal(stateOf(base), 'wip');
  assert.equal(stateOf({ ...base, statusCategory: 'new' }), 'not-started');
  assert.equal(stateOf({ ...base, findings: [{ id: 'unresolved-blockers' }] }), 'pending');
  for (const id of ['unanswered-question', 'no-acceptance-criteria', 'no-assignee']) {
    assert.equal(stateOf({ ...base, statusCategory: 'new', findings: [{ id }] }), 'pending', id);
    assert.equal(stateOf({ ...base, findings: [{ id }] }), 'wip', 'in progress + ' + id);
  }
  for (const id of ['stale', 'overdue', 'reopened', 'open-subtasks']) assert.equal(stateOf({ ...base, findings: [{ id }] }), 'wip', id);
  assert.equal(stateOf({ statusCategory: 'done', findings: [{ id: 'no-assignee' }] }), 'complete');
});

test('split: one bar in order, each slice rounded on its own (equal counts, equal percentages)', () => {
  assert.deepEqual(R.statusSplit.map((s) => [s.key, s.count, s.pct]), [['not-started', 1, 11], ['pending', 3, 33], ['wip', 2, 22], ['complete', 3, 33]]);
  for (let n = 1; n <= 13; n += 1) {
    const fake = Array.from({ length: n }, (_, i) => ({ state: ['not-started', 'pending', 'wip', 'complete'][i % 4] }));
    const sp = stateSplit(fake); for (const x of sp) assert.equal(x.pct, Math.round((x.count * 100) / n), 'n=' + n);
    assert.ok(Math.abs(sp.reduce((s, x) => s + x.pct, 0) - 100) <= 2, 'n=' + n);
  }
  assert.ok(stateSplit([]).every((s) => s.pct === 0));
});

// ---- Dependency map ----
test('graph: prerequisites are open blocker links and open subtasks; None when free to start', () => {
  assert.deepEqual(task('SHIP-101').prerequisites.map((p) => p.key), ['SHIP-103', 'SHIP-140']);
  assert.deepEqual(task('SHIP-108').prerequisites.map((p) => p.key), ['SHIP-101', 'SHIP-140']);
  assert.deepEqual(task('SHIP-109').prerequisites, []);
  assert.equal(task('SHIP-101').prerequisites.find((p) => p.key === 'SHIP-140').inRelease, false);
});

test('graph: deliverables are blocks links, parent and the release', () => {
  assert.deepEqual(task('SHIP-101').deliverables.map((d) => d.key), ['SHIP-108', '2.4.0']);
  assert.deepEqual(task('SHIP-109').deliverables.map((d) => [d.key, d.kind]), [['2.4.0', 'release']]);
  const child = { key: 'SHIP-300', fields: { summary: 'child', status: { statusCategory: { key: 'new' } }, parent: { key: 'SHIP-299', fields: { summary: 'epic' } } } };
  const g = buildGraph([child]);
  assert.deepEqual(linksFor(g, 'SHIP-300').deliverables.map((d) => [d.key, d.kind]), [['SHIP-299', 'parent']]);
});

test('graph: links seen from both sides are not double counted, cycles do not hang', () => {
  const g = buildGraph(issues);
  assert.equal((g.out.get('SHIP-101') || []).filter((d) => d.key === 'SHIP-108').length, 1);
  const st = { statusCategory: { key: 'new' } };
  const B = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
  const a = { key: 'A-1', fields: { status: st, issuelinks: [{ type: B, inwardIssue: { key: 'A-2', fields: { status: st } } }] } };
  const b = { key: 'A-2', fields: { status: st, issuelinks: [{ type: B, inwardIssue: { key: 'A-1', fields: { status: st } } }] } };
  assert.equal(rankTasks(buildGraph([a, b])).length, 2);
});

test('priority: shared prerequisite early in the chain ranks first; ranks are 1..n with no gaps', () => {
  assert.deepEqual(R.priorities.slice(0, 3).map((p) => p.key), ['SHIP-140', 'SHIP-103', 'SHIP-101']);
  assert.deepEqual(R.priorities.map((p) => p.rank), R.priorities.map((_, i) => i + 1));
  assert.ok(!R.priorities.some((p) => ['SHIP-104', 'SHIP-107'].includes(p.key)), 'done work is not ranked');
  assert.equal(task('SHIP-104').rank, null);
  assert.equal(task('SHIP-101').rank, 3);
});

test('priority: a deliverable fed by more tasks outranks one fed by none', () => {
  assert.ok(task('SHIP-108').rank < task('SHIP-109').rank);
});

test('priority: more tasks attached to a prerequisite raises it', () => {
  const extra = structuredClone(issues);
  const t109 = extra.find((i) => i.key === 'SHIP-109');
  t109.fields.issuelinks = [{ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: { key: 'SHIP-150', fields: { summary: 'x', status: { statusCategory: { key: 'new' } } } } }];
  const r = assessRelease(extra, { now: NOW, version: '2.4.0' });
  const rank = (k) => r.priorities.find((p) => p.key === k).rank;
  assert.ok(rank('SHIP-140') < rank('SHIP-150'), 'blocks 2 tasks beats blocks 1');
});

test('priority output never explains itself', () => {
  for (const p of R.priorities) assert.deepEqual(Object.keys(p).filter((k) => k !== 'subtaskOf').sort(), ['cat', 'inRelease', 'key', 'rank', 'state', 'summary']);
  assert.equal(R.priorities.find((p) => p.key === 'SHIP-103').subtaskOf, 'SHIP-101');
});

// ---- What tasks still need, and what could change ----
test('still needs: blockers grouped by prerequisite, then missing owner, criteria and answers', () => {
  assert.deepEqual(R.stillNeeds.map((x) => x.text), ['SHIP-140 → SHIP-101, SHIP-108', 'SHIP-101 → SHIP-108', 'SHIP-105 · owner', 'SHIP-105 · acceptance criteria', 'SHIP-105 · answer']);
});

test('could change: due dates, owners, questions, scope and reopen risk', () => {
  const t = R.couldChange.map((x) => x.text);
  for (const s of ['SHIP-105 · due Dec 10 (late)', 'SHIP-109 · due Dec 21', 'Ana Ruiz · 3 open', 'Unassigned · 1 open', 'SHIP-105 · open question', 'SHIP-105 · could move to the next release', 'SHIP-106 · reopened 1×']) assert.ok(t.includes(s), s);
  assert.ok(!t.some((x) => x.startsWith('SHIP-101 · could move')), 'Highest priority is never a scope candidate');
});

// ---- Presets ----
test('presets: fallback, ordering of harshness, and scores', () => {
  assert.equal(getRules().id, 'standard');
  assert.equal(getRules('STRICT').id, 'strict');
  assert.equal(getRules('nonsense').id, 'standard');
  assert.deepEqual(PRESET_IDS, ['startup', 'standard', 'strict']);
  for (const k of Object.keys(DEFAULT_RULES.penalties)) {
    assert.ok(PRESETS.strict.penalties[k] >= PRESETS.standard.penalties[k], k);
    assert.ok(PRESETS.startup.penalties[k] <= PRESETS.standard.penalties[k], k);
  }
  assert.deepEqual(PRESET_IDS.map((id) => release(id).score), [61, 59, 53]);
  assert.equal(release('strict').preset, 'strict');
});

test('penaltyFor applies caps and ignores unknown findings', () => {
  assert.equal(penaltyFor('unresolved-blockers', 5), 50);
  assert.equal(penaltyFor('open-subtasks', 10), 20);
  assert.equal(penaltyFor('reopened', 3), 20);
  assert.equal(penaltyFor('made-up'), 0);
});

test('re-pricing with finishIssue matches a fresh assessment under each preset', () => {
  for (const id of PRESET_IDS) for (const raw of issues) {
    const rules = getRules(id);
    assert.equal(finishIssue(assessIssue(raw, { now: NOW }), rules).score, assessIssue(raw, { now: NOW, rules }).score, id + raw.key);
  }
  assert.equal(verdictFor(85, getRules('strict')).key, 'caveats');
});

// ---- What-if ----
test('scenario normalisation', () => {
  assert.deepEqual(normalizeScenario({ descope: 'ship-105, SHIP-105;ship-108', resolveBlockers: ['ship-140'], fix: 'ship-105:NO-ASSIGNEE bogus' }),
    { descope: ['SHIP-105', 'SHIP-108'], complete: [], resolveBlockers: ['SHIP-140'], fix: ['SHIP-105:no-assignee'] });
});

test('what-if: empty scenario changes nothing', () => {
  const sim = simulateRelease(R, EMPTY_SCENARIO);
  assert.equal(sim.before.score, 59);
  assert.equal(sim.delta, 0);
});

test('what-if: resolving SHIP-140 lifts the score, moves SHIP-101 to Work In Progress and updates the bar', () => {
  const sim = simulateRelease(R, { resolveBlockers: 'SHIP-140' });
  assert.equal(sim.after.score, 65);
  assert.equal(task('SHIP-101', sim.after).state, 'wip');
  assert.deepEqual(sim.after.statusSplit.map((s) => s.pct), [11, 22, 33, 33]);
  assert.deepEqual(task('SHIP-108', sim.after).prerequisites.map((p) => p.key), ['SHIP-101']);
  assert.ok(!sim.after.priorities.some((p) => p.key === 'SHIP-140'));
  assert.deepEqual(sim.changes, ['SHIP-140 resolved']);
});

test('what-if: finishing a task also clears it as a blocker downstream', () => {
  const sim = simulateRelease(R, { resolveBlockers: 'SHIP-140', complete: 'SHIP-101' });
  assert.equal(sim.after.blockers.length, 0);
  assert.equal(sim.after.score, 71);
});

test('what-if: full plan reaches Ready', () => {
  const sim = simulateRelease(R, { resolveBlockers: 'SHIP-140', complete: 'SHIP-101,SHIP-106', descope: 'SHIP-105' });
  assert.equal(sim.after.score, 83);
  assert.equal(sim.after.verdict.key, 'ready');
  assert.deepEqual(sim.after.statusSplit.map((s) => s.pct), [25, 0, 13, 63]);
  // Finishing the open sub-task too clears the parent's open sub-task finding.
  assert.equal(simulateRelease(R, { resolveBlockers: 'SHIP-140', complete: 'SHIP-101,SHIP-103,SHIP-106', descope: 'SHIP-105' }).after.score, 86);
});

test('what-if: unknown keys ignored, input never mutated, descoping all is empty', () => {
  const copy = structuredClone(R);
  const sim = simulateRelease(R, { descope: 'NOPE-1', resolveBlockers: 'NOPE-2', complete: 'NOPE-3', fix: 'NOPE-4:stale' });
  assert.equal(sim.delta, 0);
  assert.deepEqual(sim.ignored.sort(), ['NOPE-1', 'NOPE-2', 'NOPE-3', 'NOPE-4:stale']);
  planPathToGreen(R);
  assert.deepEqual(R, copy);
  assert.equal(simulateRelease(R, { descope: R.issues.map((i) => i.key) }).after.verdict.key, 'empty');
});

test('levers: outside prerequisites get Resolve, in-release blockers get Finish, done tasks get nothing', () => {
  const ids = listLevers(R).map((l) => l.id);
  assert.ok(ids.includes('resolve:SHIP-140'));
  assert.ok(!ids.includes('resolve:SHIP-101'));
  assert.ok(ids.includes('complete:SHIP-101'));
  assert.ok(!ids.includes('complete:SHIP-105'));
  assert.ok(!ids.some((id) => id.endsWith('SHIP-104')));
  for (const l of listLevers(R)) assert.ok(scenarioHas(toggleInScenario(EMPTY_SCENARIO, l), l), l.id);
  assert.deepEqual(mergeScenarios({ descope: 'SHIP-105' }, { descope: ['ship-105', 'SHIP-108'] }).descope, ['SHIP-105', 'SHIP-108']);
});

// ---- Path to green ----
test('path: follows the chain (prerequisite first) and reaches 80', () => {
  const plan = planPathToGreen(R);
  // The older step planner (kept for the chat's fallback). SHIP-101 cannot be finished before its open sub-task SHIP-103.
  assert.deepEqual(plan.steps.map((s) => s.id), ['resolve:SHIP-140', 'descope:SHIP-108', 'descope:SHIP-105', 'complete:SHIP-106']);
  assert.deepEqual(plan.steps.map((s) => s.scoreAfter), [65, 70, 75, 82]);
  assert.equal(plan.reached, true);
  assert.equal(simulateRelease(R, plan.scenario).after.score, plan.finalScore);
});

test('path: never descopes Highest work, never finishes blocked work first, deterministic', () => {
  for (const preset of PRESET_IDS) {
    const plan = planPathToGreen(R, { preset, target: 100, maxSteps: 20 });
    assert.ok(!plan.steps.some((s) => s.id === 'descope:SHIP-101'), preset);
    const fin = plan.steps.findIndex((s) => s.id === 'complete:SHIP-101');
    if (fin >= 0) assert.ok(plan.steps.findIndex((s) => s.id === 'resolve:SHIP-140') < fin, preset);
  }
  assert.deepEqual(planPathToGreen(R), planPathToGreen(R));
  assert.equal(planPathToGreen(R, { target: 100, maxSteps: 1 }).steps.length, 1);
  assert.equal(planPathToGreen(R, { target: 50 }).steps.length, 0);
  assert.equal(planPathToGreen(R, { target: 500 }).target, 100);
});

test('path: green or empty release has no steps', () => {
  const done = assessRelease(issues.filter((i) => i.fields.status.statusCategory.key === 'done'), { now: NOW });
  assert.equal(planPathToGreen(done).steps.length, 0);
  assert.equal(planPathToGreen(assessRelease([], { now: NOW })).reached, false);
});

// ---- Text outputs ----
test('brief: recommendation, status split, top priorities, decisions, shipping, product name', () => {
  const md = goNoGoBriefMarkdown(R, planPathToGreen(R));
  for (const s of ['# Go/No-Go: SHIP 2.4.0', '**Not yet: 59%. Unblock 2 tasks to ship with caveats.**', 'Not started: 1 task · 11% | Blocked: 2 tasks · 22% | Missing info: 1 task · 11% | In progress: 2 tasks · 22% | Complete: 3 tasks · 33%',
    '**Do these first:** 1. SHIP-140, 2. SHIP-103, 3. SHIP-101', '## Path to 80', '1. Resolve SHIP-140 → SHIP-101, SHIP-108 -> **65**', 'only support credit and debit cards', 'Bug - SHIP-104', APP_NAME]) assert.ok(md.includes(s), s);
  for (const s of ['Pending Requirements', 'NO-GO', 'Hold)']) assert.ok(!md.includes(s), 'no ' + s);
  const green = simulateRelease(R, { resolveBlockers: 'SHIP-140', complete: 'SHIP-101,SHIP-106', descope: 'SHIP-105' }).after;
  assert.ok(goNoGoBriefMarkdown(green, null).includes('**Ready to ship: 83%.**'));
});

test('recommendations', () => {
  assert.equal(recommendationFor('ready'), 'GO');
  assert.equal(recommendationFor('caveats'), 'GO WITH CONDITIONS');
  assert.equal(recommendationFor('caveats', 1), 'NOT YET');
  assert.equal(recommendationFor('hold', 2), 'NO-GO');
  assert.equal(recommendationFor('empty'), 'NO DATA');
});

test('plan and simulation text are short and say nothing changed', () => {
  assert.match(planText(planPathToGreen(R)), /59 -> 82 \(reached\)[\s\S]*1\. Resolve SHIP-140/);
  const t = simulationText(simulateRelease(R, { descope: 'SHIP-105, NOPE-9' }));
  assert.match(t, /What-if: 59% -> 63% \(\+4\)\. Not yet: 63%\. Unblock 2 tasks to ship with caveats\./);
  assert.match(t, /Ignored \(not in this release\): NOPE-9/);
  assert.match(t, /Nothing changed in Jira/);
  assert.match(releaseReportMarkdown(assessRelease([], { now: NOW, version: '9.9' })), /No issues found/);
});

test('malformed issues never crash the engine', () => {
  const weird = [{ key: 'X-1' }, { key: 'X-2', fields: null }, null, { key: 'X-3', fields: { issuelinks: 'nope', subtasks: null, comment: { comments: {} }, duedate: 'not a date', updated: 42 } }];
  const r = assessRelease(weird, { now: NOW });
  assert.equal(r.total, 3);
  assert.equal(r.statusSplit.reduce((s, x) => s + x.pct, 0), 100);
  assert.doesNotThrow(() => planPathToGreen(r));
});

// ---- Manifest wiring ----
test('manifest exposes all 7 read-only actions to the agent and the MCP server', () => {
  const m = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const actions = ['assess-issue-readiness', 'assess-release-readiness', 'find-ship-blockers', 'get-decision-log', 'simulate-release-scenario', 'plan-path-to-green', 'draft-go-no-go-brief'];
  const block = (name) => m.split('\n  ' + name + ':')[1].split(/\n  [a-z]/)[0];
  for (const a of actions) {
    assert.ok(block('rovo:agent').includes('- ' + a), 'agent ' + a);
    assert.ok(block('rovo:mcp').includes('- ' + a), 'mcp ' + a);
  }
  assert.equal((m.match(/actionVerb: GET/g) || []).length, actions.length);
  assert.match(m, /scopes:\n\s+- read:jira-work\s*$/);
  assert.ok(m.includes(APP_NAME));
});

test('no explanation of the ranking leaks into user-facing text', () => {
  const md = releaseReportMarkdown(R) + goNoGoBriefMarkdown(R, planPathToGreen(R)) + planText(planPathToGreen(R));
  for (const w of ['weight', 'downstream', 'fan-in', 'formula', 'because']) assert.ok(!md.toLowerCase().includes(w), w);
});
