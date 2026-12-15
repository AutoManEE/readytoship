import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readUpload, tasksToIssues, buildUploadView } from '../src/engine/upload.js';
import { assessRelease } from '../src/engine/assess.js';
import { buildReleaseView } from '../src/engine/view.js';

const NOW = Date.parse('2026-12-13T18:00:00Z');
function bigCsv(n) {
  let csv = 'ID,Task,Status,Owner,Depends on,Group\n';
  for (let i = 1; i <= n; i++) {
    const deps = i > 3 ? [i - 1, Math.max(1, i - 3 - (i % 7))].join(';') : '';
    csv += i + ',Task number ' + i + ',' + ['To Do', 'In Progress', 'Done'][i % 3] + ',' + (i % 4 ? 'Ann' : '') + ',"' + deps + '",G' + (i % 9) + '\n';
  }
  return new TextEncoder().encode(csv);
}

test('speed: a 300-row file reads and scores in well under 3 seconds (it used to take about 5 s in Node, 15 s in a browser)', async () => {
  const t0 = performance.now();
  const r = await readUpload('big.csv', bigCsv(300));
  const view = buildUploadView(r.tasks, { name: 'big', now: NOW });
  const ms = performance.now() - t0;
  assert.equal(view.report.total, 300);
  assert.ok(ms < 3000, 'took ' + Math.round(ms) + ' ms');
});

test('speed: a 1,000-issue release builds the page in well under 10 seconds (Forge stops a function at 25 s)', async () => {
  const r = await readUpload('big.csv', bigCsv(1000));
  const t0 = performance.now();
  const report = assessRelease(tasksToIssues(r.tasks, { name: 'big', now: NOW }), { now: NOW, projectKey: 'U', version: 'big' });
  const view = buildReleaseView(report, {});
  const ms = performance.now() - t0;
  assert.equal(view.report.total, 1000);
  assert.ok(ms < 10000, 'took ' + Math.round(ms) + ' ms');
});
