// v8 review fixes: one order everywhere, task counts before percentages, plain wording, chat answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';
import { assessRelease } from '../src/engine/assess.js';
import { buildReleaseView } from '../src/engine/view.js';
import { buildChatContext, answerQuestion } from '../src/engine/chat.js';
import { doFirstList } from '../src/engine/readiness.js';
import { waitsFor } from '../src/engine/bestpath.js';
import { withBestOrder } from '../src/engine/order.js';
import { detailSplit, sharePercents } from '../src/engine/status.js';
import { releaseReportMarkdown, goNoGoBriefMarkdown, issueReportText } from '../src/engine/format.js';
import { createService } from '../src/service.js';
import { createActions } from '../src/actions.js';
import { readFileSync } from 'node:fs';

const PRESETS = ['startup', 'standard', 'strict'];
const raw = (id, preset) => {
  const sc = SCENARIOS[id];
  return assessRelease([...sc.issues, ...(sc.subtasks || [])], { now: sc.now, projectKey: sc.project, version: sc.version, ...(preset ? { rules: preset } : {}) });
};
const keysOf = (xs) => xs.map((x) => x.key);

/** Every task listed after everything it waits on (blockers and open sub-tasks) that is also on the list. */
function assertWaitsFirst(report, order, label) {
  const byKey = new Map(report.issues.map((a) => [a.key, a]));
  const pos = new Map(order.map((k, i) => [k, i]));
  for (const k of order) {
    const a = byKey.get(k);
    if (!a) continue;
    for (const w of waitsFor(a, byKey)) if (pos.has(w)) assert.ok(pos.get(w) < pos.get(k), label + ': ' + w + ' must come before ' + k);
  }
}

test('v8 order: Do these first, the Plan, the chat, and the agent/MCP ranks all follow the best path, for every release and strictness', async () => {
  for (const id of SCENARIO_IDS) for (const preset of PRESETS) {
    const label = id + '/' + preset;
    const v = buildReleaseView(raw(id), { preset });
    const best = v.best.steps.map((s) => s.key).filter((k, i, a) => a.indexOf(k) === i);
    const plan = keysOf(v.plan.rows);
    // The Plan starts with the best path, in its order, then the rest; Do these first is its top 3.
    assert.deepEqual(plan.slice(0, best.filter((k) => plan.includes(k)).length), best.filter((k) => plan.includes(k)), label + ': Plan follows the best path');
    assert.deepEqual(keysOf(v.overview.topTasks), plan.slice(0, v.overview.topTasks.length), label + ': Do these first = top of the Plan');
    assert.deepEqual(v.plan.rows.map((r) => r.order), v.plan.rows.map((_, i) => i + 1), label + ': one Order column, 1..n');
    assertWaitsFirst(v.report, plan, label);
    // Chat uses the same order.
    const ctx = buildChatContext(v.report, { preset, best: v.best, sim: { before: v.report } });
    assert.deepEqual(keysOf(ctx.r.priorities), plan, label + ': chat order');
    assert.deepEqual(keysOf(doFirstList(v.report)), plan, label + ': do-first list');
    const top = answerQuestion(ctx, 'top 3').text;
    v.overview.topTasks.forEach((t, i) => assert.ok(top.includes((i + 1) + '. ' + t.key), label + ': chat top 3 ' + top));
  }
});

test('v8 order: the agent and MCP actions read the same ranks as the page', async () => {
  const sc = SCENARIOS.easy;
  const all = [...sc.issues, ...(sc.subtasks || [])];
  const jira = { searchReleaseIssues: async () => all, getIssuesByKeys: async (ks) => all.filter((a) => ks.includes(a.key)), getIssue: async (k) => all.find((a) => a.key === k) };
  const svc = createService(jira, { now: () => sc.now });
  const acts = createActions(svc);
  const ai = await acts.assessIssue({ issueKey: 'EASY-4' });
  assert.equal(JSON.stringify(ai).match(/"doFirstOrder":(\d+)/)?.[1], '2', 'agent/MCP issue rank = page rank');
  const ar = JSON.stringify(await acts.assessRelease({ projectKey: sc.project, fixVersion: sc.version, version: sc.version }));
  assert.ok(ar.indexOf('EASY-3') > -1 && ar.indexOf('EASY-3') < ar.indexOf('EASY-4'), 'agent/MCP release lists EASY-3 first');
  const rel = await svc.release(sc.project, sc.version);
  assert.deepEqual(rel.report.priorities.slice(0, 2).map((p) => p.key), ['EASY-3', 'EASY-4']);
  assert.match(rel.markdown, /1\. \*\*EASY-3\*\*/);
  const md = releaseReportMarkdown(rel.report);
  assert.ok(md.indexOf('| 1 | EASY-3') > -1, 'markdown Tasks table starts with EASY-3');
  const brief = goNoGoBriefMarkdown(rel.report, null);
  assert.match(brief, /\*\*Do these first:\*\* 1\. EASY-3, 2\. EASY-4/);
  const iss = await svc.issue('EASY-4');
  assert.equal(iss.assessment.rank, 2);
});

