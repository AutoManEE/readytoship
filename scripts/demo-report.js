// Runs ReadyToShip's engine on the fixture release so you can see real output without a Jira site.
import { writeFileSync, mkdirSync } from 'node:fs';
import { assessIssue, assessRelease } from '../src/engine/assess.js';
import { goNoGoBriefMarkdown, issueReportText, planText, releaseReportMarkdown, simulationText } from '../src/engine/format.js';
import { getRules, PRESET_IDS } from '../src/engine/rules.js';
import { planPathToGreen, simulateRelease } from '../src/engine/simulate.js';
import { NOW, issues } from '../test/fixtures.js';

const out = (name, text) => writeFileSync(new URL('../demo/' + name, import.meta.url), text + '\n');
mkdirSync(new URL('../demo/', import.meta.url), { recursive: true });

const report = assessRelease(issues, { now: NOW, projectKey: 'SHIP', version: '2.4.0' });
const plan = planPathToGreen(report);
const release = releaseReportMarkdown(report);
const perIssue = issues.map((i) => issueReportText(assessIssue(i, { now: NOW }))).join('\n\n');
const whatIf = [
  simulationText(simulateRelease(report, { resolveBlockers: 'SHIP-140' })),
  simulationText(simulateRelease(report, { resolveBlockers: 'SHIP-140', descope: 'SHIP-105' })),
  simulationText(simulateRelease(report, plan.scenario)),
].join('\n\n');
const presets = PRESET_IDS.map((id) => {
  const r = assessRelease(issues, { now: NOW, rules: getRules(id) });
  return getRules(id).label + ': ' + r.score + '/100 (' + r.verdict.label + ')';
}).join('\n');

out('sample-release-report.md', release);
out('sample-issue-reports.txt', perIssue);
out('sample-what-if.txt', whatIf + '\n\n' + planText(plan) + '\n\nSame release under each scoring style:\n' + presets);
out('sample-go-no-go-brief.md', goNoGoBriefMarkdown(report, plan));
console.log(release + '\n\n----- What-if + path to green -----\n' + whatIf + '\n\n' + planText(plan) + '\n\n' + presets);
