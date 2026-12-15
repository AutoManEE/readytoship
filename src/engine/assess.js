import { adfToText } from './adf.js';
import { DEFAULT_RULES, penaltyFor, verdictFor } from './rules.js';
import { buildGraph, linksFor, rankTasks } from './graph.js';
import { stateOf, stateSplit, STATE_KEYS } from './status.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const SEVERITY_ORDER = { blocker: 0, high: 1, medium: 2, low: 3 };

const isDone = (status) => status?.statusCategory?.key === 'done';
const isInProgress = (status) => status?.statusCategory?.key === 'indeterminate';
const daysBetween = (a, b) => Math.floor((b - a) / DAY_MS);
const arr = (x) => (Array.isArray(x) ? x : []);
const parseDate = (value) => {
  if (!value || typeof value !== 'string') return null;
  const t = Date.parse(value.length === 10 ? value + 'T23:59:59Z' : value);
  return Number.isNaN(t) ? null : t;
};

const AC_PATTERNS = [
  /acceptance criteria/i,
  /definition of done/i,
  /\bAC\s*[:\-]/,
  /\bgiven\b[\s\S]{0,200}\bwhen\b[\s\S]{0,200}\bthen\b/i,
  /^\s*(\[[ xX]\]|-\s\[[ xX]\])/m,
];

const DECISION_PATTERN = /^\s*(?:decision|decided|resolution|agreed)\s*[:\-]\s*(.+)$|\b(?:we|team)\s+(?:decided|agreed)\s+(?:to|that)\s+(.+)$/i;

export function hasAcceptanceCriteria(text) {
  return AC_PATTERNS.some((re) => re.test(text || ''));
}

export function extractDecisions(issue) {
  const out = [];
  const scan = (text, author, created, source) => {
    for (const rawLine of (text || '').split('\n')) {
      const m = rawLine.match(DECISION_PATTERN);
      if (m) {
        const decision = (m[1] || m[2] || '').trim().replace(/\s+/g, ' ');
        if (decision.length >= 4) out.push({ issueKey: issue.key, decision, author, date: created || null, source });
      }
    }
  };
  const f = issue.fields || {};
  scan(adfToText(f.description), f.reporter?.displayName || null, f.created, 'description');
  for (const c of arr(f.comment?.comments)) scan(adfToText(c.body), c.author?.displayName || null, c.created, 'comment');
  return out;
}

function countReopens(issue) {
  let n = 0;
  for (const h of arr(issue.changelog?.histories)) {
    for (const item of arr(h.items)) {
      if (item.field !== 'status') continue;
      const from = (item.fromString || '').toLowerCase();
      const to = (item.toString || '').toLowerCase();
      const fromDone = ['done', 'closed', 'resolved'].includes(from);
      const toDone = ['done', 'closed', 'resolved'].includes(to);
      if (fromDone && !toDone) n += 1;
    }
  }
  return n;
}

export const sortFindings = (findings) =>
  findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.penalty - a.penalty || a.id.localeCompare(b.id));

// A task labeled "must-ship" (or "required") cannot be moved to the next release.
export const REQUIRED_LABELS = new Set(['must-ship', 'required']);

/**
 * Scores one issue. subtaskOf: the parent key when this is a sub-task of an issue in the release (sub-tasks usually have no
 * fix version and no acceptance criteria of their own, so neither is held against them). partial: only the parent's copy of a
 * sub-task was available (key, summary, status), so checks that need other fields are skipped instead of guessed.
 */
