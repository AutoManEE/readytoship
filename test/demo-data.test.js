import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';

// Private terms (real names, brands) come from OUTSIDE the repo: the RTS_BLOCKLIST env var (comma-separated)
// or the gitignored file .rts-blocklist (one term per line). With neither present, this check is skipped.
const blocklist = (() => {
  const file = new URL('../.rts-blocklist', import.meta.url);
  const terms = (process.env.RTS_BLOCKLIST || '').split(',');
  if (existsSync(file)) terms.push(...readFileSync(file, 'utf8').split(/\r?\n/));
  return terms.map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
})();

test('demo data: owners and text use made-up names only (no real people or brands)', { skip: blocklist.length ? false : 'no RTS_BLOCKLIST or .rts-blocklist given' }, () => {
  const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(blocklist.map(escapeRe).join('|'), 'i');
  for (const id of SCENARIO_IDS) {
    const text = JSON.stringify(SCENARIOS[id].issues);
    assert.ok(!re.test(text), id);
  }
});

test('demo data: the preview opens on the demo release, labelled "Demo release (2.4.0)"', async () => {
  globalThis.document = globalThis.document || { documentElement: { attrs: {}, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } } };
  const { invoke, view } = await import('../src/custom-ui/mock-bridge.js');
  const list = await invoke('getVersions', {});
  assert.equal(list[0].label, 'Demo release (2.4.0)');
  assert.equal(list[0].name, '2.4.0');
  const v = await invoke('getReleaseView', { version: list[0].name });
  assert.equal(v.release.version, '2.4.0');
  await view.theme.enable();
  assert.equal(document.documentElement.getAttribute('data-color-mode'), 'dark');
  // The preview lists only the demo, easy and hard releases; the old "Contest release" is gone.
  assert.deepEqual(list.map((x) => x.label.replace(/ \(.*\)$/, '')), ['Demo release', 'Small release', 'Big release']);
  assert.ok(!list.some((x) => /contest/i.test(x.label + x.id)));
  assert.ok(!readFileSync(new URL('../src/custom-ui/mock-bridge.js', import.meta.url), 'utf8').includes("'contest'"));
  // Sub-tasks of SHIP-101 are part of the demo release and say whose sub-task they are.
  assert.ok(v.plan.rows.some((r) => r.key === 'SHIP-103' && r.subtaskOf === 'SHIP-101'), 'SHIP-103 shows as a sub-task of SHIP-101');
});
