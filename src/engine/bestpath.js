// Best path to the highest score: searches combinations of moves (finish any open task, Not Started included,
// resolve an outside prerequisite) for the highest reachable score. Every task is required, so no task is ever moved to the next release.
// A finish only counts after everything the task waits on is finished or resolved in the same plan.
// Runs in the browser on an assessed report; nothing is written to Jira.
import { applyScenario, fastScorer, incrementalScorer, normalizeScenario, simulateRelease } from './simulate.js';
import { getRules } from './rules.js';

const arr = (x) => (Array.isArray(x) ? x : []);
const uniq = (xs) => [...new Set(xs)];
const EPS = 0.0001;
const EXACT_LIMIT = 20;
const SMOOTH_LIMIT = 300; // longer paths are not re-ordered (each check re-scores the whole path)
const HUGE = 400; // plans longer than this are ordered with the lazy greedy below

const rawScore = (issues, rules) => {
  const total = issues.length; if (!total) return 0;
  const open = issues.filter((a) => a.statusCategory !== 'done');
  if (!open.length) return 100;
  const completion = Math.round(((total - open.length) / total) * 100);
  let w = 0; let s = 0;
  for (const a of open) { const k = rules.priorityWeight[a.priority] ?? 1; w += k; s += k * a.score; }
  return 0.4 * completion + 0.6 * (w ? s / w : 100);
};

const blockersOf = (a) => uniq(arr(a.findings).filter((f) => f.id === 'unresolved-blockers').flatMap((f) => arr(f.refs)));
// A parent cannot be finished while its own sub-tasks in this release are still open.
const openSubtasksOf = (a, byKey) => uniq(arr(a.findings).filter((f) => f.id === 'open-subtasks').flatMap((f) => arr(f.refs))).filter((k) => byKey.has(k) && byKey.get(k).statusCategory !== 'done');
/** Everything a task must wait for before it can be finished: what blocks it, and its open sub-tasks in this release. */
export const waitsFor = (a, byKey) => uniq([...blockersOf(a), ...openSubtasksOf(a, byKey)]);
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

/** The moves on offer for this release. */
export function bestPathMoves(report) {
  const issues = arr(report.issues);
  const open = issues.filter((a) => a.statusCategory !== 'done');
  const openKeys = new Set(open.map((a) => a.key));
  const moves = [];
  const outside = uniq(open.flatMap(blockersOf)).filter((k) => !openKeys.has(k)).sort();
  for (const key of outside) moves.push({ id: 'resolve:' + key, kind: 'resolveBlocker', key, label: 'Resolve ' + key });
  for (const a of open) moves.push({ id: 'complete:' + a.key, kind: 'complete', key: a.key, label: 'Finish ' + a.key });
  return moves;
}

