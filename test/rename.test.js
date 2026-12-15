import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { APP_NAME } from '../src/config.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('rename: the app is ReadyToShip everywhere a person can see it, and the Forge app id is unchanged', () => {
  assert.equal(APP_NAME, 'ReadyToShip');
  const manifest = read('manifest.yml');
  assert.match(manifest, /fad6073e-1d1b-484c-aaea-88cbd68b450d/);
  assert.match(manifest, /title: ReadyToShip/); assert.match(manifest, /name: ReadyToShip Release Captain/); assert.match(manifest, /name: ReadyToShip MCP/);
  for (const f of ['manifest.yml', 'README.md', 'package.json', 'resource/agent/release-captain.txt', 'src/index.js', 'src/config.js', 'src/engine/chat.js',
    'src/custom-ui/release-page/main.jsx', 'src/custom-ui/release-page/upload.jsx', 'src/custom-ui/release-page/index.html', 'skills/readytoship-release-readiness/SKILL.md']) {
    assert.ok(!/go ?live ?gauge/i.test(read(f)), f);
  }
  assert.ok(!existsSync(new URL('../skills/golivegauge-release-readiness', import.meta.url)));
  const built = new URL('../static/release-page/app.js', import.meta.url);
  if (existsSync(built)) assert.ok(!/GoLiveGauge/.test(readFileSync(built, 'utf8')));
});
