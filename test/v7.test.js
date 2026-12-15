// v7 regression tests: one test (or more) per bug fixed in v7, plus the proof that the page, the chat,
// the Rovo agent and the MCP tools all run the same scoring code and say the same words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessRelease } from '../src/engine/assess.js';
import { buildReleaseView } from '../src/engine/view.js';
import { answerQuestion, buildChatContext } from '../src/engine/chat.js';
import { verdictLine, whatIfFinish, doFirstList } from '../src/engine/readiness.js';
import { largestRemainder, detailSplit } from '../src/engine/status.js';
import { readUpload, buildUploadView, parseDeps, checkTasks, MAX_TASKS } from '../src/engine/upload.js';
import { createService } from '../src/service.js';
import { createActions } from '../src/actions.js';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';
import { NOW, issues, subtaskIssues } from './fixtures.js';

const assess = (id, preset) => { const sc = SCENARIOS[id]; return assessRelease([...sc.issues, ...(sc.subtasks || [])].filter((x, i, a) => a.findIndex((y) => y.key === x.key) === i), { now: sc.now, projectKey: sc.project, version: sc.version, preset }); };
const R = Object.fromEntries(SCENARIO_IDS.map((id) => [id, assess(id)]));
const V = Object.fromEntries(SCENARIO_IDS.map((id) => [id, buildReleaseView(R[id], {})]));
const enc = (s) => new TextEncoder().encode(s);

// A fake Jira that serves one scenario, so the service, the agent actions and the MCP tools run end to end.
const fakeJira = (id) => {
  const sc = SCENARIOS[id];
  return {
    getIssue: async (k) => sc.issues.find((i) => i.key === k),
    searchReleaseIssues: async () => sc.issues,
    listUnreleasedVersions: async () => [{ name: sc.version }],
    getIssuesByKeys: async (keys) => (sc.subtasks || []).filter((x) => keys.includes(x.key)),
  };
};
const actionsFor = (id) => createActions(createService(fakeJira(id), { now: () => SCENARIOS[id].now }));
const payload = (id, extra = {}) => ({ projectKey: SCENARIOS[id].project, version: SCENARIOS[id].version, ...extra });

// ---- 1. Sub-tasks with no fix version belong to their parent's release ----
test('v7 sub-tasks: a sub-task with no fix version is part of its parent release, labelled "Sub-task of SHIP-101"', async () => {
  const r = assessRelease(issues, { now: NOW, projectKey: 'SHIP', version: '2.4.0' });
  const sub = r.issues.find((a) => a.key === 'SHIP-103');
  assert.equal(sub.subtaskOf, 'SHIP-101');
  assert.ok(!sub.findings.some((f) => f.id === 'no-fix-version'), 'never "Not in any release" for a sub-task');
  const v = buildReleaseView(r, {});
  const row = v.overview.topTasks.find((t) => t.key === 'SHIP-103');
  assert.equal(row.subtaskOf, 'SHIP-101');
  assert.notEqual(row.status, 'Outside this release');
  assert.ok(!JSON.stringify(v.plan.rows.filter((x) => x.key === 'SHIP-103')).includes('Outside this release'));
  // The real service fetches the full sub-task records (owner, status) when Jira returns them.
  const svc = createService({ getIssue: async () => null, searchReleaseIssues: async () => issues, listUnreleasedVersions: async () => [], getIssuesByKeys: async (keys) => subtaskIssues.filter((x) => keys.includes(x.key)) }, { now: () => NOW });
  const rel = await svc.release('SHIP', '2.4.0');
  const full = rel.report.issues.find((a) => a.key === 'SHIP-103');
  assert.equal(full.assignee, 'Ben Cole');
  assert.ok(!full.partial);
  assert.match(rel.markdown, /\*\*SHIP-103\*\* Saved card picker UI - In progress \(sub-task of SHIP-101\)/);
});

