// FAIL-008: npm run demo:scenarios must finish and print one block per seed scenario.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('scenario report: npm run demo:scenarios completes for every seed scenario', () => {
  const out = execFileSync(process.execPath, ['scripts/scenario-report.js'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' } });
  for (const id of ['demo', 'launch', 'easy', 'hard']) assert.match(out, new RegExp('^## ' + id + ' - ', 'm'), id);
  assert.match(out, /Still needs \d+, Could change \d+/);
});
