// Prints score, status split, top priorities and path to green for each seed scenario (offline).
import { writeFileSync } from 'node:fs';
import { assessRelease } from '../src/engine/assess.js';
import { planPathToGreen } from '../src/engine/simulate.js';
import { SCENARIOS } from '../test/scenarios.js';

const lines = [];
const json = {};
for (const [id, sc] of Object.entries(SCENARIOS)) {
  const t0 = performance.now();
  const r = assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version });
  const plan = planPathToGreen(r, {});
  const ms = Math.round(performance.now() - t0);
  lines.push('## ' + id + ' - ' + sc.label + ' (' + sc.project + ' ' + sc.version + ', ' + sc.issues.length + ' issues)');
  lines.push(r.score + '/100 ' + r.verdict.label + ' | ' + r.statusSplit.map((s) => s.label + ' ' + s.pct + '%').join(' | '));
  lines.push('Top 3: ' + r.priorities.slice(0, 3).map((p) => p.rank + ' ' + p.key + ' ' + p.summary).join('; '));
  lines.push('Path: ' + (plan.steps.length ? plan.steps.map((s) => s.label + ' (' + s.scoreAfter + ')').join(' > ') : 'already there'));
  json[id] = { label: sc.label, project: sc.project, version: sc.version, issues: sc.issues.length, score: r.score, verdict: r.verdict.label,
    split: r.statusSplit.map((s) => ({ key: s.key, label: s.label, pct: s.pct, count: s.count })),
    top: r.priorities.slice(0, 3).map((p) => ({ rank: p.rank, key: p.key, summary: p.summary, state: p.state })),
    path: plan.steps.map((s) => ({ label: s.label, score: s.scoreAfter })), stillNeeds: (r.stillNeeds || []).length, couldChange: (r.couldChange || []).length };
  lines.push('Still needs ' + (r.stillNeeds || []).length + ', Could change ' + (r.couldChange || []).length + ', computed in ' + ms + ' ms');
  lines.push('');
}
if (process.argv.includes('--json')) writeFileSync(new URL('../demo/scenarios.json', import.meta.url), JSON.stringify(json, null, 1) + '\n');
console.log(lines.join('\n'));
