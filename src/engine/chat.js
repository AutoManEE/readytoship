// ReadyToShip chat. Every answer is built from the engine's own output (assessRelease, simulateRelease,
// planPathToGreen) and the release data. No outside AI, no network, no guessing: if a question is not one of
// the known ones, the reply says what can be asked.
import { EMPTY_SCENARIO, planPathToGreen, simulateRelease } from './simulate.js';
import { bestPath, bestPathText, readySteps, stoppedByText } from './bestpath.js';
import { verdictLine } from './format.js';
import { detailSplit, stateText } from './status.js';
import { getRules } from './rules.js';
import { holdsUpIndex, whatIfFinish } from './readiness.js';
import { withBestOrder } from './order.js';

// ---------- The status face ----------
export const FACES = {
  available: { emoji: '🤗', label: 'Available' },
  reading: { emoji: '🥸', label: 'Reading' },
  thinking: { emoji: '🤔', label: 'Thinking' },
  responding: { emoji: '😁', label: 'Responding' },
  waiting: { emoji: '🙂', label: 'Your turn' },
  complete: { emoji: '🤑', label: 'Complete' },
};
export const FACE_KEYS = Object.keys(FACES);

// ---------- Context: everything an answer may use ----------
/** @param {any} report the release report (what the Page loads)  @param {{ preset?: string|null, sim?: any, plan?: any, best?: any }} [opts] */
export function buildChatContext(raw, { preset = null, sim = null, plan = null, best = null } = {}) {
  const bp = best || bestPath(raw, { preset });
  const report = withBestOrder(raw, { preset: preset || raw.preset, best: bp });
  const s = sim && sim.before && sim.before.orderedFor ? sim : simulateRelease(report, EMPTY_SCENARIO, { preset });
  const ctx = { report, preset, r: s.before, best: bp };
  // The older step planner is only needed for a few answers, so it is worked out the first time one asks for it.
  let p = plan;
  Object.defineProperty(ctx, 'plan', { enumerable: true, get: () => p || (p = planPathToGreen(report, { preset })) });
  return ctx;
}

const arr = (x) => (Array.isArray(x) ? x : []);
const openOf = (r) => arr(r.issues).filter((a) => a.statusCategory !== 'done');
const requiredOpen = (r) => openOf(r); // every task is required
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const sign = (n) => (n > 0 ? '+' + n : n < 0 ? '-' + Math.abs(n) : '0');
const sentenceKeys = (keys, max = 6) => (keys.length > max ? keys.slice(0, max).join(', ') + ' and ' + (keys.length - max) + ' more' : keys.join(', '));

/** Complete = the score is Ready, nothing is blocking, and every task is done. */
export function isComplete(r) {
  return Boolean(r && r.total > 0 && (r.verdict.key === 'ready' || r.verdict.key === 'done') && r.blockers.length === 0 && requiredOpen(r).length === 0);
}
export const restingFace = (r) => (isComplete(r) ? 'complete' : 'available');

const byKey = (ctx) => {
  const m = new Map();
  for (const a of arr(ctx.r.issues)) m.set(a.key, a);
  return m;
};
const priorityOf = (ctx, key) => arr(ctx.r.priorities).find((p) => p.key === key) || null;
const summaryOf = (ctx, key) => byKey(ctx).get(key)?.summary || priorityOf(ctx, key)?.summary || '';
const outsideNote = (ctx, key) => (byKey(ctx).has(key) ? (byKey(ctx).get(key).subtaskOf ? ' (sub-task of ' + byKey(ctx).get(key).subtaskOf + ')' : '') : ' (outside this release)');
const labelOf = (ctx, key) => key + (summaryOf(ctx, key) ? ' - ' + summaryOf(ctx, key) : '') + outsideNote(ctx, key);
const NEEDS = { 'no-assignee': 'an owner', 'no-acceptance-criteria': 'acceptance criteria', 'unanswered-question': 'an answer to the open question' };
const needsOf = (a) => arr(a?.findings).filter((f) => NEEDS[f.id]).map((f) => NEEDS[f.id]);