// ---- 2. "Do these first", the Plan and the best path agree, numbered from 1 ----
test('v7 order: Do these first, the Plan order and the best path start the same way, numbered 1, 2, 3', () => {
  for (const id of SCENARIO_IDS) {
    const v = V[id];
    const top = v.overview.topTasks;
    assert.deepEqual(top.map((t) => t.order), top.map((_, i) => i + 1), id);
    assert.deepEqual(v.plan.rows.slice(0, top.length).map((r) => r.key), top.map((t) => t.key), id + ': Plan rows start with Do these first');
    assert.deepEqual(v.plan.rows.filter((r) => r.order != null).map((r) => r.order), v.plan.rows.filter((r) => r.order != null).map((_, i) => i + 1), id + ': Plan numbered from 1');
    assert.deepEqual(doFirstList(R[id]).slice(0, 3).map((t) => t.key), top.map((t) => t.key), id);
  }
  // Demo: the best path's first three moves are the same three tasks, and #1 says why it is first.
  const v = V.demo;
  assert.deepEqual(v.best.steps.slice(0, 3).map((s) => s.key), v.overview.topTasks.map((t) => t.key));
  assert.deepEqual(v.overview.topTasks.map((t) => t.key), ['SHIP-140', 'SHIP-103', 'SHIP-101']);
  assert.match(v.overview.topTasks[0].why, /^Holds up 2 tasks: SHIP-101, SHIP-108/);
});

test('v7 order: the "fastest way to Ready" never stops while tasks are still blocked', () => {
  for (const id of SCENARIO_IDS) {
    const b = V[id].best;
    const at = b.steps.findIndex((s) => s.scoreAfter >= V[id].release.ready && !s.blockedAfter);
    for (const [i, s] of b.steps.entries()) if (i < at) assert.ok(s.scoreAfter < V[id].release.ready || s.blockedAfter > 0, id + ' move ' + (i + 1));
    for (const r of V[id].plan.rows) if (r.fastest === 'Yes') assert.ok(b.steps.slice(0, at + 1).some((s) => s.key === r.key), id + ' ' + r.key);
  }
});

// ---- 3. One verdict sentence everywhere ----
test('v7 verdict: the main line, the chat, the Rovo agent and the MCP tools say the same sentence', async () => {
  for (const id of SCENARIO_IDS) {
    const sentence = verdictLine(R[id]).text;
    assert.equal(V[id].overview.line.text, sentence, id + ' page');
    const ctx = buildChatContext(R[id], { best: V[id].best });
    assert.equal(answerQuestion(ctx, 'why this score').text.split('\n')[0], sentence, id + ' chat');
    const acts = actionsFor(id);
    const rel = await acts.assessRelease(payload(id));
    assert.equal(rel.verdict, sentence, id + ' Rovo / MCP assess-release');
    assert.ok(rel.report.includes('**' + sentence + '**'), id + ' release report');
    assert.equal((await acts.planPath(payload(id))).verdict, sentence, id + ' plan');
    assert.ok((await acts.goNoGoBrief(payload(id))).includes('**' + sentence + '**'), id + ' brief');
    assert.ok((await acts.findBlockers(payload(id))).startsWith(sentence), id + ' blockers');
  }
});

test('v7 verdict: the chat what-if, the agent what-if and the MCP what-if give identical answers', async () => {
  for (const [id, key] of [['demo', 'SHIP-140'], ['demo', 'SHIP-101'], ['easy', 'EASY-4'], ['hard', 'HARD-102']]) {
    const ctx = buildChatContext(R[id], { best: V[id].best });
    const chat = answerQuestion(ctx, 'what if I finish ' + key).text;
    const agent = await actionsFor(id).simulateRelease(payload(id, { finish: key }));
    assert.equal(agent.summary, chat, id + ' ' + key);
    const w = whatIfFinish(R[id], [key]);
    assert.equal(w.lines.join('\n'), chat, id + ' ' + key + ' shared module');
    // The sentence after the score is the verdict sentence for the new score, never a label that disagrees.
    assert.ok(chat.includes(w.result.after.verdict.text), chat);
    assert.equal(agent.verdictAfter, w.result.after.verdict.text);
    assert.match(w.result.after.verdict.text, /^(Ready to ship|Ship with caveats|Not yet): \d+%\./);
  }
  assert.match(answerQuestion(buildChatContext(R.demo), 'what if I finish SHIP-140').text, /^If you finish SHIP-140, the score goes from 59% to 65%\. Not yet: 65%\. Unblock 1 task to ship with caveats\./);
});