export function assessIssue(issue, { now = Date.now(), rules = DEFAULT_RULES, subtaskOf = null, partial = false } = {}) {
  const f = issue?.fields || {};
  const findings = [];
  // count + refs let the What-If simulator and presets re-price a finding without calling Jira again.
  const add = (id, severity, title, detail, action, count = 1, refs = []) =>
    findings.push({ id, severity, penalty: penaltyFor(id, count, rules), count, refs, title, detail, action });

  const base = {
    key: issue?.key || 'UNKNOWN',
    summary: f.summary || '',
    status: f.status?.name || 'Unknown',
    statusCategory: f.status?.statusCategory?.key || 'new',
    issueType: f.issuetype?.name || 'Issue',
    priority: f.priority?.name || 'Medium',
    assignee: f.assignee?.displayName || null,
    due: typeof f.duedate === 'string' ? f.duedate : null,
    required: arr(f.labels).some((l) => REQUIRED_LABELS.has(String(l).toLowerCase())),
    ...(subtaskOf ? { subtaskOf } : {}),
    ...(partial ? { partial: true } : {}),
    // Upload previews only: the deliverable/group a task belongs to, read from the uploaded file.
    ...(typeof f.uploadDeliverable === 'string' && f.uploadDeliverable.trim() ? { uploadDeliverable: f.uploadDeliverable.trim() } : {}),
    decisions: extractDecisions(issue || {}),
  };

  if (isDone(f.status)) {
    return { ...base, score: 100, verdict: { key: 'done', label: 'Done' }, state: 'complete', findings: [], nextActions: [] };
  }

  // 1. Unresolved blockers ("is blocked by" links whose target is not done).
  const blockers = arr(f.issuelinks).filter((l) => {
    const inward = (l.type?.inward || '').toLowerCase();
    return l.inwardIssue && inward.includes('blocked by') && !isDone(l.inwardIssue.fields?.status);
  });
  if (blockers.length) {
    const keys = blockers.map((b) => b.inwardIssue.key);
    add('unresolved-blockers', 'blocker',
      blockers.length + ' unresolved blocker' + (blockers.length > 1 ? 's' : ''),
      blockers.map((b) => b.inwardIssue.key + ' (' + (b.inwardIssue.fields?.status?.name || 'open') + ')').join(', '),
      'Resolve or descope ' + keys.join(', ') + ' before shipping.', blockers.length, keys);
  }

  // 2. Acceptance criteria (a sub-task is covered by its parent's).
  if (!subtaskOf && !hasAcceptanceCriteria(adfToText(f.description))) {
    add('no-acceptance-criteria', 'medium', 'No acceptance criteria',
      'The description has no acceptance criteria, checklist, or Given/When/Then scenario.',
      'Add 2-3 testable acceptance criteria so reviewers know what "done" means.');
  }

  // 3. Open subtasks.
  const openSubs = arr(f.subtasks).filter((s) => !isDone(s.fields?.status));
  if (openSubs.length) {
    add('open-subtasks', 'medium', openSubs.length + ' open subtask' + (openSubs.length > 1 ? 's' : ''),
      openSubs.map((s) => s.key).join(', '), 'Finish or split out the open subtasks.', openSubs.length, openSubs.map((s) => s.key));
  }

  // 4. Ownership.
  if (!f.assignee && !partial) {
    add('no-assignee', 'high', 'Nobody owns this', 'The issue is unassigned.', 'Assign an owner who will drive it to done.');
  }

  // 5. Staleness.
  const updated = parseDate(f.updated);
  if (updated && daysBetween(updated, now) >= rules.staleDays) {
    add('stale', 'medium', 'No activity for ' + daysBetween(updated, now) + ' days',
      'Last updated ' + new Date(updated).toISOString().slice(0, 10) + '.',
      'Post a status update or move it out of this release.');
  }

  // 6. Reopen churn.
  const reopens = countReopens(issue || {});
  if (reopens) {
    add('reopened', 'high', 'Reopened ' + reopens + ' time' + (reopens > 1 ? 's' : ''),
      'The issue moved from Done back to an open status.',
      'Add a regression test for the failure that caused the reopen.', reopens);
  }

  // 7. Due date risk.
  const due = parseDate(f.duedate);
  if (due) {
    if (due < now) {
      const late = Math.max(1, daysBetween(due, now));
      add('overdue', 'high', 'Overdue by ' + late + (late === 1 ? ' day' : ' days'),
        'Due ' + f.duedate + '.', 'Re-plan the date with stakeholders or cut scope.');
    } else if (daysBetween(now, due) <= rules.dueSoonDays && !isInProgress(f.status)) {
      add('due-soon-not-started', 'high', 'Due soon but not started',
        'Due ' + f.duedate + ' and still in "' + (f.status?.name || 'To Do') + '".', 'Start it today or move the due date.');
    }
  }

  // 8. Unanswered questions in the latest comment.
  const comments = arr(f.comment?.comments);
  const last = comments[comments.length - 1];
  if (last) {
    const text = adfToText(last.body).trim();
    const lastAt = parseDate(last.created);
    const fromAssignee = f.assignee && last.author?.accountId === f.assignee.accountId;
    if (text.endsWith('?') && !fromAssignee && lastAt && daysBetween(lastAt, now) >= rules.unansweredQuestionDays) {
      add('unanswered-question', 'low', 'Unanswered question',
        (last.author?.displayName || 'Someone') + ' asked: "' + text.slice(0, 140) + '"',
        'Reply to the open question so the work is not stuck on context.');
    }
  }

  // 9. Release targeting (a sub-task belongs to its parent's release).
  if (!subtaskOf && !arr(f.fixVersions).length) {
    add('no-fix-version', 'low', 'Not in any release', 'No fix version is set.', 'Set the fix version so it shows up in release planning.');
  }

  return finishIssue({ ...base, findings }, rules);
}