/** A short, plain version of a task title: drop a trailing "on the Jira site", a ", deploy and" middle step, and brackets. */
export function shortTitle(summary) {
  let t = String(summary || '').replace(/\s*\([^)]*\)/g, '').replace(/\s+on the Jira site\.?$/i, '').replace(/,\s*deploy and\s+/i, ' and ').trim();
  if (t.length > 60) t = t.slice(0, 60).replace(/\s+\S*$/, '') + '...';
  return /^[A-Z][a-z]/.test(t) && !/^\S+:/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
}

// Open tasks that cannot finish until this one does (tasks it blocks, and the parent of an open sub-task): the same count the page shows.
const stuckOn = (ctx, key) => (ctx.holds || (ctx.holds = holdsUpIndex(ctx.r))).get(key)?.length || 0;

/** Points the release gains if this one task is finished (the engine's what-if, finishing only that task). */
function pointsFor(ctx, key) {
  const inside = byKey(ctx).has(key);
  const sim = simulateRelease(ctx.report, inside ? { complete: [key] } : { resolveBlockers: [key] }, { preset: ctx.preset });
  return sim.after.score - sim.before.score;
}

/** The one next step shown whenever the chat is idle: a plain sentence with the why, from engine numbers. */
export function suggestNext(ctx) {
  const r = ctx.r;
  if (!r.total) return { key: null, text: 'Add issues to this release to get started.' };
  if (isComplete(r)) return { key: null, text: 'Every task is done. This release is Ready.' };
  const top = arr(r.priorities)[0];
  if (!top) {
    const step = arr(ctx.plan.steps)[0];
    return step ? { key: step.key, text: 'Next: ' + step.label } : { key: null, text: 'Nothing is left to do.' };
  }
  const stuck = stuckOn(ctx, top.key);
  const pts = pointsFor(ctx, top.key);
  const before = ctx.r.score;
  const title = shortTitle(summaryOf(ctx, top.key));
  const head = 'Do this first: ' + top.key + (title ? ', ' + title : '') + outsideNote(ctx, top.key) + '.';
  const stuckText = stuck === 0 ? '' : stuck === 1 ? '1 task is stuck waiting on it' : stuck + ' tasks are stuck waiting on it';
  const ptsText = pts !== 0 ? 'finishing it ' + (pts > 0 ? 'raises' : 'lowers') + ' the score from ' + before + '% to ' + (before + pts) + '%' : 'finishing it does not change the score';
  const tail = stuckText ? stuckText + ', and ' + ptsText + '.' : ptsText[0].toUpperCase() + ptsText.slice(1) + '.';
  return { key: top.key, text: head + ' ' + tail };
}

// ---------- Matching typed questions ----------
const KEY_RE = /\b([a-z][a-z0-9]{1,9})-(\d{1,6})\b/gi;
const NOT_KEYS = new Set(['TOP', 'NO', 'GO', 'STEP', 'NEXT', 'STAGE', 'TIER', 'PHASE', 'SPRINT', 'Q', 'V', 'WEEK', 'DAY']);
export const normalizeQuestion = (text) => String(text || '').slice(0, 300).toLowerCase().replace(/[’‘]/g, "'").replace(/[?!.,;:]/g, ' ').replace(/\s+/g, ' ').trim();

/** @type {[string, RegExp][]} */
const INTENT_RULES = [
  ['owner', /\bwho (owns|is on|has|is working on|is assigned|is doing|runs)\b|\bowner\b|\bassigned to\b|\bassignee\b/],
  ['ship', /\bready to (ship|go|release|launch|go live)\b|\bship it\b|\b(can|should|could) (we|i) (ship|release|launch|go live)\b|\bgo live\b|\bis (it|this|the release|the project) ready\b|\bgo or no\b|\bgo\/no\b|\bready yet\b/],
  ['whatif', /\bwhat if\b|\bwhat happens if\b|\bif i (finish|complete|do|fix|resolve|move|close|push|drop)\b|\bsuppose\b/],
  ['blocking', /\bblock|\bstuck\b|\bholding (us )?up\b|\bwaiting (on|for)\b|\bin the way\b|\bdepend/],
  ['top3', /\btop\b|\bpriorit|\bmost important\b/],
  ['howfar', /\bhow far\b|\bhow close\b|\bfrom ready\b|\bto ready\b|\breach ready\b|\bare we ready\b|\bpoints to go\b|\bgap\b/],
  ['why', /\bwhy\b|\bscore\b|\bexplain\b|\bpenalt|\bpoints lost\b|\blowers?\b|\bhurting\b|\blowering\b|\bcosting\b/],
  ['next', /\bnext\b|\bshould i\b|\bshould we\b|\bwhat now\b|\bwhere (do|should) (i|we) (start|begin)\b|\bstart with\b|\bwork on\b|\bfocus\b|\bdo first\b|\bwhat (do|can|shall) (i|we) do\b|\bwhat to do\b/],
  ['summary', /\bsummar|\boverview\b|\bstatus\b|\bbrief\b|\breport\b|\bwhere are we\b|\bhow are we\b|\bhow is (it|the release)\b|\bsum (it )?up\b|\bsnapshot\b|\btl;?dr\b/],
];
const MOVE_RE = /\b(move|push|postpone|delay|defer|drop|descope)\b/;