/** The highest score reachable with those moves, the best order to make them in, and what stops 100 if it cannot be reached. */
export function bestPath(report, { preset = null } = {}) {
  const rules = getRules(preset || report.preset);
  const issues = arr(report.issues);
  const byKey = new Map(issues.map((a) => [a.key, a]));
  const moves = bestPathMoves(report);
  const byId = new Map(moves.map((m) => [m.id, m]));
  const scenarioOf = (ids) => normalizeScenario({
    complete: ids.filter((i) => i.startsWith('complete:')).map((i) => i.slice(9)),
    resolveBlockers: ids.filter((i) => i.startsWith('resolve:')).map((i) => i.slice(8)),
    descope: ids.filter((i) => i.startsWith('descope:')).map((i) => i.slice(8)),
  });
  const fast = fastScorer(issues, rules);
  const inc = incrementalScorer(issues, rules);
  const split = (ids) => { const c = []; const r = []; for (const i of ids) { if (i.startsWith('complete:')) c.push(i.slice(9).toUpperCase()); else if (i.startsWith('resolve:')) r.push(i.slice(8).toUpperCase()); } return [c, r]; };
  const stateOf = (ids) => { const [c, r] = split(ids); return inc.state(c, r); };
  // Fast path: moves only finish tasks and resolve prerequisites, so the score is summed directly.
  const scoreOf = (ids) => {
    const completed = new Set(); const resolved = new Set(); const descoped = new Set();
    for (const i of ids) { if (i.startsWith('complete:')) completed.add(i.slice(9).toUpperCase()); else if (i.startsWith('resolve:')) resolved.add(i.slice(8).toUpperCase()); else if (i.startsWith('descope:')) descoped.add(i.slice(8).toUpperCase()); }
    return fast(completed, resolved, descoped);
  };
  // A finish only counts once everything it waits on (blockers and open sub-tasks) is finished or resolved in the same plan.
  const needsOf = new Map(moves.map((m) => [m.id, m.kind === 'complete' ? waitsFor(byKey.get(m.key), byKey).map((k) => (byKey.has(k) ? 'complete:' + k : 'resolve:' + k)) : []]));
  const needs = (m) => (m ? needsOf.get(m.id) || [] : []);
  const valid = (set) => [...set].every((id) => needs(byId.get(id)).every((n) => set.has(n)));
  // The move plus every move it needs first; null when one of those is not on offer. Walks without recursion, so long chains are fine.
  const bundle = (m, seen = new Set()) => {
    if (seen.has(m.id)) return [];
    const out = []; const stack = [m.id]; seen.add(m.id);
    while (stack.length) {
      const id = stack.pop(); out.push(id);
      for (const n of needs(byId.get(id))) { if (!byId.has(n)) return null; if (!seen.has(n)) { seen.add(n); stack.push(n); } }
    }
    return out;
  };
  const okBundle = new Map(); // id -> can every move it needs be made (memoized, no recursion)
  const canMake = (id) => {
    if (okBundle.has(id)) return okBundle.get(id);
    const ok = bundle(byId.get(id)) !== null;
    okBundle.set(id, ok);
    return ok;
  };

  const start = scoreOf([]);
  let best = { set: new Set(), score: start };
  let searched = 0;
  const descopes = (set) => [...set].filter((i) => i.startsWith('descope:')).length;
  const better = (set, score) => score > best.score + EPS || (Math.abs(score - best.score) <= EPS && (set.size < best.set.size || (set.size === best.set.size && descopes(set) < descopes(best.set))));
  const exact = moves.length <= EXACT_LIMIT;
  if (exact) {
    const n = moves.length;
    for (let mask = 1; mask < (1 << n); mask++) {
      const set = new Set(); for (let i = 0; i < n; i++) if (mask & (1 << i)) set.add(moves[i].id);
      if (!valid(set)) continue;
      searched += 1;
      const sc = scoreOf([...set]);
      if (better(set, sc)) best = { set, score: sc };
    }
  } else {
    // Too many moves to try every combination. Build the candidates below and keep the best one.
    // Candidate A: the plan that clears the release. Every open task is finished, and every
    // outside prerequisite of a finished task is resolved. This reaches 100 whenever the waits have no loop.
    const cands = [];
    const finishAll = moves.filter((m) => m.kind === 'complete').map((m) => m.id);
    const setA = new Set(); let okA = true;
    { const seenA = new Set(); for (const id of finishAll) { const b = bundle(byId.get(id), seenA); if (!b) { okA = false; break; } for (const x of b) setA.add(x); } }
    if (okA && valid(setA)) cands.push(setA);
    // 100 is the most any plan can reach, and every plan that reaches it finishes every task, so A is the answer when it gets there.
    const aWins = okA && cands.length && scoreOf([...setA]) >= 100 - EPS;
    // Candidate B: the same, but every task that may be moved out and is not needed by a task that must be finished is moved instead.
    const openKeys = new Set(issues.filter((x) => x.statusCategory !== 'done').map((x) => x.key));
    const mustFinish = new Set(issues.filter((x) => x.statusCategory !== 'done' && true).map((x) => x.key));
    const stack = [...mustFinish];
    while (stack.length) { const k = stack.pop(); for (const n of needs(byId.get('complete:' + k))) if (n.startsWith('complete:') && openKeys.has(n.slice(9)) && !mustFinish.has(n.slice(9))) { mustFinish.add(n.slice(9)); stack.push(n.slice(9)); } }
    const setB = new Set();
    if (!aWins) {
      for (const id of finishAll) { const k = id.slice(9); if (mustFinish.has(k)) { const b = bundle(byId.get(id)); if (b) for (const x of b) setB.add(x); } }
      for (const m of moves) if (m.kind === 'descope' && !mustFinish.has(m.key)) setB.add(m.id);
      for (const id of finishAll) { const k = id.slice(9); if (!mustFinish.has(k) && !setB.has('descope:' + k)) { const b = bundle(byId.get(id)); if (b) for (const x of b) setB.add(x); } }
      if (valid(setB)) cands.push(setB);
    }
    // Candidate C: the older step-by-step search, kept as a fallback (not needed when A already reaches 100).
    let cur = { set: new Set(), score: start };
    // Each bundle already holds everything its move needs, so a valid plan plus a bundle is still valid.
    const bundles = aWins ? new Map() : new Map(moves.map((m) => [m.id, canMake(m.id) ? bundle(m) : null]));
    for (let guard = 0; guard < (aWins ? 0 : 200); guard++) {
      let pick = null;
      const curIds = [...cur.set];
      const st = stateOf(curIds);
      for (const m of moves) {
        if (cur.set.has(m.id)) continue;
        const b = bundles.get(m.id); if (!b) continue;
        const added = [...new Set(b.filter((x) => !cur.set.has(x)))]; if (!added.length) continue;
        searched += 1;
        const [ac, ar] = split(added);
        const sc = inc.trial(st, ac, ar);
        const size = curIds.length + added.length;
        if (!(sc > cur.score + EPS && (!pick || sc > pick.score + EPS || (Math.abs(sc - pick.score) <= EPS && size < pick.set.size)))) continue;
        const set = new Set(curIds.concat(added));
        if (sc > cur.score + EPS && (!pick || sc > pick.score + EPS || (Math.abs(sc - pick.score) <= EPS && set.size < pick.set.size))) pick = { set, score: sc };
      }
      if (!pick) {
        let drop = null;
        for (const id of cur.set) {
          const set = new Set([...cur.set]); set.delete(id);
          for (const o of [...set]) if (!needs(byId.get(o)).every((x) => set.has(x))) set.delete(o);
          searched += 1;
          const sc = scoreOf([...set]);
          if (sc > cur.score + EPS && (!drop || sc > drop.score + EPS)) drop = { set, score: sc };
        }
        if (!drop) break;
        pick = drop;
      }
      cur = pick;
    }
    cands.push(cur.set);
    for (const set of cands) { searched += 1; const sc = scoreOf([...set]); if (better(set, sc)) best = { set, score: sc }; }
  }

  // Order the chosen moves. First clear every block (an outside item or a task that another task waits on, plus what those
  // need first), because no release is Ready while a task is blocked; then raise the score. Inside each part, always take
  // the valid next move that adds the most.
  const chosen = new Set(best.set);
  const unblock = new Set();
  {
    const stack = [];
    for (const id of chosen) {
      const m = byId.get(id); if (m.kind !== 'complete') continue;
      for (const b of blockersOf(byKey.get(m.key))) { const bid = byKey.has(b) ? 'complete:' + b : 'resolve:' + b; if (chosen.has(bid) && !unblock.has(bid)) { unblock.add(bid); stack.push(bid); } }
    }
    while (stack.length) for (const n of needs(byId.get(stack.pop()))) if (chosen.has(n) && !unblock.has(n)) { unblock.add(n); stack.push(n); }
  }
  const phase = (id) => (unblock.has(id) ? 0 : 1);
  const done = new Set(); const steps = []; let prev = start;
  const big = chosen.size > EXACT_LIMIT;
  if (chosen.size > HUGE) orderHuge();
  // Very long plans (big uploads): the same rule, but each move's gain is only worked out again when it reaches the top of the
  // queue (a lazy greedy), and the score is kept up to date move by move instead of being rebuilt.
  function orderHuge() {
    const st = inc.state([], []);
    const waiting = new Map(); const dependents = new Map();
    for (const id of chosen) { const ns = needs(byId.get(id)).filter((n) => chosen.has(n)); waiting.set(id, ns.length); for (const n of ns) { if (!dependents.has(n)) dependents.set(n, []); dependents.get(n).push(id); } }
    const heap = []; // max-heap on gain, then id (smaller id first, like the exact ordering)
    const before = (a, b) => phase(a.id) < phase(b.id) || (phase(a.id) === phase(b.id) && (a.g > b.g + EPS || (Math.abs(a.g - b.g) <= EPS && a.id < b.id)));
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (!before(heap[i], heap[p])) break; [heap[i], heap[p]] = [heap[p], heap[i]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1; const r = l + 1; let m = i; if (l < heap.length && before(heap[l], heap[m])) m = l; if (r < heap.length && before(heap[r], heap[m])) m = r; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; } } return top; };
    const gainOf = (id) => inc.trial(st, ...split([id])) - st.score;
    for (const [id, n] of waiting) if (!n) push({ id, g: gainOf(id) });
    while (heap.length) {
      const top = pop();
      const g = gainOf(top.id);
      if (heap.length && Math.abs(g - top.g) > EPS && before(heap[0], { id: top.id, g })) { push({ id: top.id, g }); continue; }
      inc.apply(st, ...split([top.id]));
      done.add(top.id);
      steps.push({ ...byId.get(top.id), gain: Math.round((st.score - prev) * 10) / 10, scoreAfter: Math.round(st.score) });
      prev = st.score;
      for (const d of dependents.get(top.id) || []) { const n = waiting.get(d) - 1; waiting.set(d, n); if (!n) push({ id: d, g: gainOf(d) }); }
    }
  }
  while (done.size < chosen.size) {
    let pick = null;
    const st = big ? stateOf([...done]) : null;
    const left = [...chosen].filter((i) => !done.has(i)).sort();
    const ready = left.filter((id) => needs(byId.get(id)).every((n) => done.has(n)));
    const firstPart = ready.some((id) => phase(id) === 0);
    for (const id of ready) {
      if (firstPart && phase(id) !== 0) continue;
      const sc = big ? inc.trial(st, ...split([id])) : scoreOf([...done, id]);
      if (!pick || sc > pick.sc + EPS) pick = { id, sc };
    }
    if (!pick) break;
    if (big) pick.sc = scoreOf([...done, pick.id]);
    done.add(pick.id);
    const m = byId.get(pick.id);
    steps.push({ ...m, gain: Math.round((pick.sc - prev) * 10) / 10, scoreAfter: Math.round(pick.sc) });
    prev = pick.sc;
  }

  // The path must never go down. Finishing a task that is already healthy can lower the average of the tasks still open, so a
  // move can score below the one before it. When that happens, try finishing that task earlier (never before what it waits on,
  // and never ahead of the moves that clear blocks). The new scores are worked out again, so every number shown is real.
  smoothDips();
  function smoothDips() {
    if (steps.length < 2 || steps.length > SMOOTH_LIMIT) return;
    const ids = steps.map((s) => s.id);
    const scoresOf = (order) => order.map((_, i) => scoreOf(order.slice(0, i + 1)));
    const dipTotal = (sc) => { let p = start; let t = 0; for (const x of sc) { if (x < p - EPS) t += p - x; p = x; } return t; };
    let order = ids; let sc = scoresOf(order); let total = dipTotal(sc);
    for (let pass = 0; pass < 12 && total > EPS; pass++) {
      let p = start; let at = -1;
      for (let i = 0; i < sc.length; i++) { if (sc[i] < p - EPS) { at = i; break; } p = sc[i]; }
      if (at < 0) break;
      const id = order[at];
      const lastBlockClear = phase(id) === 0 ? -1 : order.reduce((l, o, i) => (phase(o) === 0 ? i : l), -1);
      const after = Math.max(lastBlockClear, ...needs(byId.get(id)).map((n) => order.indexOf(n)));
      let bestTry = null;
      for (let j = after + 1; j < at; j++) {
        const next = order.slice(0, at).slice(0, j).concat([id], order.slice(j, at), order.slice(at + 1));
        const s2 = scoresOf(next); const t2 = dipTotal(s2);
        if (t2 < total - EPS && (!bestTry || t2 < bestTry.t - EPS)) bestTry = { next, s2, t: t2 };
        if (t2 <= EPS) break;
      }
      if (!bestTry) break;
      order = bestTry.next; sc = bestTry.s2; total = bestTry.t;
    }
    if (order === ids) return;
    steps.length = 0; let prevScore = start;
    order.forEach((id, i) => { steps.push({ ...byId.get(id), gain: Math.round((sc[i] - prevScore) * 10) / 10, scoreAfter: Math.round(sc[i]) }); prevScore = sc[i]; });
  }

  // How many tasks are still blocked after each move (Ready needs none).
  {
    const left = new Map(); const waitBy = new Map(); let blocked = 0;
    for (const a of issues) if (a.statusCategory !== 'done') { const bs = blockersOf(a); if (bs.length) { left.set(a.key, bs.length); blocked += 1; for (const b of bs) { if (!waitBy.has(b)) waitBy.set(b, []); waitBy.get(b).push(a.key); } } }
    const finished = new Set();
    for (const s of steps) {
      if (s.kind === 'complete') { finished.add(s.key); if ((left.get(s.key) || 0) > 0) blocked -= 1; }
      for (const w of waitBy.get(s.key) || []) { if (finished.has(w)) continue; const n = left.get(w) - 1; left.set(w, n); if (n === 0) blocked -= 1; }
      s.blockedAfter = blocked;
    }
  }
  const scenario = scenarioOf([...chosen]);
  const sim = simulateRelease(report, scenario, { preset: preset || report.preset });
  const max = sim.after.score;
  const left = sim.after.issues.filter((a) => a.statusCategory !== 'done').sort((x, y) => (x.rank ?? 9999) - (y.rank ?? 9999) || x.key.localeCompare(y.key));
  // What stops 100, read from what is still open after the path: tasks still open that the path did not finish or move.
  const stoppedBy = [];
  if (max < 100 && left.length) {
    const stuck = left.filter((a) => blockersOf(a).some((k) => !chosen.has('complete:' + k) && !chosen.has('resolve:' + k)));
    const stuckKeys = new Set(stuck.map((a) => a.key));
    const plain = left.filter((a) => !stuckKeys.has(a.key));
    if (plain.length) stoppedBy.push({ reason: plural(plain.length, 'task is', 'tasks are') + ' still open after the best path', keys: plain.map((a) => a.key) });
    if (stuck.length) stoppedBy.push({ reason: plural(stuck.length, 'task is', 'tasks are') + ' still open and waiting on work that cannot be finished or resolved', keys: stuck.map((a) => a.key) });
  }
  const summary = pathSummary(steps);
  const blockedAtStart = issues.filter((a) => a.statusCategory !== 'done' && blockersOf(a).length).length;
  return { target: 100, start: Math.round(start), blockedAtStart, max, reached100: max >= 100, steps, summary, scenario, verdict: sim.after.verdict, exact, searched, stoppedBy, sim };
}

