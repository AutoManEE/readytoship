// Guards what ships: the Forge page build, the score worker and the one-file preview must never carry
// test-only data, private notes, internal labels, real names or tool names. Fails the build if any appear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Generic words that must never ship in the built files (test-only data, internal labels, tool names).
const BANNED_GENERIC = String.raw`contest|codegeist|devpost|CGST|to-?do\b|todos?\b|requirements?\b|variables?\b|\b[RVD]0[0-9]{2}\b|Pending Requirements|4-turn|turn protocol|execution protocol|Grok|FAILURES\.md|money-hunts|\/workspace\/|glg-share|Manny`;
// Extra private terms (for example real names) come from OUTSIDE the repo: the RTS_BLOCKLIST env var
// (comma-separated) or the gitignored file .rts-blocklist (one term per line, # comments allowed).
// With neither present, only the generic words above are checked.
export const BLOCKLIST = (() => {
  const terms = (process.env.RTS_BLOCKLIST || '').split(',');
  const file = join(ROOT, '.rts-blocklist');
  if (existsSync(file)) terms.push(...readFileSync(file, 'utf8').split(/\r?\n/));
  return terms.map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
})();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const BANNED = new RegExp([BANNED_GENERIC, ...BLOCKLIST.map(escapeRe)].join('|'), 'i');
// Wording that belongs to the open-source libraries in the bundle (React, Forge bridge), not to this app.
const LIBRARY = [/takes an object of state variables to update or a function which returns an object of state variables/g, /\{query:\w+,variables:\w+\}/g];
const scan = (name, text) => {
  let t = text;
  for (const re of LIBRARY) t = t.replace(re, '');
  const m = t.match(BANNED);
  assert.ok(!m, name + ' contains "' + (m && m[0]) + '" near: ' + (m ? t.slice(Math.max(0, m.index - 60), m.index + 60) : ''));
};

test('shipped: the preview bundle (page + example data + worker) has no test-only data, private notes or internal labels', async () => {
  const w = await build({ entryPoints: [join(ROOT, 'src/custom-ui/release-page/score-worker.js')], bundle: true, minify: true, format: 'iife', write: false, logLevel: 'silent' });
  const p = await build({
    entryPoints: [join(ROOT, 'preview-build/entry.jsx')], bundle: true, minify: true, format: 'iife', write: false, logLevel: 'silent', jsx: 'automatic', loader: { '.js': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"', __SCORE_WORKER_SRC__: JSON.stringify(w.outputFiles[0].text) }, alias: { '@forge/bridge': join(ROOT, 'src/custom-ui/mock-bridge.js') },
  });
  scan('preview bundle', p.outputFiles[0].text);
  scan('worker bundle', w.outputFiles[0].text);
});

test('shipped: the Forge page build and any built preview or site files are clean, with no source maps', () => {
  const dirs = [join(ROOT, 'static/release-page')];
  let n = 0;
  for (const d of dirs) {
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d)) {
      if (!/\.(js|html|css|map|json)$/.test(f)) continue;
      assert.ok(!f.endsWith('.map'), 'no source maps ship: ' + f);
      scan(join(d, f), readFileSync(join(d, f), 'utf8'));
      n += 1;
    }
  }
  assert.ok(n >= 2, 'found the built files');
});

test('shipped: the guard itself catches the words it is meant to catch', () => {
  for (const s of ['Contest release', 'CGST-11', 'R001', 'D000', 'Pending Requirements', 'my to-do list', 'Grok', 'Requirements']) assert.ok(BANNED.test(s), s);
  for (const s of ['SHIP-101', 'Ready to ship', 'Blocked or missing info', 'Card token vault migration']) assert.ok(!BANNED.test(s), s);
});
