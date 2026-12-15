// One place that decides what ReadyToShip says about a release: the verdict sentence, the do-first order, why each task is
// first, and the what-if. The release page, the chat, the Rovo agent actions and the MCP tools all call these functions,
// so the same release always gets the same answer everywhere.
import { verdictLine } from './format.js';
import { simulateRelease } from './simulate.js';
import { getRules } from './rules.js';
import { pendingKind, stateText } from './status.js';
import { waitsFor } from './bestpath.js';
import { withBestOrder } from './order.js';

export { verdictLine };

const arr = (x) => (Array.isArray(x) ? x : []);
const isOpen = (a) => a.statusCategory !== 'done';
export const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
export const keyList = (keys, max = 6) => (keys.length > max ? keys.slice(0, max).join(', ') + ' and ' + (keys.length - max) + ' more' : keys.join(', '));
const blockersOf = (a) => [...new Set(arr(a.findings).filter((f) => f.id === 'unresolved-blockers').flatMap((f) => arr(f.refs)))];

/** The verdict sentence for a release report, with the strictness it was scored with. */
export function verdictFor(report, preset = null) {
  return verdictLine(report, getRules(preset || report.preset));
}

/** key -> the open tasks that cannot finish until it does: tasks it blocks, and the parent of an open sub-task. */
export function holdsUpIndex(report) {
  const byKey = new Map(arr(report.issues).map((a) => [a.key, a]));
  const idx = new Map();
  const add = (k, w) => { if (!idx.has(k)) idx.set(k, []); if (!idx.get(k).includes(w)) idx.get(k).push(w); };
  for (const a of arr(report.issues).filter(isOpen)) {
    for (const k of blockersOf(a)) add(k, a.key);
    if (a.subtaskOf && byKey.has(a.subtaskOf) && isOpen(byKey.get(a.subtaskOf))) add(a.key, a.subtaskOf);
  }
  return idx;
}

/** Why a task is where it is in the do-first order, in a few plain words. */
export function whyFirst(a, holds, inside) {
  if (holds.length) return 'Holds up ' + plural(holds.length, 'task', 'tasks') + ': ' + keyList(holds, 4);
  if (!inside) return 'Outside this release';
  if (a && blockersOf(a).length) return 'Waits on ' + keyList(blockersOf(a), 4);
  if (a && a.statusCategory === 'indeterminate') return 'Already in progress';
  if (a && a.priority && /^(highest|high)$/i.test(a.priority)) return a.priority + ' priority in Jira';
  return 'Nothing to wait for: it can start now';
}

/**
 * The do-first order: every open task in this release and every outside item an open task waits on, numbered from 1.
 * "Do these first" is the top 3 of this list, and the Plan tab shows all of it, so they always agree.
 */
export function doFirstList(raw) {
  // One order everywhere: the best path's order (a no-op when the report is already in it).
  const report = withBestOrder(raw);
  const byKey = new Map(arr(report.issues).map((a) => [a.key, a]));
  const idx = holdsUpIndex(report);
  const rank = new Map(arr(report.priorities).map((p) => [p.key, p.rank]));
  const byRank = (x, y) => (rank.get(x) ?? 9999) - (rank.get(y) ?? 9999) || x.localeCompare(y);
  return arr(report.priorities).map((p, i) => {
    const a = byKey.get(p.key) || null;
    const holds = (idx.get(p.key) || []).slice().sort(byRank);
    return {
      order: p.rank ?? i + 1, key: p.key, summary: p.summary || a?.summary || '', outside: !a, subtaskOf: a?.subtaskOf || null,
      status: a ? stateText(a) : 'Outside this release', stateKey: a ? (a.state === 'pending' ? pendingKind(a) : a.state) : 'not-started',
      owner: a?.assignee || null, holdsUp: holds, why: whyFirst(a, holds, Boolean(a)),
    };
  });
}

/**
 * What finishing some tasks takes: each task plus every open task it still waits on (blockers and its own open sub-tasks),
 * and every outside item on the way (resolved instead of finished). Done tasks are listed separately.
 */
export function finishScenario(report, keys) {
  const byKey = new Map(arr(report.issues).map((a) => [a.key, a]));
  const complete = []; const resolve = []; const already = []; const seen = new Set();
  const visit = (k) => {
    if (seen.has(k)) return; seen.add(k);
    const a = byKey.get(k);
    if (!a) { resolve.push(k); return; }
    if (!isOpen(a)) return;
    complete.push(k);
    for (const b of waitsFor(a, byKey)) visit(b);
  };
  const asked = [...new Set(arr(keys).map((k) => String(k).trim().toUpperCase()).filter(Boolean))];
  for (const k of asked) { const a = byKey.get(k); if (a && !isOpen(a)) already.push(k); else visit(k); }
  const requested = asked.filter((k) => complete.includes(k) || resolve.includes(k));
  const extra = complete.filter((k) => !asked.includes(k));
  return { complete, resolve, already, requested, extra };
}

/** Re-scores the release with a scenario and says what that means, with the same verdict sentence as the page. */
export function whatIf(report, scenario, { preset = null } = {}) {
  const rules = getRules(preset || report.preset);
  const sim = simulateRelease(report, scenario, { preset: rules.id });
  const was = new Map(arr(sim.before.issues).map((a) => [a.key, a]));
  const unblocked = arr(sim.after.issues).filter((a) => isOpen(a) && blockersOf(was.get(a.key) || {}).length && !blockersOf(a).length).map((a) => a.key);
  return {
    sim, before: { score: sim.before.score, verdict: verdictLine(sim.before, rules) }, after: { score: sim.after.score, verdict: verdictLine(sim.after, rules) },
    unblocked, reachesReady: sim.after.verdict.key === 'ready' && sim.before.verdict.key !== 'ready' && !arr(sim.after.blockers).length,
  };
}

/** "What if I finish X?": the answer lines the chat shows and the Rovo/MCP what-if returns, word for word. */
export function whatIfFinish(report, keys, { preset = null } = {}) {
  const f = finishScenario(report, keys);
  const lines = f.already.map((k) => k + ' is already complete.');
  if (!f.complete.length && !f.resolve.length) return { lines, scenario: null, result: null, finish: f };
  const scenario = { complete: f.complete, resolveBlockers: f.resolve };
  const r = whatIf(report, scenario, { preset });
  lines.unshift('If you finish ' + keyList(f.requested, 3) + ', the score goes from ' + r.before.score + '% to ' + r.after.score + '%. ' + r.after.verdict.text);
  if (f.extra.length) lines.push('To finish ' + keyList(f.requested, 3) + ', ' + keyList(f.extra, 4) + (f.extra.length === 1 ? ' has' : ' have') + ' to be finished first.');
  if (r.unblocked.length) lines.push('Unblocked: ' + keyList(r.unblocked) + '.');
  lines.push('Nothing in Jira changes.');
  return { lines, scenario, result: r, finish: f };
}
