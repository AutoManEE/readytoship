// What-If simulator and "path to green" planner.
// Works on an already-assessed release report, so it runs instantly in the browser (no Jira calls, no writes).
import { aggregateRelease, finishIssue } from './assess.js';
import { getRules, penaltyFor } from './rules.js';

const arr = (x) => (Array.isArray(x) ? x : []);

const uniq = (xs) => [...new Set(xs)];
const keyList = (x) => (Array.isArray(x) ? x : String(x || '').split(/[\s,;]+/))
  .map((s) => String(s).trim().toUpperCase()).filter(Boolean);
const fixList = (x) => (Array.isArray(x) ? x : String(x || '').split(/[\s,;]+/))
  .map((s) => String(s).trim()).filter((s) => s.includes(':'))
  .map((s) => { const i = s.indexOf(':'); return s.slice(0, i).toUpperCase() + ':' + s.slice(i + 1).toLowerCase(); });

export const EMPTY_SCENARIO = Object.freeze({ descope: [], complete: [], resolveBlockers: [], fix: [] });

export function normalizeScenario(s = {}) {
  return {
    descope: uniq(keyList(s.descope)),
    complete: uniq(keyList(s.complete)),
    resolveBlockers: uniq(keyList(s.resolveBlockers)),
    fix: uniq(fixList(s.fix)),
  };
}

export function mergeScenarios(a, b) {
  const x = normalizeScenario(a); const y = normalizeScenario(b);
  return normalizeScenario({ descope: [...x.descope, ...y.descope], complete: [...x.complete, ...y.complete], resolveBlockers: [...x.resolveBlockers, ...y.resolveBlockers], fix: [...x.fix, ...y.fix] });
}

export function toggleInScenario(scenario, lever) {
  const s = normalizeScenario(scenario);
  const [field, value] = lever.kind === 'descope' ? ['descope', lever.key] : lever.kind === 'resolveBlocker' ? ['resolveBlockers', lever.key] : lever.kind === 'complete' ? ['complete', lever.key] : ['fix', lever.key + ':' + lever.findingId];
  const has = s[field].includes(value);
  return { ...s, [field]: has ? s[field].filter((v) => v !== value) : [...s[field], value] };
}

export function scenarioHas(scenario, lever) {
  const s = normalizeScenario(scenario);
  if (lever.kind === 'descope') return s.descope.includes(lever.key);
  if (lever.kind === 'resolveBlocker') return s.resolveBlockers.includes(lever.key);
  if (lever.kind === 'complete') return s.complete.includes(lever.key);
  return s.fix.includes(lever.key + ':' + lever.findingId);
}

// Applies a scenario to assessed issues and re-scores them with the given rules.
export function applyScenario(issues, scenario, rules) {
  const s = normalizeScenario(scenario);
  const descoped = new Set(s.descope); const completed = new Set(s.complete);
  const resolved = new Set([...s.resolveBlockers, ...s.complete]); const fixes = new Set(s.fix);
  const gone = (k) => descoped.has(k) || completed.has(k) || resolved.has(k);
  return (issues || []).filter((a) => !descoped.has(a.key)).map((x) => {
    const a = Array.isArray(x.prerequisites) ? { ...x, prerequisites: x.prerequisites.filter((p) => !gone(p.key)) } : x;
    if (a.statusCategory === 'done') return finishIssue(a, rules);
    if (completed.has(a.key)) return finishIssue({ ...a, statusCategory: 'done', status: 'Done (what-if)' }, rules);
    const findings = [];
    for (const f of a.findings || []) {
      if (fixes.has(a.key + ':' + f.id)) continue;
      // A parent's open sub-tasks: finishing one in the what-if takes it off the parent's list.
      if (f.id === 'open-subtasks' && Array.isArray(f.refs) && f.refs.length) {
        const left = f.refs.filter((k) => !completed.has(k));
        if (!left.length) continue;
        if (left.length !== f.refs.length) { findings.push({ ...f, count: left.length, refs: left, title: left.length + ' open subtask' + (left.length > 1 ? 's' : ''), detail: left.join(', ') }); continue; }
      }
      if (f.id === 'unresolved-blockers' && Array.isArray(f.refs) && f.refs.length) {
        const left = f.refs.filter((k) => !resolved.has(k));
        if (!left.length) continue;
        if (left.length !== f.refs.length) {
          findings.push({ ...f, count: left.length, refs: left, title: left.length + ' unresolved blocker' + (left.length > 1 ? 's' : ''),
            detail: left.join(', '), action: 'Resolve or descope ' + left.join(', ') + ' before shipping.' });
          continue;
        }
      }
      findings.push(f);
    }
    return finishIssue({ ...a, findings }, rules);
  });
}

