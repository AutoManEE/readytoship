import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

test('mux: usage works offline and missing files stop it', () => {
  const help = spawnSync('node', ['scripts/mux-demo.mjs', '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  const missing = spawnSync('node', ['scripts/mux-demo.mjs', '--video', 'does-not-exist.webm'], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
});
