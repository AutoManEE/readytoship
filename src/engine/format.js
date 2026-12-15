// Short text for agents and people. No method talk: facts, states and ranks only.
import { APP_NAME } from '../config.js';
import { detailSplit, stateText } from './status.js';
import { getRules } from './rules.js';

const keys = (list) => (list && list.length ? list.map((x) => x.key).join(', ') : 'None');

export function issueReportText(a) {
  const lines = [a.key + ' - ' + a.summary,
    'Status: ' + stateText(a) + (a.rank ? ' | Do-first order: ' + a.rank : '') + (a.subtaskOf ? ' | Sub-task of ' + a.subtaskOf : '') + (a.statusCategory === 'done' ? ' | Done' : ' | Task health: ' + a.score + '/100 (' + (a.findings.length ? a.findings.length + ' problem' + (a.findings.length === 1 ? '' : 's') + ' found' : 'no problems found, still to finish') + ')')];
  if (a.prerequisites) lines.push('Waits on: ' + keys(a.prerequisites));
  if (a.deliverables) lines.push('Holds up: ' + keys(a.deliverables.filter((d) => d.kind !== 'release')));
  if (a.findings.length) {
    lines.push('Findings:');
    for (const f of a.findings) lines.push('- ' + f.title + ': ' + f.detail + ' (-' + f.penalty + ')');
    lines.push('Next:');
    a.nextActions.forEach((x, i) => lines.push(i + 1 + '. ' + x));
  }
  return lines.join('\n');
}

/** The same five-part split as the page's bar: label, percent and task count. */
export const splitText = (r) => detailSplit(r.issues || []).filter((s) => s.count).map((s) => s.label + ': ' + s.count + (s.count === 1 ? ' task' : ' tasks') + ' · ' + s.pct + '%').join(' | ');
const where = (p) => (p.inRelease !== false && p.subtaskOf ? ' (sub-task of ' + p.subtaskOf + ')' : '');
const stateOfKey = (r, key, fallback) => { const a = (r.issues || []).find((x) => x.key === key); return a ? stateText(a) : fallback ? stateText({ state: fallback }) : 'Not started'; };

export function releaseReportMarkdown(r) {
  const out = [];
  out.push('# ' + (r.projectKey || '') + ' ' + (r.version || ''));
  out.push('');
  out.push('**' + verdictLine(r, getRules(r.preset)).text + '**  ');
  if (!r.total) {
    out.push('');
    out.push('No issues found for this version. Check the name and your access.');
    return out.join('\n');
  }
  out.push(splitText(r));
  out.push('');
  out.push('## Do these first');
  if (!(r.priorities || []).length) out.push('None.');
  for (const p of (r.priorities || []).slice(0, 5)) out.push(p.rank + '. **' + p.key + '** ' + p.summary + ' - ' + (p.inRelease === false ? 'Outside this release' : stateOfKey(r, p.key, p.state)) + where(p));
  out.push('');
  out.push('## What tasks still need');
  if (!(r.stillNeeds || []).length) out.push('None.');
  for (const x of r.stillNeeds || []) out.push('- ' + x.text);
  out.push('');
  out.push('## What could change');
  if (!(r.couldChange || []).length) out.push('None.');
  for (const x of r.couldChange || []) out.push('- ' + x.text);
  out.push('');
  out.push('## Tasks');
  out.push('| Order | Task | Status | Waits on | Holds up |');
  out.push('| --- | --- | --- | --- | --- |');
  for (const a of [...r.issues].sort((x, y) => (x.rank ?? 999) - (y.rank ?? 999) || x.key.localeCompare(y.key))) {
    out.push('| ' + (a.rank ?? '-') + ' | ' + a.key + ' ' + a.summary + (a.subtaskOf ? ' (sub-task of ' + a.subtaskOf + ')' : '') + ' | ' + stateText(a) + ' | ' + keys(a.prerequisites) + ' | ' + keys((a.deliverables || []).filter((d) => d.kind !== 'release')) + ' |');
  }
  out.push('');
  out.push('## Decisions');
  if (!r.decisions.length) out.push('None.');
  for (const d of r.decisions) out.push('- ' + d.issueKey + ': ' + d.decision + (d.author ? ' (' + d.author + (d.date ? ', ' + d.date.slice(0, 10) : '') + ')' : ''));
  out.push('');
  out.push('## Release notes');
  const types = Object.keys(r.releaseNotes);
  if (!types.length) out.push('Nothing done yet.');
  for (const t of types) { out.push('### ' + t); for (const n of r.releaseNotes[t]) out.push('- ' + n); }
  return out.join('\n');
}

/**
 * The one verdict line the page and the chat show, e.g. "Not yet: 55%. Unblock 10 tasks to ship with caveats."
 * key: 'ready' | 'caveats' | 'not-yet' | 'empty'. Facts only (score, the Ready and caveats marks for this strictness, blocked tasks).
 */