const rawScore = (issues, rules) => {
  const total = issues.length; if (!total) return 0;
  const open = issues.filter((a) => a.statusCategory !== 'done');
  if (!open.length) return 100;
  const completion = Math.round(((total - open.length) / total) * 100);
  let w = 0; let s = 0;
  for (const a of open) { const k = rules.priorityWeight[a.priority] ?? 1; w += k; s += k * a.score; }
  return 0.4 * completion + 0.6 * (w ? s / w : 100);
};

/**
 * The same score as rawScore(applyScenario(issues, scenario, rules), rules), worked out without rebuilding every issue.
 * Sums run in the same order, so the number is identical. Call it with Sets: completed, resolved (outside prerequisites),
 * descoped (moved out) and fixes ("KEY:finding-id").
 */
const NONE = new Set();
export function fastScorer(issues, rules) {
  const list = arr(issues);
  const prep = list.map((a) => {
    if (a.statusCategory === 'done') return { key: a.key, done: true };
    const fs = []; let bf = null; let sf = null;
    for (const f of arr(a.findings)) {
      if (f.id === 'unresolved-blockers' && Array.isArray(f.refs) && f.refs.length) bf = f;
      else if (f.id === 'open-subtasks' && Array.isArray(f.refs) && f.refs.length) sf = f;
      else fs.push({ id: f.id, pen: penaltyFor(f.id, f.count, rules) });
    }
    const other = fs.reduce((t, f) => t + f.pen, 0);
    return { key: a.key, done: false, fs, other, refs: bf ? bf.refs : null, count: bf ? bf.count : 0, subs: sf ? sf.refs : null, subCount: sf ? sf.count : 0, w: rules.priorityWeight[a.priority] ?? 1 };
  });
  return (completed = NONE, resolved = NONE, descoped = NONE, fixes = NONE) => {
    let total = 0; let open = 0; let w = 0; let s = 0;
    for (const p of prep) {
      if (descoped.has(p.key)) continue;
      total += 1;
      if (p.done || completed.has(p.key)) continue;
      open += 1;
      let pen = p.other;
      if (fixes.size) for (const f of p.fs) if (fixes.has(p.key + ':' + f.id)) pen -= f.pen;
      if (p.refs && !(fixes.size && fixes.has(p.key + ':unresolved-blockers'))) {
        let left = 0; for (const k of p.refs) if (!resolved.has(k) && !completed.has(k)) left += 1;
        if (left === p.refs.length) pen += penaltyFor('unresolved-blockers', p.count, rules);
        else if (left > 0) pen += penaltyFor('unresolved-blockers', left, rules);
      }
      if (p.subs && !(fixes.size && fixes.has(p.key + ':open-subtasks'))) {
        let left = 0; for (const k of p.subs) if (!completed.has(k)) left += 1;
        if (left === p.subs.length) pen += penaltyFor('open-subtasks', p.subCount, rules);
        else if (left > 0) pen += penaltyFor('open-subtasks', left, rules);
      }
      const score = Math.max(0, 100 - pen);
      w += p.w; s += p.w * score;
    }
    if (!total) return 0;
    if (!open) return 100;
    const completion = Math.round(((total - open) / total) * 100);
    return 0.4 * completion + 0.6 * (w ? s / w : 100);
  };
}

/** Score of a (normalized) scenario with the fast scorer. */
export function scenarioScore(fast, sc) {
  return fast(new Set(sc.complete), new Set(sc.resolveBlockers), new Set(sc.descope), new Set(sc.fix));
}

