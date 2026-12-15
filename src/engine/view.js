// Everything the release page shows, as plain data: the resolver returns this and the page only draws it.
// Results only: facts, ranks and scores, with Jira keys and summaries.
import { bestPath, readyPlanFromBest, readySteps } from './bestpath.js';
import { doFirstList, keyList } from './readiness.js';
import { goNoGoBriefMarkdown, recommendationFor, verdictLine } from './format.js';
import { detailSplit, pendingKind, stateText } from './status.js';
import { buildChatContext, suggestNext } from './chat.js';
import { getRules } from './rules.js';
import { prioritiesStep } from './steps.js';
import { withBestOrder } from './order.js';
import { blendYellowGreen, greenFraction } from './gradient.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const isOpen = (a) => a.statusCategory !== 'done';
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

// The four tabs the page shows, and the plain column names it uses.
export const TABS = [
  { key: 'overview', label: 'Overview', about: 'The score, the one-line call and the tasks to do first.' },
  { key: 'blockers', label: 'Blockers', about: 'What is stuck, what it waits on, and what is missing.' },
  { key: 'plan', label: 'Plan', about: 'Every open task in order, and the moves that raise the score most.' },
  { key: 'why', label: 'Why this score', about: 'What lowers the score, and the full decision log.' },
];
// One table, one Order column: the do-first order is the best path's order, with the score after each move.
export const PLAN_COLUMNS = ['Order', 'Task', 'Status', 'Score after this', 'Holds up'];
export const MOVES_COLUMNS = ['Order', 'Move', 'Score after this'];
const NEED_TEXT = { 'no-assignee': 'an owner', 'no-acceptance-criteria': 'acceptance criteria', 'unanswered-question': 'an answer to an open question' };
const joinAnd = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);
/** "Needs an owner and acceptance criteria." / "Needs acceptance criteria. Owner: Ana." Never names the owner twice. */
export function needsText(needs, owner) {
  return 'Needs ' + joinAnd(needs) + '.' + (owner ? ' Owner: ' + owner + '.' : needs.includes('an owner') ? '' : ' No owner yet.');
}

