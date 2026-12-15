// One order everywhere: the do-first order IS the best path's order (the moves that raise the score most, each task
// after everything it waits on). Tasks the best path does not reach come after, still never before what they wait on.
// Every view (page, chat, Rovo agent, MCP tools, reports) reads ranks from a report passed through withBestOrder.
import { bestPath, waitsFor } from './bestpath.js';

const arr = (x) => (Array.isArray(x) ? x : []);

/** The keys in do-first order for this report and strictness. */
export function bestOrderKeys(report, bp) {
  const pri = arr(report.priorities);
  const listed = new Set(pri.map((p) => p.key));
  const byKey = new Map(arr(report.issues).map((a) => [a.key, a]));
  const wanted = [...bp.steps.map((s) => s.key).filter((k) => listed.has(k)), ...pri.map((p) => p.key)];
  const out = []; const seen = new Set();
  // Depth-first: a task's open waits (blockers and open sub-tasks) always go in before it. No recursion, so long chains are fine.
  const place = (start) => {
    if (seen.has(start)) return;
    const stack = [[start, false]]; const onStack = new Set([start]);
    while (stack.length) {
      const [k, expanded] = stack.pop();
      if (seen.has(k)) continue;
      if (expanded) { seen.add(k); out.push(k); continue; }
      stack.push([k, true]);
      const a = byKey.get(k);
      const waits = a ? waitsFor(a, byKey).filter((w) => listed.has(w) && !seen.has(w) && !onStack.has(w)) : [];
      for (const w of waits.slice().reverse()) { onStack.add(w); stack.push([w, false]); }
    }
  };
  for (const k of wanted) place(k);
  return out;
}

/** A copy of the report whose priorities and issue ranks follow the best path. Safe to call more than once. */
export function withBestOrder(report, { preset = null, best = null } = {}) {
  if (!report || !arr(report.priorities).length) return report;
  // Without a strictness, an already ordered report keeps its order (it was ordered for the strictness on screen).
  if (!preset && report.orderedFor) return report;
  const key = preset || report.preset || 'standard';
  if (report.orderedFor === key) return report;
  const bp = best || bestPath(report, { preset });
  const keys = bestOrderKeys(report, bp);
  const pBy = new Map(report.priorities.map((p) => [p.key, p]));
  const priorities = keys.map((k, i) => ({ ...pBy.get(k), rank: i + 1 }));
  const rankOf = new Map(priorities.map((p) => [p.key, p.rank]));
  const issues = arr(report.issues).map((a) => (a.statusCategory === 'done' ? a : { ...a, rank: rankOf.get(a.key) ?? null }));
  return { ...report, priorities, issues, orderedFor: key };
}