/**
 * Incremental scoring for big searches: a state for a plan (finished tasks + resolved outside items), and the score of that
 * plan plus a few more moves, worked out only for the tasks those moves touch. Search only: final numbers use fastScorer.
 */
export function incrementalScorer(issues, rules) {
  const list = arr(issues); const total = list.length;
  const P = list.map((a) => {
    if (a.statusCategory === 'done') return { key: a.key, done: true };
    let other = 0; let bf = null; let sf = null;
    for (const f of arr(a.findings)) {
      if (f.id === 'unresolved-blockers' && Array.isArray(f.refs) && f.refs.length) bf = f;
      else if (f.id === 'open-subtasks' && Array.isArray(f.refs) && f.refs.length) sf = f;
      else other += penaltyFor(f.id, f.count, rules);
    }
    const mult = (refs) => { const m = new Map(); for (const k of refs) m.set(k, (m.get(k) || 0) + 1); return m; };
    return { key: a.key, done: false, other, refMult: bf ? mult(bf.refs) : null, refsLen: bf ? bf.refs.length : 0, count: bf ? bf.count : 0,
      subMult: sf ? mult(sf.refs) : null, subsLen: sf ? sf.refs.length : 0, subCount: sf ? sf.count : 0, w: rules.priorityWeight[a.priority] ?? 1 };
  });
  const idx = new Map(P.map((p, i) => [p.key, i]));
  const refBy = new Map(); const subBy = new Map();
  const index = (m, i, by) => { if (m) for (const k of m.keys()) { if (!by.has(k)) by.set(k, []); by.get(k).push(i); } };
  P.forEach((p, i) => { index(p.refMult, i, refBy); index(p.subMult, i, subBy); });
  const scoreAt = (p, left, subLeft) => {
    let pen = p.other;
    if (p.refMult) pen += left === p.refsLen ? penaltyFor('unresolved-blockers', p.count, rules) : left > 0 ? penaltyFor('unresolved-blockers', left, rules) : 0;
    if (p.subMult) pen += subLeft === p.subsLen ? penaltyFor('open-subtasks', p.subCount, rules) : subLeft > 0 ? penaltyFor('open-subtasks', subLeft, rules) : 0;
    return Math.max(0, 100 - pen);
  };
  const value = (open, w, s) => (!total ? 0 : !open ? 100 : 0.4 * Math.round(((total - open) / total) * 100) + 0.6 * (w ? s / w : 100));
  function state(completed, resolved) {
    const gone = new Set([...completed, ...resolved]); const finished = new Set(completed);
    const doneIdx = new Set(); for (const k of completed) { const i = idx.get(k); if (i != null && !P[i].done) doneIdx.add(i); }
    const left = P.map((p) => { if (!p.refMult) return 0; let n = 0; for (const [k, m] of p.refMult) if (!gone.has(k)) n += m; return n; });
    const subLeft = P.map((p) => { if (!p.subMult) return 0; let n = 0; for (const [k, m] of p.subMult) if (!finished.has(k)) n += m; return n; });
    let open = 0; let w = 0; let s = 0;
    P.forEach((p, i) => { if (p.done || doneIdx.has(i)) return; open += 1; w += p.w; s += p.w * scoreAt(p, left[i], subLeft[i]); });
    return { gone, finished, doneIdx, left, subLeft, open, w, s, score: value(open, w, s) };
  }
  // What a few more moves change: tasks that become done, and tasks whose waits or open sub-tasks get shorter.
  function delta(st, completeKeys, resolveKeys) {
    const newDone = new Set();
    for (const k of completeKeys) { const i = idx.get(k); if (i != null && !P[i].done && !st.doneIdx.has(i)) newDone.add(i); }
    const dec = new Map(); const decSub = new Map(); const seen = new Set(); const seenSub = new Set();
    const live = (i) => !(P[i].done || st.doneIdx.has(i) || newDone.has(i));
    for (const k of [...completeKeys, ...resolveKeys]) {
      if (st.gone.has(k) || seen.has(k)) continue; seen.add(k);
      for (const i of refBy.get(k) || []) if (live(i)) dec.set(i, (dec.get(i) || 0) + P[i].refMult.get(k));
    }
    for (const k of completeKeys) {
      if (st.finished.has(k) || seenSub.has(k)) continue; seenSub.add(k);
      for (const i of subBy.get(k) || []) if (live(i)) decSub.set(i, (decSub.get(i) || 0) + P[i].subMult.get(k));
    }
    return { newDone, touched: new Set([...dec.keys(), ...decSub.keys()]), dec, decSub, seen, seenSub };
  }
  function trial(st, completeKeys, resolveKeys) {
    let { open, w, s } = st;
    const d = delta(st, completeKeys, resolveKeys);
    for (const i of d.newDone) { const p = P[i]; open -= 1; w -= p.w; s -= p.w * scoreAt(p, st.left[i], st.subLeft[i]); }
    for (const i of d.touched) { const p = P[i]; s += p.w * (scoreAt(p, st.left[i] - (d.dec.get(i) || 0), st.subLeft[i] - (d.decSub.get(i) || 0)) - scoreAt(p, st.left[i], st.subLeft[i])); }
    return value(open, w, s);
  }
  /** Makes the moves on the state itself (for ordering long plans without rebuilding the state each step). */
  function apply(st, completeKeys, resolveKeys) {
    const d = delta(st, completeKeys, resolveKeys);
    for (const i of d.newDone) { const p = P[i]; st.open -= 1; st.w -= p.w; st.s -= p.w * scoreAt(p, st.left[i], st.subLeft[i]); st.doneIdx.add(i); }
    for (const i of d.touched) {
      const p = P[i]; const l = st.left[i] - (d.dec.get(i) || 0); const sl = st.subLeft[i] - (d.decSub.get(i) || 0);
      st.s += p.w * (scoreAt(p, l, sl) - scoreAt(p, st.left[i], st.subLeft[i])); st.left[i] = l; st.subLeft[i] = sl;
    }
    for (const k of d.seen) st.gone.add(k);
    for (const k of d.seenSub) st.finished.add(k);
    st.score = value(st.open, st.w, st.s);
    return st;
  }
  return { state, trial, apply };
}