/** The Overview, Blockers, Plan and Why tabs: Jira keys and summaries, plain words, no internal codes. */
export function tabViews(report, bp, rules, pri, doFirst = doFirstList(report)) {
  const issues = arr(report.issues);
  const byKey = new Map(issues.map((a) => [a.key, a]));
  const priBy = new Map(arr(report.priorities).map((p) => [p.key, p]));
  const open = issues.filter(isOpen);
  const sum = (k) => byKey.get(k)?.summary || priBy.get(k)?.summary || '';
  const task = (k) => ({ key: k, summary: sum(k), outside: !byKey.has(k), ...(byKey.get(k)?.subtaskOf ? { subtaskOf: byKey.get(k).subtaskOf } : {}) });
  const rankOf = (k) => byKey.get(k)?.rank ?? priBy.get(k)?.rank ?? 9999;
  const byRank = (x, y) => rankOf(x) - rankOf(y) || x.localeCompare(y);
  const blockersOf = (a) => [...new Set(arr(a.findings).filter((f) => f.id === 'unresolved-blockers').flatMap((f) => arr(f.refs)))];
  // Blockers: each blocked task and what it waits on; each unfinished item and how many tasks wait on it.
  const blocked = open.filter((a) => blockersOf(a).length).sort((x, y) => byRank(x.key, y.key))
    .map((a) => ({ ...task(a.key), waitsOn: blockersOf(a).sort(byRank).map(task) }));
  const waiting = new Map();
  for (const a of open) for (const k of blockersOf(a)) waiting.set(k, [...(waiting.get(k) || []), a.key]);
  const holding = [...waiting.entries()].map(([k, w]) => ({ ...task(k), status: byKey.has(k) ? stateText(byKey.get(k)) : 'Outside this release', waiting: w.sort(byRank).map(task) }))
    .sort((x, y) => y.waiting.length - x.waiting.length || byRank(x.key, y.key));
  // Missing info: the same tasks the bar counts as "Missing info". Tasks that are blocked or in progress and also miss
  // details are listed apart, so the two numbers always match.
  const needRow = (a) => { const needs = arr(a.findings).filter((f) => NEED_TEXT[f.id]).map((f) => NEED_TEXT[f.id]); return { ...task(a.key), needs, owner: a.assignee || null, status: stateText(a), text: needsText(needs, a.assignee || null) }; };
  const lacking = open.filter((a) => arr(a.findings).some((f) => NEED_TEXT[f.id])).sort((x, y) => byRank(x.key, y.key));
  const missing = lacking.filter((a) => a.state === 'pending' && pendingKind(a) === 'missing').map(needRow);
  const alsoMissing = lacking.filter((a) => !(a.state === 'pending' && pendingKind(a) === 'missing')).map(needRow);
  // Plan: the whole do-first order (the top 3 are "Do these first"), then the moves that raise the score most.
  const target = rules.verdicts.ready;
  const priRow = new Map(pri.rows.map((r) => [r.key, r]));
  const fast = readySteps(bp, target);
  const fastKeys = new Set(fast.map((s) => s.key));
  const readyKey = bp.max >= target && fast.length ? fast[fast.length - 1].key : null;
  const n = bp.steps.length;
  const stepAt = new Map(bp.steps.map((s, i) => [s.key, { s, i }]));
  const rows = doFirst.map((d) => {
    const r = priRow.get(d.key);
    const st = stepAt.get(d.key);
    return { ...d, blocked: r ? r.blocked : false, holdingOthers: d.holdsUp.length > 0 || Boolean(r && r.holdingOthers), fastest: (r ? r.onPath : fastKeys.has(d.key)) ? 'Yes' : 'Later',
      verb: st ? (st.s.kind === 'complete' ? 'Finish' : 'Resolve') : d.outside ? 'Resolve' : 'Finish',
      scoreAfter: st ? st.s.scoreAfter : null, color: st ? blendYellowGreen(greenFraction(st.i + 1, n)) : null, readyHere: d.key === readyKey };
  });
  const moves = bp.steps.map((s, i) => ({ order: i + 1, kind: s.kind, verb: s.kind === 'complete' ? 'Finish' : 'Resolve', ...task(s.key), scoreAfter: s.scoreAfter, color: blendYellowGreen(greenFraction(i + 1, n)) }));
  const movesHeader = !n ? 'No move raises the score. It stays at ' + bp.max + '%.' : 'Best path: from ' + bp.start + '% to ' + bp.max + '% in ' + plural(n, 'move', 'moves') + '.';
  // Why: what lowers the score most, in plain words (no weights), and how strictness sets the marks.
  const reasons = open.flatMap((a) => arr(a.findings).map((f) => ({ ...task(a.key), reason: String(f.title).replace(/(\d+) day\(s\)/g, (_, d) => d + (d === '1' ? ' day' : ' days')), sev: f.severity, pen: f.penalty })))
    .sort((x, y) => ({ blocker: 0, high: 1, medium: 2, low: 3 }[x.sev] - { blocker: 0, high: 1, medium: 2, low: 3 }[y.sev]) || y.pen - x.pen || byRank(x.key, y.key))
    .slice(0, 8).map(({ pen: _p, sev: _s, ...rest }) => rest);
  return {
    blockers: { blocked, holding, missing, alsoMissing },
    plan: { columns: PLAN_COLUMNS, rows, movesColumns: MOVES_COLUMNS, movesHeader, moves, readyAt: target, readyAfter: readyKey ? rows.findIndex((r) => r.key === readyKey) + 1 : null },
    why: { reasons, strictness: { label: rules.label, ready: rules.verdicts.ready, caveats: rules.verdicts.caveats } },
  };
}

/**
 * The decision log in plain words, grouped by Jira key: the release call and best path first, then each task in do-first
 * order (what to do, what it waits on, what it holds up, what it still needs), then the decisions written in Jira.
 */
export function decisionLog(report, bp, rules, doFirst = doFirstList(report)) {
  const byKey = new Map(arr(report.issues).map((a) => [a.key, a]));
  const target = rules.verdicts.ready;
  const line = verdictLine(report, rules);
  const nBlocked = arr(report.blockers).length ? new Set(arr(report.blockers).map((b) => b.issueKey)).size : 0;
  const release = [
    { title: 'The call: ' + line.text, lines: [report.done + ' of ' + report.total + ' tasks are done. ' + plural(nBlocked, 'task is', 'tasks are') + ' blocked.'] },
    { title: bestPathHeader(bp), lines: [bp.summary || 'No move raises the score.'] },
  ];
  const toReady = readySteps(bp, target);
  if (report.score >= target) release.push({ title: 'Ready now', lines: ['The score is ' + report.score + '%, and Ready starts at ' + target + '%.'] });
  else if (toReady.length) release.push({ title: 'Reach Ready in ' + plural(toReady.length, 'move', 'moves'), lines: ['The first ' + plural(toReady.length, 'move', 'moves') + ' of the best path reach ' + toReady[toReady.length - 1].scoreAfter + '% (Ready starts at ' + target + '%).'] });
  const stepOf = new Map(bp.steps.map((s, i) => [s.key, { n: i + 1, s }]));
  const groups = doFirst.map((d) => {
    const a = byKey.get(d.key);
    const out = [];
    if (d.order === 1) out.push({ title: 'Do this first', lines: [d.why + '.'] });
    const st = stepOf.get(d.key);
    if (st) out.push({ title: 'Best path move ' + st.n + ': ' + (st.s.kind === 'complete' ? 'finish' : 'resolve'), lines: ['After this move the score is ' + st.s.scoreAfter + '%.'] });
    if (a) {
      const pre = arr(a.prerequisites).map((p) => p.key);
      out.push(pre.length ? { title: 'Wait for ' + plural(pre.length, 'item', 'items'), lines: [d.key + ' needs ' + keyList(pre, 8) + ' first.'] } : (a.statusCategory === 'indeterminate' ? { title: 'Keep going', lines: [d.key + ' is already in progress and needs nothing else first.'] } : { title: 'Start now', lines: [d.key + ' needs nothing first, so it can start now.'] }));
      const needs = arr(a.findings).filter((f) => NEED_TEXT[f.id]).map((f) => NEED_TEXT[f.id]);
      if (needs.length) out.push({ title: 'Still missing information', lines: [needsText(needs, a.assignee || null)] });
    } else out.push({ title: 'Outside this release', lines: [d.key + ' is not in this release, so its timing can change.'] });
    if (d.holdsUp.length) out.push({ title: 'Holds up ' + plural(d.holdsUp.length, 'task', 'tasks'), lines: [d.key + ' holds up ' + keyList(d.holdsUp, 8) + '.'] });
    return { id: d.key, key: d.key, summary: d.summary, outside: d.outside, ...(d.subtaskOf ? { subtaskOf: d.subtaskOf } : {}), decisions: out.map((x, i) => ({ id: d.key + '.' + (i + 1), ...x })) };
  });
  const logged = arr(report.decisions).map((x, i) => ({ id: 'logged.' + (i + 1), key: x.issueKey, title: x.issueKey + ': ' + x.decision, lines: [[x.author, x.date ? String(x.date).slice(0, 10) : null].filter(Boolean).join(', ') || 'Written in Jira'] }));
  return [
    { key: 'release', title: 'The release', items: release.map((x, i) => ({ id: 'release.' + (i + 1), ...x })) },
    { key: 'tasks', title: 'Task by task', groups },
    { key: 'logged', title: 'Written in Jira ("Decision:" lines)', items: logged },
  ];
}