// Scores an (already assessed) open issue from its findings. Used by assessIssue, presets and the simulator.
export function finishIssue(a, rules = DEFAULT_RULES) {
  if (a.statusCategory === 'done') return { ...a, score: 100, verdict: { key: 'done', label: 'Done' }, state: 'complete', findings: [], nextActions: [] };
  const findings = sortFindings(a.findings.map((x) => ({ ...x, penalty: penaltyFor(x.id, x.count, rules) })));
  const score = Math.max(0, 100 - findings.reduce((s, x) => s + x.penalty, 0));
  return { ...a, findings, score, verdict: verdictFor(score, rules), state: stateOf({ ...a, findings }), nextActions: findings.slice(0, 3).map((x) => x.action) };
}

// Rolls assessed issues up into one release report. Pure and deterministic.
export function aggregateRelease(assessed, { rules = DEFAULT_RULES, projectKey = null, version = null, decisions = null, priorities = null } = {}) {
  const total = assessed.length;
  const done = assessed.filter((a) => a.statusCategory === 'done');
  const open = assessed.filter((a) => a.statusCategory !== 'done');
  const inProgress = open.filter((a) => a.statusCategory === 'indeterminate').length;
  const completionPct = total ? Math.round((done.length / total) * 100) : 0;

  let weighted = 100;
  if (open.length) {
    let wSum = 0; let sSum = 0;
    for (const a of open) { const w = rules.priorityWeight[a.priority] ?? 1; wSum += w; sSum += w * a.score; }
    weighted = wSum ? sSum / wSum : 100;
  }
  const score = total ? Math.round(open.length ? 0.4 * completionPct + 0.6 * weighted : 100) : 0;
  const blockers = open.flatMap((a) => a.findings.filter((x) => x.severity === 'blocker').map((x) => ({ issueKey: a.key, summary: a.summary, ...x })));
  const topRisks = open
    .flatMap((a) => a.findings.map((x) => ({ issueKey: a.key, summary: a.summary, priority: a.priority, ...x })))
    .sort((x, y) => SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity] || y.penalty - x.penalty || x.issueKey.localeCompare(y.issueKey))
    .slice(0, 5);
  const releaseNotes = {};
  for (const a of done) (releaseNotes[a.issueType] ||= []).push(a.key + ': ' + a.summary);

  return {
    projectKey, version, preset: rules.id || 'standard', presetLabel: rules.label || 'Standard', total,
    done: done.length, inProgress, notStarted: open.length - inProgress, completionPct,
    score, verdict: total ? verdictFor(score, rules) : { key: 'empty', label: 'No issues in this release' },
    blockers, topRisks,
    decisions: decisions || assessed.flatMap((a) => a.decisions || []),
    releaseNotes,
    statusSplit: stateSplit(assessed),
    stillNeeds: stillNeedsOf(open),
    couldChange: couldChangeOf(open),
    priorities: (() => { const doneKeys = new Set(done.map((a) => a.key)); return (priorities || []).filter((p) => !doneKeys.has(p.key)); })(),
    issues: assessed.map(({ decisions: _d, ...rest }) => rest),
  };
}

const byRank = (a, b) => (a.rank ?? 999) - (b.rank ?? 999) || a.key.localeCompare(b.key);
const shortDate = (d) => { const t = Date.parse(d + 'T12:00:00Z'); return Number.isNaN(t) ? d : new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); };

// Must-haves that tasks are waiting on. Short lines.
export function stillNeedsOf(open) {
  const out = [];
  const blockers = new Map();
  for (const a of [...open].sort(byRank)) {
    for (const f of a.findings) if (f.id === 'unresolved-blockers') for (const k of f.refs || []) blockers.set(k, [...(blockers.get(k) || []), a.key]);
  }
  for (const [k, waiting] of blockers) out.push({ key: k, kind: 'prerequisite', text: k + ' → ' + waiting.join(', ') });
  const NEED = { 'no-assignee': 'owner', 'no-acceptance-criteria': 'acceptance criteria', 'unanswered-question': 'answer' };
  for (const a of [...open].sort(byRank)) for (const f of a.findings) if (NEED[f.id]) out.push({ key: a.key, kind: f.id, text: a.key + ' · ' + NEED[f.id] });
  return out;
}