const FIX_LEVERS = {
  'no-assignee': { verb: 'assign owner', effort: 1, effortLabel: '2 min' },
  'no-acceptance-criteria': { verb: 'add criteria', effort: 1, effortLabel: '10 min' },
  'no-fix-version': { verb: 'set version', effort: 1, effortLabel: '1 min' },
  'unanswered-question': { verb: 'answer question', effort: 1, effortLabel: '5 min' },
  stale: { verb: 'post update', effort: 1, effortLabel: '5 min' },
  overdue: { verb: 'new due date', effort: 2, effortLabel: '15 min' },
  'due-soon-not-started': { verb: 'start today', effort: 2, effortLabel: 'today' },
  'open-subtasks': { verb: 'finish subtasks', effort: 4, effortLabel: 'hours' },
};

// Every safe "lever" a team could pull for this release, in plain words.
export function listLevers(report) {
  const levers = [];
  const open = (report.issues || []).filter((a) => a.statusCategory !== 'done');
  // Blockers inside the release are handled by "Finish"; only outside prerequisites get a separate "Resolve" lever.
  const openKeys = new Set(open.map((a) => a.key));
  const blockerKeys = uniq(open.flatMap((a) => (a.findings || []).filter((f) => f.id === 'unresolved-blockers').flatMap((f) => f.refs || []))).filter((k) => !openKeys.has(k));
  for (const key of blockerKeys) {
    const waiting = open.filter((a) => (a.findings || []).some((f) => f.id === 'unresolved-blockers' && (f.refs || []).includes(key))).map((a) => a.key);
    levers.push({ id: 'resolve:' + key, kind: 'resolveBlocker', key, group: 'Resolve', effort: 5, effortLabel: 'engineering',
      label: 'Resolve ' + key + ' → ' + waiting.join(', ') });
  }
  for (const a of open) {
    for (const f of a.findings || []) {
      const fx = FIX_LEVERS[f.id];
      if (!fx) continue;
      levers.push({ id: 'fix:' + a.key + ':' + f.id, kind: 'fix', key: a.key, findingId: f.id, group: 'Quick fixes', effort: fx.effort, effortLabel: fx.effortLabel,
        label: a.key + ': ' + fx.verb });
    }
  }
  // Only work that is already in progress can realistically be finished before the release.
  for (const a of open.filter((x) => x.statusCategory === 'indeterminate')) {
    levers.push({ id: 'complete:' + a.key, kind: 'complete', key: a.key, group: 'Finish', effort: 6,
      effortLabel: 'in progress', label: 'Finish ' + a.key });
  }
  // Required tasks (labeled must-ship) are never offered a move. Highest-priority work is never suggested for moving, but stays a manual choice.
  for (const a of open.filter((x) => !x.required)) {
    levers.push({ id: 'descope:' + a.key, kind: 'descope', key: a.key, group: 'Move to next release', effort: 6, effortLabel: 'team call',
      label: 'Move ' + a.key + ' to the next release', protected: a.priority === 'Highest' });
  }
  return levers;
}