const knownKeys = (ctx) => {
  const s = new Set(arr(ctx.r.issues).map((a) => a.key));
  for (const p of arr(ctx.r.priorities)) s.add(p.key);
  for (const a of arr(ctx.r.issues)) for (const f of arr(a.findings)) for (const k of arr(f.refs)) s.add(k);
  return s;
};

/** Returns { intent, keys, unknownKeys, move }. intent is one of next, why, blocking, top3, whatif, howfar, summary, task, empty, unknown. */
export function matchIntent(text, ctx) {
  const norm = normalizeQuestion(text);
  const known = knownKeys(ctx);
  const keys = []; const unknownKeys = [];
  for (const m of String(text || '').slice(0, 300).matchAll(KEY_RE)) {
    const k = (m[1] + '-' + m[2]).toUpperCase();
    if (known.has(k)) { if (!keys.includes(k)) keys.push(k); } else if (!NOT_KEYS.has(m[1].toUpperCase()) && !unknownKeys.includes(k)) unknownKeys.push(k);
  }
  if (!norm) return { intent: 'empty', keys, unknownKeys, move: false };
  let intent = (INTENT_RULES.find(([, re]) => re.test(norm)) || [])[0] || null;
  const hasKey = keys.length || unknownKeys.length;
  if (hasKey && MOVE_RE.test(norm)) intent = 'whatif';
  if (intent === 'summary' && hasKey) intent = 'task';
  if (intent === 'ship' && /\bwhat if\b/.test(norm)) intent = 'whatif';
  if (!intent && hasKey) intent = 'task';
  return { intent: intent || 'unknown', keys, unknownKeys, move: MOVE_RE.test(norm) };
}

// ---------- Answers ----------
const top3Questions = (ctx) => arr(ctx.r.priorities).slice(0, 3).map((p) => 'What if I finish ' + p.key + '?');

/** The task that is held up the most: the first blocked task in the engine's top risks, else the first blocked task. */
export function biggestBlocked(ctx) {
  const risk = arr(ctx.r.topRisks).find((t) => t.id === 'unresolved-blockers');
  if (risk) return risk.issueKey;
  return arr(ctx.r.blockers)[0]?.issueKey || null;
}

/**
 * The 3 quick buttons that matter most right now, picked from the release state. Labels always name a real key (or Ready).
 * Order: the biggest blocked task, the path to Ready, the top task's impact; then fill from the next priorities.
 */
export function quickQuestions(ctx) {
  const r = ctx.r;
  if (!r.total) return [];
  const out = [];
  const add = (q) => { if (q && !out.includes(q) && out.length < 3) out.push(q); };
  const complete = isComplete(r);
  const blocked = biggestBlocked(ctx);
  if (blocked && r.blockers.length) add("What's holding up " + blocked + '?');
  const readyNow = r.verdict.key === 'ready' || r.verdict.key === 'done';
  if (!complete && !readyNow) add('How do we reach Ready?');
  const pri = arr(r.priorities);
  if (!complete && pri[0]) add('What if I finish ' + pri[0].key + '?');
  for (const p of pri) add('What if I finish ' + p.key + '?');
  for (const p of pri) add('What blocks ' + p.key + '?');
  return out;
}