test('v7 shared code: the MCP tools are the agent actions, and every action runs the shared module', () => {
  const man = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const block = (name) => { const m = man.match(new RegExp(name + ':\\n([\\s\\S]*?)\\n\\s{6}\\w', 'm')); return m ? [...m[1].matchAll(/-\s+([a-z-]+)/g)].map((x) => x[1]) : []; };
  const agentActions = [...man.match(/actions:\n((?:\s+- [a-z-]+\n)+)/)[1].matchAll(/- ([a-z-]+)/g)].map((x) => x[1]);
  const mcpTools = [...man.match(/tools:\n((?:\s+- [a-z-]+\n)+)/)[1].matchAll(/- ([a-z-]+)/g)].map((x) => x[1]);
  void block;
  assert.deepEqual(mcpTools, agentActions);
  assert.equal(agentActions.length, 7);
  const index = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.match(index, /createActions\(/);
  const acts = readFileSync(new URL('../src/actions.js', import.meta.url), 'utf8');
  assert.match(acts, /from '\.\/engine\/view\.js'/);
  assert.match(acts, /from '\.\/engine\/readiness\.js'/);
  const chat = readFileSync(new URL('../src/engine/chat.js', import.meta.url), 'utf8');
  assert.match(chat, /whatIfFinish/);
});

// ---- 4. Acceptance criteria column ----
test('v7 acceptance criteria: an "Acceptance criteria" column (or AC / Definition of done) is read and counted', async () => {
  for (const head of ['Acceptance criteria', 'AC', 'Definition of done']) {
    const csv = 'Task,Status,Owner,' + head + '\nBuy domain,To Do,Ana,Domain points at the site\nWrite docs,To Do,Ben,\n';
    const r = await readUpload('t.csv', enc(csv));
    assert.equal(r.tasks[0].ac, 'Domain points at the site', head);
    const v = buildUploadView(r.tasks, { name: 'T', now: NOW });
    const iss = v.report.issues;
    assert.ok(!iss.find((a) => a.summary === 'Buy domain').findings.some((f) => f.id === 'no-acceptance-criteria'), head + ': filled AC counts');
    assert.ok(iss.find((a) => a.summary === 'Write docs').findings.some((f) => f.id === 'no-acceptance-criteria'), head + ': empty AC is still missing');
  }
});

// ---- 5. Counts and percentages agree ----
test('v7 counts: equal counts get equal percentages, and the bar matches the Blockers tab', () => {
  assert.deepEqual(largestRemainder([1, 1, 1, 1, 2], 6), [17, 17, 17, 17, 32]);
  assert.equal(largestRemainder([1, 1, 1], 3).reduce((a, b) => a + b, 0), 100);
  for (let n = 1; n < 40; n += 1) {
    const counts = [n % 3, n % 5, n % 2, 1, n % 7];
    const p = largestRemainder(counts, counts.reduce((a, b) => a + b, 0));
    assert.equal(p.reduce((a, b) => a + b, 0), 100, String(counts));
  }
  for (const id of SCENARIO_IDS) {
    const v = V[id];
    const s = Object.fromEntries(v.overview.split5.map((x) => [x.key, x]));
    for (const x of v.overview.split5) assert.equal(x.pct, Math.round((x.count * 100) / v.overview.total), id);
    assert.equal(v.overview.split5.reduce((a, x) => a + x.count, 0), v.overview.total, id);
    assert.equal((s.missing || { count: 0 }).count, v.blockers.missing.length, id + ': missing info, bar = tab');
    assert.equal((s.blocked || { count: 0 }).count, v.blockers.blocked.length, id + ': blocked, bar = tab');
  }
  assert.deepEqual(detailSplit(R.demo.issues).map((x) => x.count), [1, 2, 1, 2, 3]);
});

// ---- 7. Contest release removed (see demo-data.test.js) and 13. plain English ----
test('v7 plain English: no internal codes or private labels in what the page, chat or agent show', async () => {
  const banned = /\b[RVD]\d{3}\b|\bT\d{3}\b|Pending Requirements|\bRequirements\b|\bVariables\b|outside this project|\bPriority: \d|day\(s\)/;
  for (const id of SCENARIO_IDS) {
    const { report, ...shown } = V[id];
    void report;
    assert.ok(!banned.test(JSON.stringify(shown)), id + ': ' + (JSON.stringify(shown).match(banned) || [])[0]);
    const ctx = buildChatContext(R[id], { best: V[id].best });
    for (const q of ['why this score', 'summary', 'top 3', 'what should I do next', 'how far from ready', "what's blocking us"]) {
      const t = answerQuestion(ctx, q).text;
      assert.ok(!banned.test(t), id + ' ' + q + ': ' + (t.match(banned) || [])[0]);
    }
    const acts = actionsFor(id);
    const all = JSON.stringify([await acts.assessRelease(payload(id)), await acts.planPath(payload(id)), await acts.goNoGoBrief(payload(id)), await acts.findBlockers(payload(id))]);
    assert.ok(!banned.test(all), id + ' agent: ' + (all.match(banned) || [])[0]);
  }
});

test('v7 plain English: overdue by 1 day / 3 days, and the owner is named once', () => {
  const r = assessRelease(issues, { now: NOW, projectKey: 'SHIP', version: '2.4.0' });
  const titles = r.issues.flatMap((a) => a.findings.map((f) => f.title));
  assert.ok(titles.some((t) => /Overdue by \d+ days?$/.test(t)) || !titles.some((t) => /Overdue/.test(t)));
  assert.ok(!titles.some((t) => /day\(s\)/.test(t)));
  const ctx = buildChatContext(r);
  const t = answerQuestion(ctx, 'SHIP-106').text;
  assert.ok((t.match(/Ana Ruiz/g) || []).length <= 1, t);
});

// ---- 13. Space-separated dependencies ----
test('v7 dependencies: "T001 T002" and "1 2" are read like "T001, T002"', () => {
  const tasks = [1, 2, 3].map((i) => ({ uid: 'u' + i, id: String(i), key: 'UP-' + i, code: 'T00' + i, title: 'Task ' + i, deps: [], depsText: '' }));
  assert.deepEqual(parseDeps('UP-1 UP-2', tasks, tasks[2]), ['UP-1', 'UP-2']);
  assert.deepEqual(parseDeps('UP-1, UP-2', tasks, tasks[2]), ['UP-1', 'UP-2']);
  assert.deepEqual(parseDeps('1 2', tasks, tasks[2]), ['1', '2']);
  // A real task name with spaces still resolves as one task.
  assert.deepEqual(parseDeps('Task 1', tasks, tasks[2]), ['Task 1']);
  const chk = checkTasks([{ ...tasks[0] }, { ...tasks[1], depsText: 'UP-1 nothing here' }, tasks[2]]);
  assert.ok(chk.problems >= 1, 'an entry that does not match is still flagged');
  const ok = checkTasks([{ ...tasks[0] }, { ...tasks[1] }, { ...tasks[2], depsText: 'UP-1 UP-2' }]);
  assert.equal(ok.problems, 0);
});

// ---- 10. Large files: a clear limit and a fast engine ----
test('v7 large files: more than 5,000 tasks gives a clear message; 2,000 tasks score in well under 2 seconds', async () => {
  assert.equal(MAX_TASKS, 5000);
  const big = 'Task,Status\n' + Array.from({ length: MAX_TASKS + 1 }, (_, i) => 'Task ' + i + ',To Do').join('\n');
  await assert.rejects(() => readUpload('big.csv', enc(big)), /reads up to 5,000 tasks per file/);
  const rows = Array.from({ length: 2000 }, (_, i) => 'T' + (i + 1) + ',Task ' + (i + 1) + ',' + (i % 4 === 0 ? 'Done' : i % 4 === 1 ? 'In Progress' : 'To Do') + ',Owner ' + (i % 9) + ',' + (i > 5 && i % 3 === 0 ? 'T' + (i - 3) + ' T' + (i - 5) : ''));
  const r = await readUpload('m.csv', enc('ID,Task,Status,Owner,Depends on\n' + rows.join('\n')));
  const t0 = performance.now();
  const v = buildUploadView(r.tasks, { name: 'M', now: NOW });
  const ms = performance.now() - t0;
  assert.equal(v.overview.total, 2000);
  assert.ok(ms < 2000, 'took ' + Math.round(ms) + ' ms');
});

test('v7 manifest: every action description fits the 255-character limit', () => {
  const man = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const descs = [...man.matchAll(/^ {6}description: \|\n((?: {8}.*\n)+)/gm)].map((m) => m[1].split('\n').map((l) => l.trim()).filter(Boolean).join(' '));
  assert.ok(descs.length >= 7);
  for (const d of descs) assert.ok(d.length <= 255, d.length + ': ' + d.slice(0, 60));
});

test('v7 plan: "Holding others up" is Yes for every task that holds another up, sub-tasks included', () => {
  for (const id of SCENARIO_IDS) for (const r of V[id].plan.rows) if (r.holdsUp && r.holdsUp.length) assert.equal(r.holdingOthers, true, id + ' ' + r.key);
  assert.equal(V.demo.plan.rows.find((r) => r.key === 'SHIP-103').holdingOthers, true);
});