export function simulateRelease(report, scenario = {}, { preset = null } = {}) {
  const rules = getRules(preset || report.preset);
  const s = normalizeScenario(scenario);
  // A required task can't be moved, even if a scenario asks for it.
  const requiredKeys = new Set((report.issues || []).filter((a) => a.required).map((a) => a.key));
  s.descope = s.descope.filter((k) => !requiredKeys.has(k));
  const opts = { rules, projectKey: report.projectKey, version: report.version, decisions: report.decisions || [], priorities: report.priorities || [] };
  const afterOpts = { ...opts, priorities: opts.priorities.filter((p) => !s.descope.includes(p.key) && !s.complete.includes(p.key) && !s.resolveBlockers.includes(p.key)).map((p, i) => ({ ...p, rank: i + 1 })) };
  const known = new Set((report.issues || []).map((a) => a.key));
  const blockerRefs = new Set((report.issues || []).flatMap((a) => (a.findings || []).flatMap((f) => f.refs || [])));
  const ignored = [
    ...s.descope.filter((k) => !known.has(k)), ...s.complete.filter((k) => !known.has(k)),
    ...s.resolveBlockers.filter((k) => !blockerRefs.has(k)), ...s.fix.filter((x) => !known.has(x.split(':')[0])),
  ];
  const baseIssues = applyScenario(report.issues, EMPTY_SCENARIO, rules);
  const afterIssues = applyScenario(report.issues, s, rules);
  const before = aggregateRelease(baseIssues, opts);
  const after = aggregateRelease(afterIssues, afterOpts);
  const changes = [
    ...s.resolveBlockers.filter((k) => blockerRefs.has(k)).map((k) => k + ' resolved'),
    ...s.descope.filter((k) => known.has(k)).map((k) => k + ' moved to the next release'),
    ...s.complete.filter((k) => known.has(k)).map((k) => k + ' finished'),
    ...s.fix.filter((x) => known.has(x.split(':')[0])).map((x) => { const [k, id] = x.split(':'); return k + ': ' + (FIX_LEVERS[id]?.verb || id); }),
  ];
  return { preset: rules.id, presetLabel: rules.label, scenario: s, before, after, delta: after.score - before.score, changes, ignored };
}