test('v8 order: Small release starts with EASY-3; in the Big release PLAT-31 comes before HARD-111', () => {
  const easy = buildReleaseView(raw('easy'), {});
  assert.deepEqual(keysOf(easy.overview.topTasks).slice(0, 2), ['EASY-3', 'EASY-4']);
  for (const preset of PRESETS) {
    const v = buildReleaseView(raw('hard'), { preset });
    const plan = keysOf(v.plan.rows);
    assert.ok(plan.indexOf('PLAT-31') > -1 && plan.indexOf('PLAT-31') < plan.indexOf('HARD-111'), preset + ': PLAT-31 before HARD-111');
  }
  // withBestOrder is safe to call twice and never changes a done task.
  const r = raw('demo');
  const once = withBestOrder(r);
  assert.equal(withBestOrder(once), once);
  assert.ok(once.issues.filter((a) => a.statusCategory === 'done').every((a, i) => a.rank === r.issues.filter((x) => x.statusCategory === 'done')[i].rank));
});

test('v8 percentages: counts first; 3 of 6 is 50%, 3 of 9 is 33%, equal counts get equal percentages', () => {
  assert.deepEqual(sharePercents([3, 3], 6), [50, 50]);
  assert.deepEqual(sharePercents([3, 3, 3], 9), [33, 33, 33]);
  assert.deepEqual(sharePercents([1, 1, 1, 1, 2], 6), [17, 17, 17, 17, 33]);
  for (let n = 1; n < 40; n += 1) {
    const fake = Array.from({ length: n }, (_, i) => ({ state: ['not-started', 'pending', 'wip', 'complete', 'complete'][i % 5] }));
    const s = detailSplit(fake);
    const byCount = new Map();
    for (const x of s) { if (byCount.has(x.count)) assert.equal(byCount.get(x.count), x.pct, 'n=' + n); byCount.set(x.count, x.pct); }
  }
  const md = releaseReportMarkdown(raw('demo'));
  assert.ok(md.includes('Blocked: 2 tasks · 22%'), 'counts before percentages in reports');
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  assert.match(ui, /\{s\.label\}: \{tasksN\(s\.count\)\} · \{s\.pct\}%/, 'legend shows the count first');
});

test('v8 missing details: one list whose heading matches what it lists', () => {
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  assert.ok(!ui.includes('Also missing details'), 'no second "also missing" list');
  assert.ok(!ui.includes('No task is missing information'));
  assert.match(ui, /needAll\.length\} \{needAll\.length === 1 \? 'task needs' : 'tasks need'\} details/);
  for (const id of SCENARIO_IDS) {
    const v = buildReleaseView(raw(id), {});
    const lacking = v.report.issues.filter((a) => a.statusCategory !== 'done' && (a.findings || []).some((f) => ['no-assignee', 'no-acceptance-criteria', 'unanswered-question'].includes(f.id)));
    assert.equal(v.blockers.missing.length + v.blockers.alsoMissing.length, lacking.length, id);
  }
});

test('v8 wording: owner said once, no task "Score: 100%", "Holds up" not "Feeds", no "can start now" for work in progress, strictness announcement', () => {
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  assert.ok(!/\{x\.text\}\{x\.owner/.test(ui), 'the needs text already names the owner');
  assert.ok(!ui.includes("' strictness:"), 'no "Strict strictness:"');
  assert.match(ui, /'Strictness set to ' \+ label \+ ':'/);
  for (const id of SCENARIO_IDS) {
    const v = buildReleaseView(raw(id), {});
    const ctx = buildChatContext(v.report, { best: v.best, sim: { before: v.report } });
    for (const a of v.report.issues.filter((x) => x.statusCategory !== 'done').slice(0, 25)) {
      const t = answerQuestion(ctx, 'tell me about ' + a.key).text;
      assert.ok(!/Score: \d+%/.test(t), id + ' ' + a.key + ': no task score label');
      assert.ok(!/Feeds/.test(t), id + ': Holds up, not Feeds');
      if (a.statusCategory === 'indeterminate') assert.ok(!/can start now/.test(t), id + ' ' + a.key + ': in progress');
    }
    for (const r of v.plan.rows) if (r.status === 'In progress') assert.ok(!/can start now/.test(r.why), id + ' ' + r.key);
    const inProgress = v.report.issues.filter((a) => a.statusCategory === 'indeterminate').map((a) => a.key);
    const hits = JSON.stringify(v.decisions).match(/[^"]{0,60}can start now/g) || [];
    for (const k of inProgress) assert.ok(!hits.some((x) => x.startsWith(k + ' ')), id + ' ' + k + ': decision log says in progress, not "can start now"');
    for (const row of v.blockers.missing.concat(v.blockers.alsoMissing)) assert.ok((row.text.match(/Owner:/g) || []).length <= 1, row.text);
    const md = releaseReportMarkdown(v.report);
    assert.ok(!/Feeds/.test(md));
    for (const a of v.report.issues.filter((x) => x.statusCategory !== 'done').slice(0, 10)) assert.ok(!/\| Score: /.test(issueReportText(a)));
  }
});

test('v8 chat: "What\'s holding up" names each task with its summary', () => {
  const v = buildReleaseView(raw('demo'), {});
  const ctx = buildChatContext(v.report, { best: v.best, sim: { before: v.report } });
  const t = answerQuestion(ctx, "What's holding up SHIP-108?").text;
  assert.match(t, /SHIP-108 - /);
  const pre = v.report.issues.find((a) => a.key === 'SHIP-108').prerequisites.map((p) => p.key);
  for (const k of pre) assert.match(t, new RegExp('- ' + k + ' - \\S'), t);
});

test('v8 chat: the suggested questions stay after every answer', () => {
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  assert.match(ui, /const buttons = uniq\(\[\.\.\.next\.slice\(0, 3\), \.\.\.starters\]\)/);
});
