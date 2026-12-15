import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detailSplit, pendingKind, stateText } from '../src/engine/status.js';
import { buildUploadView } from '../src/engine/upload.js';

const NOW = Date.parse('2026-12-13T18:00:00Z');

test('status: pending splits into Blocked (waits on a task) and Missing info (owner, criteria, answer)', () => {
  assert.equal(pendingKind({ findings: [{ id: 'unresolved-blockers' }, { id: 'no-assignee' }] }), 'blocked');
  assert.equal(pendingKind({ findings: [{ id: 'no-assignee' }] }), 'missing');
  assert.equal(stateText({ state: 'pending', findings: [{ id: 'no-acceptance-criteria' }] }), 'Missing info');
  assert.equal(stateText({ state: 'wip', findings: [] }), 'In progress');
});

test('status: the five-part split is in order, and each slice is its own rounded share', () => {
  for (let n = 1; n <= 17; n += 1) {
    const fake = Array.from({ length: n }, (_, i) => ({ state: ['not-started', 'pending', 'pending', 'wip', 'complete'][i % 5], findings: i % 5 === 1 ? [{ id: 'unresolved-blockers' }] : [] }));
    const s = detailSplit(fake);
    assert.deepEqual(s.map((x) => x.key), ['not-started', 'blocked', 'missing', 'wip', 'complete']);
    for (const x of s) assert.equal(x.pct, Math.round((x.count * 100) / n), 'n=' + n);
  }
});

test('upload: tasks marked In Progress count as in progress, even without an owner', () => {
  const v = buildUploadView([{ id: '1', title: 'Build it', status: 'In Progress' }, { id: '2', title: 'Ship it', status: 'To Do', deps: ['1'] }], { name: 'X', now: NOW });
  const wip = v.overview.split5.find((s) => s.key === 'wip');
  assert.equal(wip.count, 1);
  assert.equal(v.overview.split5.find((s) => s.key === 'blocked').count, 1);
});
