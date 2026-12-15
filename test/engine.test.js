import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adfToText } from '../src/engine/adf.js';
import { assessIssue, assessRelease, hasAcceptanceCriteria, extractDecisions } from '../src/engine/assess.js';
import { DEFAULT_RULES, verdictFor } from '../src/engine/rules.js';
import { issueReportText, releaseReportMarkdown } from '../src/engine/format.js';
import { NOW, issues, perfectIssue } from './fixtures.js';

const byKey = (k) => issues.find((i) => i.key === k);
const ids = (a) => a.findings.map((f) => f.id).sort();

test('adfToText flattens nested ADF and keeps paragraph breaks', () => {
  const adf = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item' }] }] }] },
  ] };
  assert.equal(adfToText(adf), 'Hello world\nitem\n');
  assert.equal(adfToText(null), '');
  assert.equal(adfToText('plain'), 'plain');
});

test('acceptance criteria detection covers common formats', () => {
  assert.ok(hasAcceptanceCriteria('Acceptance Criteria: x'));
  assert.ok(hasAcceptanceCriteria('AC: x'));
  assert.ok(hasAcceptanceCriteria('Given a user when they log in then they see home'));
  assert.ok(hasAcceptanceCriteria('- [ ] first check'));
  assert.ok(hasAcceptanceCriteria('Definition of done: merged'));
  assert.ok(!hasAcceptanceCriteria('Users want to export their orders.'));
});

test('a done issue scores 100 with no findings', () => {
  const a = assessIssue(byKey('SHIP-104'), { now: NOW });
  assert.equal(a.score, 100);
  assert.equal(a.verdict.key, 'done');
  assert.deepEqual(a.findings, []);
});

test('a healthy in-progress issue is ready to ship', () => {
  const a = assessIssue(perfectIssue, { now: NOW });
  assert.equal(a.score, 100);
  assert.equal(a.verdict.key, 'ready');
});

test('unresolved blockers and open subtasks are penalised', () => {
  const a = assessIssue(byKey('SHIP-101'), { now: NOW });
  assert.deepEqual(ids(a), ['open-subtasks', 'unresolved-blockers']);
  assert.equal(a.findings[0].id, 'unresolved-blockers');
  assert.equal(a.findings[0].severity, 'blocker');
  assert.match(a.findings[0].detail, /SHIP-140/);
  assert.equal(a.score, 100 - 25 - 5);
  assert.equal(a.verdict.key, 'caveats');
});

test('blocker penalty is capped', () => {
  const blocked = structuredClone(byKey('SHIP-101'));
  const link = blocked.fields.issuelinks[0];
  blocked.fields.issuelinks = [link, structuredClone(link), structuredClone(link)];
  const a = assessIssue(blocked, { now: NOW });
  assert.equal(a.findings.find((f) => f.id === 'unresolved-blockers').penalty, DEFAULT_RULES.penalties.unresolvedBlockerCap);
});

test('a neglected issue collects every relevant finding and is put on hold', () => {
  const a = assessIssue(byKey('SHIP-105'), { now: NOW });
  assert.deepEqual(ids(a), ['no-acceptance-criteria', 'no-assignee', 'overdue', 'stale', 'unanswered-question']);
  assert.equal(a.score, 100 - 10 - 10 - 20 - 10 - 5);
  assert.equal(a.verdict.key, 'hold');
  assert.equal(a.nextActions.length, 3);
});

test('reopen churn is detected from the changelog', () => {
  const a = assessIssue(byKey('SHIP-106'), { now: NOW });
  assert.deepEqual(ids(a), ['reopened']);
  assert.equal(a.score, 90);
});

test('due soon but not started is flagged', () => {
  const a = assessIssue(byKey('SHIP-108'), { now: NOW });
  assert.deepEqual(ids(a), ['due-soon-not-started', 'unresolved-blockers']);
  assert.deepEqual(a.findings.find((f) => f.id === 'unresolved-blockers').refs, ['SHIP-140', 'SHIP-101']);
});