/** At most 2 follow-up buttons, picked from the same context list, never repeating the question just answered. */
export function followUpsFor(ctx, asked, preferred = []) {
  const norm = (q) => normalizeQuestion(q);
  const pool = [...preferred, ...quickQuestions(ctx)];
  const out = [];
  for (const q of pool) if (q && norm(q) !== norm(asked) && !out.includes(q) && out.length < 2) out.push(q);
  return out;
}

const done = (intent, lines, followUps = [], needsInput = false) => ({ intent, lines, text: lines.join('\n'), followUps, needsInput });

function aNext(ctx) {
  const r = ctx.r;
  const s = suggestNext(ctx);
  if (!s.key) return done('next', [s.text], r.total ? ['Summary'] : []);
  const a = byKey(ctx).get(s.key);
  const p = priorityOf(ctx, s.key);
  const lines = [/[.!?]$/.test(s.text) ? s.text : s.text + '.'];
  if (a) {
    const feeds = arr(a.deliverables).filter((d) => d.kind !== 'release').map((d) => d.key);
    lines.push('It is number ' + (p?.rank ?? a.rank) + ' in the do-first order, and its status is ' + stateText(a) + '.');
    if (feeds.length) lines.push('Finishing it moves ' + sentenceKeys(feeds) + ' forward.');
    const needs = needsOf(a);
    if (needs.length) lines.push('It still needs ' + needs.join(' and ') + '.');
  } else if (p) {
    lines.push('It is number ' + p.rank + ' in the do-first order. It is outside this release.');
  }
  return done('next', lines, ['What if I finish ' + s.key + '?', 'Why this score?']);
}

function aWhy(ctx, keys) {
  const r = ctx.r;
  if (keys.length) {
    const a = byKey(ctx).get(keys[0]);
    if (!a) return aTask(ctx, keys);
    if (a.statusCategory === 'done') return done('why', [a.key + ' is complete (100%).'], ["What's blocking us?"]);
    const lines = [a.key + ' is at ' + a.score + '% (' + a.verdict.label + ').'];
    if (arr(a.findings).length) lines.push('What lowers it:');
    for (const f of arr(a.findings).slice(0, 3)) lines.push('- ' + f.title);
    if (!arr(a.findings).length) lines.push('Nothing is lowering its score.');
    return done('why', lines, ['What blocks ' + a.key + '?', 'What if I finish ' + a.key + '?']);
  }
  const lines = [verdictLine(r, getRules(ctx.preset || r.preset)).text, r.done + ' of ' + r.total + ' tasks are done.'];
  const risks = arr(r.topRisks).slice(0, 3);
  if (risks.length) {
    lines.push('What lowers the score most:');
    for (const x of risks) lines.push('- ' + x.issueKey + ': ' + x.title + (arr(x.refs).length ? ' (' + x.refs.join(', ') + ')' : ''));
  } else lines.push('Nothing is lowering the score.');
  return done('why', lines, ["What's blocking us?", 'How far from Ready?']);
}

function waitingOn(ctx) {
  const waiting = new Map();
  for (const a of openOf(ctx.r)) for (const f of arr(a.findings)) if (f.id === 'unresolved-blockers') for (const k of arr(f.refs)) waiting.set(k, [...(waiting.get(k) || []), a.key]);
  const rank = (k) => priorityOf(ctx, k)?.rank ?? 9999;
  const order = [...waiting.keys()].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y));
  return { waiting, order, rank };
}

