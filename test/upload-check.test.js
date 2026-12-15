import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignKeys, checkTasks, newRow, resolveRef, splitDeps, tasksToIssues, buildUploadView } from '../src/engine/upload.js';

const NOW = Date.parse('2026-12-13T18:00:00Z');
const NAME = 'Launch';
const rows = (list) => assignKeys(list.map((t, i) => ({ uid: i, status: 'To Do', depsText: '', ...t })), { name: NAME });
const LIST = () => rows([{ title: 'Buy the domain' }, { title: 'Build the site', depsText: '1' }, { title: 'Write the docs', depsText: 'T002' }, { title: 'Ship it', depsText: '2, 3' }]);

test('CHECK: codes and keys are given once and never renumber when a row is removed', () => {
  const t = LIST();
  assert.deepEqual(t.map((x) => x.code), ['T001', 'T002', 'T003', 'T004']);
  const removed = t.map((x, i) => (i === 0 ? { ...x, removed: true } : x));
  assert.deepEqual(removed.filter((x) => !x.removed).map((x) => x.code), ['T002', 'T003', 'T004']);
  const issues = tasksToIssues(removed.map((x, i) => (i === 1 ? { ...x, depsText: '' } : x)), { name: NAME, now: NOW });
  assert.deepEqual(issues.map((i) => i.key), ['LAUN-2', 'LAUN-3', 'LAUN-4']);
});

test('CHECK: "Needs first" accepts the code (T002), the number (2), the key and the exact description', () => {
  const t = LIST();
  for (const ref of ['T002', 't002', '2', '#2', 'LAUN-2', 'build the site']) assert.equal(resolveRef(ref, t, t[3], { name: NAME }).key, 'LAUN-2', ref);
  const issues = tasksToIssues(t, { name: NAME, now: NOW });
  const ship = issues.find((i) => i.key === 'LAUN-4');
  assert.deepEqual(ship.fields.issuelinks.map((l) => l.inwardIssue.key).sort(), ['LAUN-2', 'LAUN-3']);
  assert.equal(issues.length, 4, 'no fake or outside tasks');
});

test('CHECK: unknown, self, removed-row, empty-entry, blank-row and looping entries are flagged and block approval', () => {
  const ok = checkTasks(LIST(), { name: NAME });
  assert.equal(ok.problems, 0);
  const cases = [
    [(t) => { t[3].depsText = '3x'; }, /does not match any row/],
    [(t) => { t[3].depsText = '4'; }, /cannot need itself/],
    [(t) => { t[0].removed = true; }, /removed row/],
    [(t) => { t[3].depsText = '2,,3'; }, /empty entry/],
    [(t) => { t[0].title = '  '; }, /Add a description|no description/],
    [(t) => { t[0].depsText = '4'; }, /Loop: /],
  ];
  for (const [change, msg] of cases) {
    const t = LIST(); change(t);
    const r = checkTasks(t, { name: NAME });
    assert.ok(r.problems > 0, String(msg));
    const all = [...r.rows.values()].flatMap((x) => [x.title, ...x.deps]).filter(Boolean).join('\n');
    assert.match(all, msg);
  }
});

test('CHECK: a loop names the rows in it', () => {
  const t = LIST(); t[0].depsText = 'T004';
  const r = checkTasks(t, { name: NAME });
  const msg = [...r.rows.values()].flatMap((x) => x.deps).find((m) => /^Loop/.test(m));
  assert.match(msg, /T001 needs T004/);
});

test('CHECK: keys from another Jira project are allowed and noted, not flagged', () => {
  const t = LIST(); t[3].depsText = 'PAY-77';
  const r = checkTasks(t, { name: NAME });
  assert.equal(r.problems, 0);
  assert.deepEqual(r.rows.get(3).outside, ['PAY-77']);
});

test('CHECK: Add row gets the next free number and code, and splitDeps keeps empty entries', () => {
  const t = LIST();
  const n = newRow(t, { name: NAME });
  assert.equal(n.key, 'LAUN-5');
  assert.equal(n.uid, 4);
  assert.deepEqual(splitDeps('2, ,3'), ['2', '', '3']);
  assert.deepEqual(splitDeps(''), []);
});

test('CHECK: an owner typed in the CHECK step is used, so the task is no longer missing an owner', () => {
  const t = LIST().map((x) => ({ ...x, owner: 'Ana Ruiz' }));
  const v = buildUploadView(t, { name: NAME, now: NOW });
  assert.ok(!v.blockers.missing.some((m) => m.needs.includes('an owner')));
});