test('a question from the assignee is not counted as unanswered', () => {
  const i = structuredClone(byKey('SHIP-105'));
  i.fields.assignee = { accountId: 'u-ben', displayName: 'Ben Cole' };
  const a = assessIssue(i, { now: NOW });
  assert.ok(!ids(a).includes('unanswered-question'));
});

test('decisions are extracted from descriptions and comments', () => {
  const d1 = extractDecisions(byKey('SHIP-101'));
  assert.equal(d1.length, 1);
  assert.match(d1[0].decision, /only support credit and debit cards/);
  assert.equal(d1[0].author, 'Ben Cole');
  const d2 = extractDecisions(byKey('SHIP-106'));
  assert.match(d2[0].decision, /apply the higher-value code/);
});

test('verdict thresholds', () => {
  assert.equal(verdictFor(80).key, 'ready');
  assert.equal(verdictFor(79).key, 'caveats');
  assert.equal(verdictFor(55).key, 'caveats');
  assert.equal(verdictFor(54).key, 'hold');
});

test('release assessment aggregates completion, blockers, risks, decisions and notes', () => {
  const r = assessRelease(issues, { now: NOW, projectKey: 'SHIP', version: '2.4.0' });
  // Sub-tasks of SHIP-101 count as part of the release: SHIP-102 (done) and SHIP-103 (in progress), read from the parent.
  assert.equal(r.total, 9);
  assert.equal(r.done, 3);
  assert.equal(r.inProgress, 3);
  assert.equal(r.notStarted, 3);
  assert.equal(r.completionPct, 33);
  assert.equal(r.issues.find((a) => a.key === 'SHIP-103').subtaskOf, 'SHIP-101');
  assert.deepEqual(r.blockers.map((b) => b.issueKey), ['SHIP-101', 'SHIP-108']);
  assert.equal(r.topRisks[0].severity, 'blocker');
  assert.equal(r.topRisks.length, 5);
  assert.equal(r.decisions.length, 2);
  assert.deepEqual(Object.keys(r.releaseNotes).sort(), ['Bug', 'Sub-task', 'Task']);
  // weighted open health: 101 70 (w3), 103 100 (w3), 105 45 (w1), 106 90 (w2), 108 40 (w2), 109 100 (w1) => 915/12
  assert.equal(r.score, Math.round(0.4 * 33 + 0.6 * (915 / 12)));
  assert.equal(r.score, 59);
  assert.equal(r.verdict.key, 'caveats');
});

test('an empty release is reported as empty', () => {
  const r = assessRelease([], { now: NOW });
  assert.equal(r.verdict.key, 'empty');
  assert.equal(r.score, 0);
});

test('text and markdown reports include the essentials', () => {
  const txt = issueReportText(assessIssue(byKey('SHIP-101'), { now: NOW }));
  assert.match(txt, /Status: Blocked \| Task health: 70\/100 \(2 problems found\)/);
  assert.match(txt, /SHIP-140/);
  const md = releaseReportMarkdown(assessRelease(issues, { now: NOW, projectKey: 'SHIP', version: '2.4.0' }));
  for (const s of ['# SHIP 2.4.0', '**Not yet: 59%. Unblock 2 tasks to ship with caveats.**', 'Not started: 1 task · 11% | Blocked: 2 tasks · 22% | Missing info: 1 task · 11% | In progress: 2 tasks · 22% | Complete: 3 tasks · 33%', '## Do these first', '1. **SHIP-140** Card token vault migration - Outside this release', '2. **SHIP-103** Saved card picker UI - In progress (sub-task of SHIP-101)', '## What tasks still need', 'SHIP-140 → SHIP-101, SHIP-108', '## What could change', '## Tasks', '| 3 | SHIP-101 Checkout: support saved cards | Blocked | SHIP-103, SHIP-140 | SHIP-108 |', '| Order | Task | Status | Waits on | Holds up |', '## Decisions', '## Release notes', 'SHIP-104: Fix rounding']) assert.ok(md.includes(s), s);
  for (const s of ['Pending Requirements', 'Requirements', 'Variables', 'Priority', 'project notes', 'outside project']) assert.ok(!md.includes(s), 'no ' + s);
});