export function verdictLine(r, rules = getRules(r && r.preset)) {
  if (!r || !r.total) return { key: 'empty', text: 'No tasks yet.' };
  const n = (r.blockers || []).length;
  const s = r.score + '%';
  const tasks = n + ' ' + (n === 1 ? 'task' : 'tasks');
  const ready = rules.verdicts.ready; const cav = rules.verdicts.caveats;
  const v = r.verdict.key;
  if (v === 'done') return { key: 'ready', text: 'Ready to ship: ' + s + '. Every task is done.' };
  if (!n) {
    if (v === 'ready') return { key: 'ready', text: 'Ready to ship: ' + s + '.' };
    if (v === 'caveats') return { key: 'caveats', text: 'Ship with caveats: ' + s + '. Ready starts at ' + ready + '%.' };
    return { key: 'not-yet', text: 'Not yet: ' + s + '. Reach ' + cav + '% to ship with caveats.' };
  }
  if (v === 'ready') return { key: 'not-yet', text: 'Not yet: ' + s + '. Unblock ' + tasks + ' to ship.' };
  if (v === 'caveats') return { key: 'not-yet', text: 'Not yet: ' + s + '. Unblock ' + tasks + ' to ship with caveats.' };
  return { key: 'not-yet', text: 'Not yet: ' + s + '. Reach ' + cav + '% and unblock ' + tasks + ' to ship with caveats.' };
}

// An open blocker turns a "go" into "not yet".
export const recommendationFor = (verdictKey, blockerCount = 0) => {
  if (blockerCount > 0 && (verdictKey === 'ready' || verdictKey === 'caveats')) return 'NOT YET';
  return { ready: 'GO', caveats: 'GO WITH CONDITIONS', hold: 'NO-GO', empty: 'NO DATA' }[verdictKey] || 'REVIEW';
};

export function planText(plan) {
  const lines = ['Path to ' + plan.target + ': ' + plan.start + ' -> ' + plan.finalScore + (plan.reached ? ' (reached)' : ' (not reached)')];
  if (!plan.steps.length) lines.push(plan.start >= plan.target ? 'Already there.' : 'Finish open work first.');
  plan.steps.forEach((s, i) => lines.push(i + 1 + '. ' + s.label + ' -> ' + s.scoreAfter + ' (' + s.effortLabel + ')'));
  if (!plan.reached && plan.finishToReady) lines.push(plan.finishToReady.label + ' (' + plan.finishToReady.scoreAfter + ').');
  return lines.join('\n');
}

export function simulationText(sim) {
  const rules = getRules(sim.preset);
  const lines = ['What-if: ' + sim.before.score + '% -> ' + sim.after.score + '% (' + (sim.delta >= 0 ? '+' : '') + sim.delta + '). ' + verdictLine(sim.after, rules).text];
  lines.push('Status: ' + splitText(sim.after));
  if (sim.changes.length) for (const c of sim.changes) lines.push('- ' + c);
  else lines.push('No changes. Pass keys to descope, resolve or finish.');
  if (sim.ignored.length) lines.push('Ignored (not in this release): ' + sim.ignored.join(', '));
  if (sim.after.blockers.length) lines.push('Still blocking: ' + [...new Set(sim.after.blockers.flatMap((b) => b.refs || []))].join(', '));
  lines.push('Nothing changed in Jira.');
  return lines.join('\n');
}

// One-page brief, ready to paste into Slack, Confluence or email.
export function goNoGoBriefMarkdown(r, plan) {
  const out = [];
  out.push('# Go/No-Go: ' + (r.projectKey || '') + ' ' + (r.version || ''));
  out.push('');
  out.push('**' + verdictLine(r, getRules(r.preset)).text + '**');
  out.push('');
  out.push('- **Status:** ' + splitText(r));
  out.push('- **Do these first:** ' + ((r.priorities || []).slice(0, 3).map((p) => p.rank + '. ' + p.key).join(', ') || 'None'));
  const blockerKeys = [...new Set(r.blockers.flatMap((b) => b.refs || []))];
  out.push('- **Holding others up:** ' + (blockerKeys.length ? blockerKeys.join(', ') : 'None'));
  out.push('');
  if (plan) {
    out.push('## Path to ' + plan.target);
    if (!plan.steps.length) out.push(plan.start >= plan.target ? 'Already there.' : 'Finish open work first.');
    plan.steps.forEach((s, i) => out.push(i + 1 + '. ' + s.label + ' -> **' + s.scoreAfter + '**'));
    if (!plan.reached && plan.finishToReady) out.push('', plan.finishToReady.label + ' (' + plan.finishToReady.scoreAfter + ').');
    out.push('');
  }
  out.push('## Decided');
  if (!r.decisions.length) out.push('None.');
  for (const d of r.decisions) out.push('- ' + d.issueKey + ': ' + d.decision + (d.author ? ' (' + d.author + ')' : ''));
  out.push('');
  out.push('## Shipping');
  const types = Object.keys(r.releaseNotes);
  if (!types.length) out.push('Nothing done yet.');
  for (const t of types) for (const n of r.releaseNotes[t]) out.push('- ' + t + ' - ' + n);
  out.push('');
  out.push('_' + APP_NAME + ' - read-only, nothing in Jira changed._');
  return out.join('\n');
}
