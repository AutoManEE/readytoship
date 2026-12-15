// What each step of the release page shows, as plain data (results only). The page and the tests both read it from here.
import { planPathToGreen } from './simulate.js';
import { bestPath, bestPathText, readySteps, stoppedByText } from './bestpath.js';
import { getRules } from './rules.js';
import { goNoGoBriefMarkdown, recommendationFor } from './format.js';
import { buildChatContext, suggestNext } from './chat.js';


const arr = (x) => (Array.isArray(x) ? x : []);
const isOpen = (a) => a.statusCategory !== 'done';
const byRank = (x, y) => (x.rank ?? 9999) - (y.rank ?? 9999) || x.key.localeCompare(y.key);
export const keyList = (keys, max = 8) => (keys.length > max ? keys.slice(0, max).join(', ') + ' and ' + (keys.length - max) + ' more' : keys.join(', '));
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

/** Deliverables and the tasks that feed each one. The release comes first when more tasks feed it. */
export function deliverablesStep(report) {
  const open = arr(report.issues).filter(isOpen);
  /** @type {{ key: string, summary: string, isRelease: boolean, feeders: string[], order?: number, count?: number }[]} */
  const rows = [];
  if (open.length) rows.push({ key: String(report.version || 'Release'), summary: 'The release', isRelease: true, feeders: open.slice().sort(byRank).map((a) => a.key) });
  for (const a of open) {
    const feeders = arr(a.prerequisites).map((p) => p.key);
    if (feeders.length) rows.push({ key: a.key, summary: a.summary, isRelease: false, feeders });
  }
  rows.sort((x, y) => y.feeders.length - x.feeders.length || x.key.localeCompare(y.key));
  rows.forEach((r, i) => { r.order = i + 1; r.count = r.feeders.length; });
  const also = arr(report.stillNeeds).filter((x) => x.kind !== 'prerequisite');
  return { rows, also };
}

/** What each task needs first, per task ("None" when it can start now) and what each task holds back. */
export function prerequisitesStep(report) {
  const rows = arr(report.issues).filter(isOpen).slice().sort(byRank).map((a) => ({
    key: a.key, summary: a.summary, rank: a.rank ?? null, state: a.state,
    prerequisites: arr(a.prerequisites).map((p) => p.key),
    holdsBack: arr(a.deliverables).filter((d) => d.kind !== 'release').map((d) => d.key),
  }));
  return { rows, changes: arr(report.couldChange) };
}

/** Step 5. One row per task with plain yes/no columns and the resulting rank. Results only. */
export function prioritiesStep(report, { preset = null, best = null } = {}) {
  const bp = best || bestPath(report, { preset });
  const target = getRules(preset || report.preset).verdicts.ready;
  const onPath = new Set(readySteps(bp, target).map((s) => s.key));
  const open = arr(report.issues).filter(isOpen);
  const blockedKeys = new Set(open.filter((a) => arr(a.findings).some((f) => f.id === 'unresolved-blockers')).map((a) => a.key));
  const holding = new Set(open.flatMap((a) => arr(a.findings).filter((f) => f.id === 'unresolved-blockers').flatMap((f) => arr(f.refs))));
  const rows = arr(report.issues).map((a) => ({
    key: a.key, summary: a.summary,
    blocked: isOpen(a) && blockedKeys.has(a.key),
    holdingOthers: isOpen(a) && holding.has(a.key),
    onPath: isOpen(a) && onPath.has(a.key),
    done: !isOpen(a),
    rank: isOpen(a) ? a.rank ?? null : null,
  }));
  rows.sort((x, y) => (x.rank ?? 9999) - (y.rank ?? 9999) || x.key.localeCompare(y.key));
  return { rows };
}

/** Step 6. One entry per key decision or recommendation. The brief text goes under each entry. */
export function decisionsStep(report, { plan = null, best = null } = {}) {
  const p = plan || planPathToGreen(report);
  const bp = best || bestPath(report);
  const ctx = buildChatContext(report, { plan: p });
  const entries = [];
  const call = recommendationFor(report.verdict.key, report.blockers.length);
  entries.push({ id: 'ship-call', kind: 'recommendation', title: 'Ship call: ' + call + ' (' + report.score + '/100, ' + report.verdict.label + ')',
    lines: [report.done + ' of ' + report.total + ' tasks are done. ' + plural(report.blockers.length, 'task is', 'tasks are') + ' blocked.'], markdown: goNoGoBriefMarkdown(report, p) });
  const next = suggestNext(ctx);
  if (next.key) entries.push({ id: 'finish-first', kind: 'recommendation', title: 'Finish ' + next.key + ' first', lines: [next.text] });
  else entries.push({ id: 'finish-first', kind: 'recommendation', title: 'Nothing is left that must be finished first', lines: [next.text] });
  entries.push({ id: 'best-path', kind: 'recommendation', title: bp.steps.length ? 'Best path: ' + plural(bp.steps.length, 'move', 'moves') + ' to ' + bp.max + '/100' : 'Best path: no move raises the score',
    lines: [bestPathText(bp), ...stoppedByText(bp)] });
  for (const d of arr(report.decisions)) {
    entries.push({ id: 'logged:' + d.issueKey + ':' + entries.length, kind: 'logged', title: 'Decision logged in ' + d.issueKey, lines: [d.decision + (d.author ? ' - ' + d.author : '') + (d.date ? ' (' + String(d.date).slice(0, 10) + ')' : '')] });
  }
  return { entries };
}

/** Step 7. The best path to the highest score, first. */
export function whatIfStep(report, { preset = null, plan = null, best = null } = {}) {
  const p = plan || planPathToGreen(report, { preset });
  const bp = best || bestPath(report, { preset });
  const ready = bp.max >= p.target;
  return { best: bp, plan: p, text: bestPathText(bp), summary: bp.steps.length > 8 ? bp.summary : '', stops: stoppedByText(bp) };
}
