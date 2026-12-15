// Four task states, always shown in this order.
export const STATES = [
  { key: 'not-started', label: 'Not Started', color: 'blue' },
  { key: 'pending', label: 'Blocked or missing info', color: 'red' },
  { key: 'wip', label: 'Work In Progress', color: 'yellow' },
  { key: 'complete', label: 'Complete', color: 'green' },
];
export const STATE_KEYS = STATES.map((s) => s.key);
export const stateLabel = (key) => (STATES.find((s) => s.key === key) || STATES[0]).label;

// Findings that mean a task is waiting on something before it can move.
export const PENDING_FINDINGS = new Set(['unresolved-blockers', 'unanswered-question', 'no-acceptance-criteria', 'no-assignee']);

// Order: done is complete; anything waiting on another task is pending (blocked); work that has started counts as
// in progress even when it is missing an owner or acceptance criteria; other missing info is pending (missing info).
export function stateOf(a) {
  if (a.statusCategory === 'done') return 'complete';
  if ((a.findings || []).some((f) => f.id === 'unresolved-blockers')) return 'pending';
  if (a.statusCategory === 'indeterminate') return 'wip';
  if ((a.findings || []).some((f) => PENDING_FINDINGS.has(f.id))) return 'pending';
  return 'not-started';
}

/** Why a pending task is pending: 'blocked' (waits on another task) or 'missing' (missing an owner, criteria or an answer). */
export function pendingKind(a) {
  return (a.findings || []).some((f) => f.id === 'unresolved-blockers') ? 'blocked' : 'missing';
}

// Plain, sentence-case words for the page and the chat. Pending is shown as two parts: Blocked and Missing info.
export const STATE_TEXT = { 'not-started': 'Not started', pending: 'Pending', blocked: 'Blocked', missing: 'Missing info', wip: 'In progress', complete: 'Complete' };
export const stateText = (a) => (a && a.state === 'pending' ? STATE_TEXT[pendingKind(a)] : STATE_TEXT[(a && a.state) || 'not-started'] || 'Not started');

/** Whole-number percentages that add up to exactly 100: Not started, Blocked, Missing info, In progress, Complete. */
export function detailSplit(issues) {
  const KEYS = ['not-started', 'blocked', 'missing', 'wip', 'complete'];
  const COLOR = { 'not-started': 'blue', blocked: 'red', missing: 'red', wip: 'yellow', complete: 'green' };
  const kindOf = (a) => { const s = a.state || stateOf(a); return s === 'pending' ? pendingKind(a) : s; };
  const total = issues.length;
  const counts = KEYS.map((k) => issues.filter((a) => kindOf(a) === k).length);
  const pct = sharePercents(counts, total);
  return KEYS.map((k, i) => ({ key: k, label: STATE_TEXT[k], color: COLOR[k], count: counts[i], pct: pct[i] }));
}

/**
 * Each slice's share of all tasks, rounded on its own (3 of 6 is 50%, 3 of 9 is 33%). Equal counts always get equal
 * percentages; the total can be 99 or 101, which is fine because the task counts are shown first.
 */
export function sharePercents(counts, total) {
  if (!total) return counts.map(() => 0);
  return counts.map((c) => Math.round((c * 100) / total));
}

/**
 * Older rule, kept for reference and its tests: whole-number percentages that add up to exactly 100 (largest remainder), where slices with the same number of tasks always
 * show the same percentage. Spare points go to whole groups of equal slices, biggest remainder first; if a group is too big for
 * what is left, the remainder is settled on the largest slice so the total stays 100.
 */
export function largestRemainder(counts, total) {
  if (!total) return counts.map(() => 0);
  const raw = counts.map((c) => (c * 100) / total);
  const pct = raw.map(Math.floor);
  let left = 100 - pct.reduce((x, y) => x + y, 0);
  const groups = new Map();
  counts.forEach((c, i) => { if (c > 0 && raw[i] !== pct[i]) { if (!groups.has(c)) groups.set(c, []); groups.get(c).push(i); } });
  const order = [...groups.values()].sort((a, b) => (raw[b[0]] - pct[b[0]]) - (raw[a[0]] - pct[a[0]]) || b.length - a.length || a[0] - b[0]);
  for (const g of order) {
    if (left <= 0) break;
    if (g.length <= left) { for (const i of g) pct[i] += 1; left -= g.length; }
  }
  if (left > 0) {
    let big = 0; counts.forEach((c, i) => { if (c > counts[big]) big = i; });
    const alone = counts.filter((c) => c === counts[big]).length === 1;
    if (alone) {
      // Round the next group up too, and settle the difference on the one largest slice (a point changes its share the least).
      const g = order.find((x) => pct[x[0]] === Math.floor(raw[x[0]]) && x.length > left && !x.includes(big));
      if (g) { for (const i of g) pct[i] += 1; left -= g.length; }
      pct[big] += left; left = 0;
    } else {
      // Every slice ties with another (for example 3 equal slices): equal shares cannot add up to 100, so plain largest remainder.
      const rest = raw.map((r, i) => ({ i, rem: r - pct[i] })).filter((x) => counts[x.i] > 0 && x.rem > 0).sort((a, b) => b.rem - a.rem || a.i - b.i);
      for (let k = 0; left > 0 && rest.length; k = (k + 1) % rest.length, left -= 1) pct[rest[k].i] += 1;
    }
  }
  return pct;
}

// Counts and each slice's rounded share (see sharePercents).
export function stateSplit(issues) {
  const total = issues.length;
  const counts = STATES.map((s) => issues.filter((a) => (a.state || stateOf(a)) === s.key).length);
  if (!total) return STATES.map((s) => ({ ...s, count: 0, pct: 0 }));
  const pct = sharePercents(counts, total);
  return STATES.map((s, i) => ({ ...s, count: counts[i], pct: pct[i] }));
}