function aBlocking(ctx, keys, unknownKeys) {
  const { waiting, order, rank } = waitingOn(ctx);
  if (unknownKeys.length && !keys.length) return notFound(ctx, unknownKeys);
  if (keys.length) {
    const lines = [];
    for (const k of keys.slice(0, 3)) {
      const a = byKey(ctx).get(k);
      if (!a) { lines.push(labelOf(ctx, k) + ' is outside this release.' + (waiting.has(k) ? ' It holds up ' + (waiting.get(k) || []).sort((x, y) => rank(x) - rank(y)).slice(0, 6).map((w) => labelOf(ctx, w)).join('; ') + '.' : '')); continue; }
      if (a.statusCategory === 'done') { lines.push(labelOf(ctx, k) + ' is complete.'); continue; }
      const pre = arr(a.prerequisites);
      if (pre.length) lines.push(labelOf(ctx, k) + ' is waiting on:', ...pre.map((p) => '- ' + labelOf(ctx, p.key)));
      else lines.push('Nothing is holding up ' + labelOf(ctx, k) + '.');
      const needs = needsOf(a);
      if (needs.length) lines.push(k + ' also needs ' + needs.join(' and ') + '.');
      if (waiting.has(k)) lines.push(k + ' holds up ' + waiting.get(k).sort((x, y) => rank(x) - rank(y)).slice(0, 6).map((w) => labelOf(ctx, w)).join('; ') + '.');
    }
    return done('blocking', lines, ['What if I finish ' + keys[0] + '?', 'What should I do next?']);
  }
  if (!order.length) return done('blocking', ['Nothing is blocked right now.'], ['What should I do next?']);
  const lines = [plural(ctx.r.blockers.length, 'task is', 'tasks are') + ' held up by ' + plural(order.length, 'unfinished task', 'unfinished tasks') + '. Biggest first:'];
  for (const k of order.slice(0, 3)) lines.push('- ' + labelOf(ctx, k) + ' holds up ' + sentenceKeys(waiting.get(k).sort((x, y) => rank(x) - rank(y))) + '.');
  if (order.length > 3) lines.push('And ' + (order.length - 3) + ' more tasks hold up others.');
  return done('blocking', lines, ['Top 3 tasks', 'What should I do next?']);
}

function aTop3(ctx) {
  const top = arr(ctx.r.priorities).slice(0, 3);
  if (!top.length) return done('top3', ['Nothing is open. There are no open tasks.'], []);
  const lines = ['Top ' + top.length + ' tasks:'];
  for (const p of top) lines.push(p.rank + '. ' + labelOf(ctx, p.key) + (byKey(ctx).has(p.key) ? ' (' + stateText(byKey(ctx).get(p.key)) + ')' : ''));
  return done('top3', lines, [top3Questions(ctx)[0], 'How far from Ready?']);
}

function aHowFar(ctx) {
  const { r } = ctx;
  const bp = ctx.best || bestPath(ctx.report, { preset: ctx.preset });
  const ready = getRules(ctx.preset || r.preset).verdicts.ready;
  if (!r.total) return done('howfar', ['This release has no issues yet.']);
  if (isComplete(r)) return done('howfar', ['You are there: ' + r.score + '%. Ready starts at ' + ready + '%.'], ['Summary']);
  const lines = [];
  if (r.score >= ready) lines.push('The score is ' + r.score + '%, which is Ready (from ' + ready + '%). It is not complete yet: ' + (r.blockers.length ? 'tasks are still blocked.' : 'tasks are still open.'));
  else lines.push('You are at ' + r.score + '%. Ready starts at ' + ready + '%.');
  // The same best path as step 7 What-If.
  if (bp.steps.length) {
    lines.push('Best path to ' + bp.max + '%:');
    if (bp.steps.length > 8 && bp.summary) lines.push(bp.summary);
    bp.steps.slice(0, 8).forEach((s, i) => lines.push((i + 1) + '. ' + s.label + ', score after this: ' + s.scoreAfter + '%'));
    if (bp.steps.length > 8) lines.push('And ' + (bp.steps.length - 8) + ' more moves, ending at ' + bp.max + '%.');
    const rs = readySteps(bp, ready);
    if (rs.length && rs[rs.length - 1].scoreAfter >= ready && !rs[rs.length - 1].blockedAfter) lines.push('Ready after move ' + rs.length + ': ' + rs[rs.length - 1].scoreAfter + '% with nothing blocked.');
  }
  if (!(bp.reached100 && bp.steps.length)) lines.push(bestPathText(bp));
  for (const t of stoppedByText(bp)) lines.push(t);
  return done('howfar', lines, ['What should I do next?', "What's blocking us?"]);
}

function aSummary(ctx) {
  const r = ctx.r;
  if (!r.total) return done('summary', ['This release has no issues yet.']);
  const top = arr(r.priorities).slice(0, 3).map((p) => p.key);
  const split = detailSplit(arr(r.issues)).filter((s) => s.count).map((s) => s.label + ': ' + plural(s.count, 'task', 'tasks') + ' · ' + s.pct + '%').join('; ');
  const lines = [(r.projectKey || '') + ' ' + (r.version || ''), verdictLine(r, getRules(ctx.preset || r.preset)).text,
    r.done + ' of ' + r.total + ' tasks done. ' + split, 'Top tasks: ' + (top.join(', ') || 'None') + '.', suggestNext(ctx).text];
  return done('summary', lines, []);
}