/** One line that sums up a path: how many tasks to finish, resolve and move, in order. */
export function pathSummary(steps) {
  if (!steps.length) return '';
  const f = steps.filter((s) => s.kind === 'complete').length;
  const r = steps.filter((s) => s.kind === 'resolveBlocker').length;
  const d = steps.filter((s) => s.kind === 'descope').length;
  const parts = [];
  if (f) parts.push('Finish ' + plural(f, 'task', 'tasks'));
  if (r) parts.push('resolve ' + plural(r, 'outside prerequisite', 'outside prerequisites'));
  if (d) parts.push('move ' + plural(d, 'task', 'tasks') + ' to the next project');
  let t = parts.join(', ');
  t = t.charAt(0).toUpperCase() + t.slice(1);
  return t + ', in this order (' + plural(steps.length, 'move', 'moves') + ').';
}

/** One plain sentence about the result. */
export function bestPathText(bp) {
  if (!bp.steps.length) return bp.reached100 ? 'The project is already at 100.' : 'No moves on offer improve the score. It stays at ' + bp.max + '/100.';
  if (bp.reached100) return 'These ' + plural(bp.steps.length, 'move reaches', 'moves reach') + ' 100/100.';
  return 'The most these moves can reach is ' + bp.max + '/100.';
}

export function stoppedByText(bp) {
  return bp.reached100 ? [] : bp.stoppedBy.map((s) => 'What stops 100: ' + s.reason + ' (' + (s.keys.length > 4 ? s.keys.slice(0, 4).join(', ') + ' and ' + (s.keys.length - 4) + ' more' : s.keys.join(', ')) + ').');
}

/** The start of the best path, up to the first move that makes the release Ready (score at the mark and nothing blocked). */
export function readySteps(bp, target) {
  const okAt = (s) => s.scoreAfter >= target && !s.blockedAfter;
  if (bp.start >= target && !(bp.blockedAtStart > 0)) return [];
  const i = bp.steps.findIndex(okAt);
  return i < 0 ? bp.steps.slice() : bp.steps.slice(0, i + 1);
}

/** The best path cut at Ready, in the shape the Go/No-Go brief uses, so the brief and the page tell the same story. */
export function readyPlanFromBest(bp, target) {
  const steps = readySteps(bp, target);
  const finalScore = steps.length ? steps[steps.length - 1].scoreAfter : bp.start;
  return { target, start: bp.start, finalScore, reached: finalScore >= target, steps, quickWins: [], finishToReady: null };
}