export function bestPathHeader(bp) {
  if (!bp.steps.length) return 'Best path: already at ' + bp.max + '%';
  return 'Best path: ' + bp.start + '% to ' + bp.max + '% in ' + plural(bp.steps.length, 'move', 'moves');
}

const byKeyOf = (report, k) => arr(report.issues).find((a) => a.key === k) || null;

/** The best path without the bulky simulation, for the chat (so the page never has to work it out again). */
export const bestPathLite = (bp) => ({ start: bp.start, max: bp.max, reached100: bp.reached100, steps: bp.steps.map((s) => ({ key: s.key, kind: s.kind, label: s.label, scoreAfter: s.scoreAfter, blockedAfter: s.blockedAfter })), blockedAtStart: bp.blockedAtStart, summary: bp.summary, stoppedBy: bp.stoppedBy, exact: bp.exact });

/**
 * The whole page, for one release and strictness. The Rovo agent and MCP tools read their answers from this same object.
 */
export function buildReleaseView(raw, { preset = null } = {}) {
  const rules = getRules(preset || raw.preset);
  const bp = bestPath(raw, { preset });
  // One order everywhere: ranks follow the best path.
  const report = withBestOrder(raw, { preset: rules.id, best: bp });
  const pri = prioritiesStep(report, { preset, best: bp });
  const doFirst = doFirstList(report);
  const tabs = tabViews(report, bp, rules, pri, doFirst);
  const line = verdictLine(report, rules);
  const groupsOf = new Map();
  for (const a of arr(report.issues)) if (a.uploadDeliverable) groupsOf.set(a.uploadDeliverable, (groupsOf.get(a.uploadDeliverable) || 0) + 1);
  const deliverableGroups = groupsOf.size
    ? [...groupsOf].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 8).map(([name, n]) => ({ name, tasks: n }))
    : arr(report.issues).filter((a) => isOpen(a) && arr(a.prerequisites).length).sort((x, y) => y.prerequisites.length - x.prerequisites.length || x.key.localeCompare(y.key)).slice(0, 8).map((a) => ({ name: a.key + ' · ' + a.summary, tasks: a.prerequisites.length }));
  const view = {
    tabs: TABS,
    ...tabs,
    release: { project: report.projectKey, version: report.version, preset: rules.id, presetLabel: rules.label, ready: rules.verdicts.ready },
    overview: {
      score: report.score, verdict: report.verdict, line, total: report.total, done: report.done, blocked: new Set(arr(report.blockers).map((b) => b.issueKey)).size,
      split5: detailSplit(arr(report.issues)), deliverables: deliverableGroups,
      topTasks: doFirst.slice(0, 3),
      readyAt: rules.verdicts.ready,
    },
    decisions: { sections: decisionLog(report, bp, rules, doFirst) },
    whatIf: { header: bestPathHeader(bp), start: bp.start, max: bp.max, moves: bp.steps.length, summary: bp.summary || '', exact: bp.exact },
    best: bestPathLite(bp),
    // The chat runs in the page from this same report (no network), with the same engine.
    report,
  };
  return view;
}