function aShip(ctx) {
  const r = ctx.r;
  if (!r.total) return done('ship', ['This release has no tasks yet.']);
  const line = verdictLine(r, getRules(ctx.preset || r.preset));
  const lines = [line.text];
  if (line.key !== 'ready') {
    const s = suggestNext(ctx);
    if (s.key) lines.push(s.text);
  }
  return done('ship', lines, ["What's blocking us?", 'How do we reach Ready?']);
}

function aOwner(ctx, keys, unknownKeys) {
  if (unknownKeys.length && !keys.length) return notFound(ctx, unknownKeys);
  if (keys.length) {
    const lines = keys.slice(0, 3).map((k) => {
      const a = byKey(ctx).get(k);
      if (!a) return k + ' is outside this release, so its owner is not shown here.';
      return a.assignee ? k + ' (' + a.summary + ') is owned by ' + a.assignee + '.' : k + ' (' + a.summary + ') has no owner yet.';
    });
    return done('owner', lines, ['What blocks ' + keys[0] + '?', 'What if I finish ' + keys[0] + '?']);
  }
  const counts = new Map();
  for (const a of openOf(ctx.r)) counts.set(a.assignee || 'No owner yet', (counts.get(a.assignee || 'No owner yet') || 0) + 1);
  const list = [...counts].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  if (!list.length) return done('owner', ['Every task is done.']);
  return done('owner', ['Open tasks by owner:', ...list.map(([who, n]) => '- ' + who + ': ' + plural(n, 'task', 'tasks'))], ['What should I do next?']);
}

function aTask(ctx, keys) {
  const k = keys[0];
  const a = byKey(ctx).get(k);
  if (!a) {
    const p = priorityOf(ctx, k);
    return done('task', [k + (p ? ' - ' + p.summary : '') + ' is outside this release.', p ? 'Do-first order: ' + p.rank + '.' : 'It is only mentioned as a blocker.'], ['What if I finish ' + k + '?']);
  }
  if (a.statusCategory === 'done') return done('task', [a.key + ' - ' + a.summary, 'It is complete.'], []);
  const pre = arr(a.prerequisites).map((p) => p.key);
  const holds = arr(a.deliverables).filter((d) => d.kind !== 'release').map((d) => d.key);
  const problems = arr(a.findings).length;
  const lines = [a.key + ' - ' + a.summary,
    'Status: ' + stateText(a) + '. Do-first order: ' + (a.rank ?? '-') + '.' + (a.subtaskOf ? ' Sub-task of ' + a.subtaskOf + '.' : ''),
    'Checks: ' + (problems ? plural(problems, 'problem', 'problems') + ' found (task health ' + a.score + '%).' : 'no problems found yet; it still has to be finished.'),
    a.partial ? 'Owner: not known (only the parent issue\'s copy of this sub-task was read).' : 'Owner: ' + (a.assignee || 'nobody yet') + '.',
    'Waiting on: ' + (pre.length ? pre.join(', ') : a.statusCategory === 'indeterminate' ? 'nothing (already in progress)' : 'nothing, it can start now') + '.',
    'Holds up: ' + (holds.length ? sentenceKeys(holds) : 'nothing else') + '.'];
  const needs = needsOf(a);
  if (needs.length) lines.push('Needs ' + needs.join(' and ') + '.');
  return done('task', lines, ['What blocks ' + a.key + '?', 'What if I finish ' + a.key + '?']);
}

const notFound = (ctx, unknownKeys, asWhatIf = false) => done('notfound', ["I can't find " + unknownKeys.join(', ') + ' in this release.', (asWhatIf ? 'Pick a task below, or type' : 'Try Top 3 tasks, or type') + ' a key like ' + (arr(ctx.r.priorities)[0]?.key || 'ABC-1') + '.'],
  asWhatIf ? top3Questions(ctx) : ['Top 3 tasks', 'What should I do next?'], true);