// Greedy "fastest path to green": at each step pick the lever with the most points per unit of effort.
export function planPathToGreen(report, { preset = null, target = null, maxSteps = 6 } = {}) {
  const rules = getRules(preset || report.preset);
  const goal = Math.max(1, Math.min(100, Number(target) || rules.verdicts.ready));
  const levers = listLevers(report).filter((l) => !l.protected);
  const fast = fastScorer(report.issues, rules);
  const scoreOf = (sc) => scenarioScore(fast, normalizeScenario(sc));
  const start = Math.round(scoreOf(EMPTY_SCENARIO));
  // You cannot finish an issue while it is still blocked, so "Finish" only unlocks once its blockers are resolved.
  const blockedBy = {};
  const issueBy = new Map((report.issues || []).map((a) => [a.key, a]));
  // Blockers and open sub-tasks in this release, the same waits the best path uses.
  for (const a of report.issues || []) blockedBy[a.key] = [...(a.findings || []).filter((f) => f.id === 'unresolved-blockers').flatMap((f) => f.refs || []),
    ...(a.findings || []).filter((f) => f.id === 'open-subtasks').flatMap((f) => f.refs || []).filter((k) => issueBy.has(k) && issueBy.get(k).statusCategory !== 'done')];
  const rank = (current, sc, used) => levers
    .filter((l) => !used.has(l.id))
    .filter((l) => l.kind !== 'complete' || (blockedBy[l.key] || []).every((k) => sc.resolveBlockers.includes(k) || sc.complete.includes(k)))
    .map((l) => { const next = scoreOf(mergeScenarios(sc, toggleInScenario(EMPTY_SCENARIO, l))); return { lever: l, gain: next - current, next }; })
    .filter((x) => x.gain > 0.0001)
    .sort((a, b) => b.gain / b.lever.effort - a.gain / a.lever.effort || b.gain - a.gain || a.lever.id.localeCompare(b.lever.id));

  const quickWins = rank(scoreOf(EMPTY_SCENARIO), EMPTY_SCENARIO, new Set()).slice(0, 3)
    .map((x) => ({ ...x.lever, gain: Math.round(x.gain * 10) / 10 }));

  let scenario = normalizeScenario(EMPTY_SCENARIO);
  let current = scoreOf(scenario);
  const used = new Set(); const steps = [];
  while (Math.round(current) < goal && steps.length < maxSteps) {
    const best = rank(current, scenario, used)[0];
    if (!best) break;
    scenario = mergeScenarios(scenario, toggleInScenario(EMPTY_SCENARIO, best.lever));
    used.add(best.lever.id);
    // A descoped issue's other levers no longer apply.
    if (best.lever.kind === 'descope') for (const l of levers) if (l.key === best.lever.key) used.add(l.id);
    steps.push({ ...best.lever, gain: Math.round(best.gain * 10) / 10, scoreAfter: Math.round(best.next) });
    current = best.next;
  }
  const finalScore = Math.round(current);
  // If the moves on offer stop short, work out which open tasks must be finished to reach the target.
  let finishToReady = null;
  if (finalScore < goal) {
    const byKey = Object.fromEntries((report.issues || []).map((a) => [a.key, a]));
    const openIn = (report.issues || []).filter((a) => a.statusCategory !== 'done');
    const blockersOf = (a) => blockedBy[a.key] || [];
    const chain = (k, acc, seen) => {
      if (seen.has(k)) return; seen.add(k);
      const a = byKey[k];
      if (a && a.statusCategory !== 'done') acc.add(k);
      for (const b of a ? blockersOf(a) : []) chain(b, acc, seen);
    };
    const rankOf = new Map((report.priorities || []).map((p) => [p.key, p.rank]));
    const cands = openIn.filter((a) => !scenario.descope.includes(a.key) && !scenario.complete.includes(a.key)).sort((x, y) => (rankOf.get(x.key) ?? 999) - (rankOf.get(y.key) ?? 999) || x.key.localeCompare(y.key));
    const chosen = new Set();
    let sc = scenario; let score = current; const order = [];
    for (const a of cands) {
      if (Math.round(score) >= goal) break;
      if (chosen.has(a.key)) continue;
      const need = new Set(); chain(a.key, need, new Set());
      const add = [...need].filter((k) => !chosen.has(k));
      if (!add.length) continue;
      const trial = normalizeScenario({ ...sc, complete: [...sc.complete, ...add] });
      const next = scoreOf(trial);
      if (next <= score + 0.0001) continue;
      add.forEach((k) => chosen.add(k)); order.push(...add.sort((x, y) => (rankOf.get(x) ?? 999) - (rankOf.get(y) ?? 999)));
      sc = trial; score = next;
    }
    if (order.length) finishToReady = { keys: order, scoreAfter: Math.round(score), reached: Math.round(score) >= goal, label: 'Finish ' + (order.length > 4 ? order.slice(0, 3).join(', ') + ' … (' + order.length + ' tasks)' : order.join(', ')) + ' to reach ' + (Math.round(score) >= goal ? 'Ready' : String(Math.round(score))) };
  }
  return { preset: rules.id, presetLabel: rules.label, target: goal, start, finalScore, reached: finalScore >= goal, steps, scenario, quickWins, finishToReady };
}