// Things that can change the plan. Short lines.
export function couldChangeOf(open) {
  const out = [];
  const sorted = [...open].sort(byRank);
  for (const a of [...open].filter((x) => x.due).sort((x, y) => x.due.localeCompare(y.due))) {
    const late = a.findings.some((f) => f.id === 'overdue');
    out.push({ key: a.key, kind: 'due', text: a.key + ' · due ' + shortDate(a.due) + (late ? ' (late)' : '') });
  }
  const owners = new Map();
  for (const a of open) if (!a.partial) owners.set(a.assignee || 'Unassigned', (owners.get(a.assignee || 'Unassigned') || 0) + 1);
  for (const [who, n] of [...owners].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))) out.push({ key: who, kind: 'owner', text: who + ' · ' + n + ' open' });
  for (const a of sorted) if (a.findings.some((f) => f.id === 'unanswered-question')) out.push({ key: a.key, kind: 'question', text: a.key + ' · open question' });
  for (const a of sorted) if (!a.required && a.priority !== 'Highest' && (a.verdict?.key === 'hold' || a.findings.some((f) => f.id === 'overdue'))) out.push({ key: a.key, kind: 'scope', text: a.key + ' · could move to the next release' });
  for (const a of sorted) { const r = a.findings.find((f) => f.id === 'reopened'); if (r) out.push({ key: a.key, kind: 'reopen', text: a.key + ' · reopened ' + r.count + '×' }); }
  return out;
}

export { STATE_KEYS };

/**
 * Sub-tasks of issues in the release are part of the release, even without a fix version (Jira sub-tasks usually have none).
 * Returns the list with any sub-task the search did not return added from its parent's copy, and child key -> parent key.
 */
export function withSubtasks(list) {
  const keys = new Set(list.map((i) => i.key));
  const parentOf = new Map();
  const extra = [];
  for (const i of list) {
    for (const s of arr(i.fields?.subtasks)) {
      if (!s || !s.key) continue;
      if (!parentOf.has(s.key)) parentOf.set(s.key, i.key);
      if (keys.has(s.key)) continue;
      keys.add(s.key);
      const sf = s.fields || {};
      extra.push({ key: s.key, partial: true, fields: { ...sf, summary: sf.summary || '', status: sf.status || { name: 'To Do', statusCategory: { key: 'new' } },
        issuetype: sf.issuetype || { name: 'Sub-task', subtask: true }, priority: sf.priority || i.fields?.priority, parent: { key: i.key, fields: { summary: i.fields?.summary || '' } },
        fixVersions: [], issuelinks: [], subtasks: [], comment: { comments: [] }, labels: [] } });
    }
  }
  for (const i of list) { const p = i.fields?.parent?.key; if (p && keys.has(p) && !parentOf.has(i.key) && (i.fields?.issuetype?.subtask || !arr(i.fields?.fixVersions).length)) parentOf.set(i.key, p); }
  return { list: extra.length ? [...list, ...extra] : list, parentOf };
}

export function assessRelease(issues, { now = Date.now(), rules = DEFAULT_RULES, projectKey = null, version = null } = {}) {
  const { list, parentOf } = withSubtasks(arr(issues).filter((i) => i && i.key));
  const base = list.map((i) => assessIssue(i, { now, rules, subtaskOf: parentOf.get(i.key) || null, partial: Boolean(i.partial) }));
  const g = buildGraph(list);
  const health = Object.fromEntries(base.map((a) => [a.key, a.score]));
  const ranked = rankTasks(g, { health });
  // The do-first order only lists work this release can act on: its own open tasks, and outside items an open task waits on.
  // Numbers start at 1 and have no gaps, so the page, the chat and the agent all count the same way.
  const baseByKey = new Map(base.map((a) => [a.key, a]));
  const waitedOn = new Set(base.filter((a) => a.statusCategory !== 'done').flatMap((a) => a.findings.filter((x) => x.id === 'unresolved-blockers').flatMap((x) => x.refs || [])));
  const keep = (r) => (baseByKey.has(r.key) ? baseByKey.get(r.key).statusCategory !== 'done' : waitedOn.has(r.key));
  const priorities = ranked.filter(keep).map((r, i) => ({ ...r, rank: i + 1, state: baseByKey.get(r.key)?.state || (r.cat === 'indeterminate' ? 'wip' : 'not-started'), ...(parentOf.has(r.key) ? { subtaskOf: parentOf.get(r.key) } : {}) }));
  const rankOf = new Map(priorities.map((r) => [r.key, r.rank]));
  const assessed = base.map((a) => ({ ...a, ...linksFor(g, a.key, version), rank: a.statusCategory === 'done' ? null : rankOf.get(a.key) ?? null }));
  return aggregateRelease(assessed, { rules, projectKey, version, priorities });
}