function aWhatIf(ctx, keys, unknownKeys, move) {
  if (!keys.length) {
    if (unknownKeys.length) return notFound(ctx, unknownKeys, true);
    return done('whatif', ['Which task? Pick one, or type its key, like ' + (arr(ctx.r.priorities)[0]?.key || 'ABC-1') + '.'], top3Questions(ctx), true);
  }
  if (move) {
    // Every task in a release is required, so nothing is moved out; say why for each key.
    const issues = byKey(ctx);
    const lines = keys.map((k) => { const a = issues.get(k); return !a ? k + ' is outside this release, so there is nothing to move.' : a.statusCategory === 'done' ? k + ' is already complete.' : k + ' stays in this release: every task is required.'; });
    return done('whatif', lines, ['What if I finish ' + keys[0] + '?']);
  }
  // The same what-if (and the same verdict sentence) as the page and the Rovo/MCP what-if tool.
  const w = whatIfFinish(ctx.report, keys, { preset: ctx.preset });
  return done('whatif', w.lines, w.scenario ? ['How far from Ready?', 'What should I do next?'] : ['What should I do next?']);
}

function aUnknown(ctx, unknownKeys) {
  const k = arr(ctx.r.priorities)[0]?.key || arr(ctx.r.issues)[0]?.key || 'ABC-1';
  return done('unknown', ["I can't answer that one yet. I only know this release.",
    'You can ask: ' + ['Is this ready to ship?', ...quickQuestions(ctx), 'What should I do next?', 'Who owns ' + k + '?', 'Summary'].filter((q, i, a) => a.indexOf(q) === i).join(' · '),
    'Or type a task key, like ' + k + '.'], [], true);
}

/** The answer for a typed or tapped question: { intent, lines, text, followUps, needsInput }. Follow-ups are at most 2 and picked for this release. */
export function answerQuestion(ctx, text) {
  const a = rawAnswer(ctx, text);
  const asked = String(text || '');
  if (!a.followUps.length) return a;
  const keep = a.needsInput ? a.followUps.filter((q) => normalizeQuestion(q) !== normalizeQuestion(asked)) : [];
  return { ...a, followUps: followUpsFor(ctx, asked, keep) };
}

function rawAnswer(ctx, text) {
  const m = matchIntent(text, ctx);
  switch (m.intent) {
    case 'next': return aNext(ctx);
    case 'ship': return aShip(ctx);
    case 'owner': return aOwner(ctx, m.keys, m.unknownKeys);
    case 'why': return aWhy(ctx, m.keys);
    case 'blocking': return aBlocking(ctx, m.keys, m.unknownKeys);
    case 'top3': return aTop3(ctx);
    case 'whatif': return aWhatIf(ctx, m.keys, m.unknownKeys, m.move);
    case 'howfar': return aHowFar(ctx);
    case 'summary': return aSummary(ctx);
    case 'task':
      if (m.keys.length) return aTask(ctx, m.keys);
      return notFound(ctx, m.unknownKeys);
    case 'empty': return done('empty', ['Type a question, or tap one of the buttons.'], quickQuestions(ctx).slice(0, 3), true);
    default: return aUnknown(ctx, m.unknownKeys);
  }
}

// ---------- The face state machine ----------
// reading -> (loaded) -> available | complete -> (ask) -> thinking -> (answer) -> responding -> (settle) -> waiting | available | complete
export const CHAT_START = Object.freeze({ face: 'reading', resting: 'available', suggestion: '', question: '', answer: null });

/**
 * @param {any} state
 * @param {{ type: string, [k: string]: any }} event
 * @returns {any}
 */
export function chatReducer(state, event) {
  switch (event.type) {
    case 'loading': return { ...CHAT_START };
    case 'loaded': {
      const resting = restingFace(event.ctx.r);
      return { face: resting, resting, suggestion: suggestNext(event.ctx).text, question: '', answer: null };
    }
    case 'ask': return state.face === 'reading' ? state : { ...state, face: 'thinking', question: String(event.text || '').trim(), answer: null };
    case 'answer': return state.face !== 'thinking' ? state : { ...state, face: 'responding', answer: event.answer };
    case 'settle': {
      if (state.face !== 'responding') return state;
      const a = state.answer;
      return { ...state, face: a && (a.needsInput || a.followUps.length) ? 'waiting' : state.resting };
    }
    case 'clear': return state.face === 'reading' ? state : { ...state, face: state.resting, question: '', answer: null };
    default: return state;
  }
}
