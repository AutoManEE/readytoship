import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { assessRelease } from '../src/engine/assess.js';
import { bestPath } from '../src/engine/bestpath.js';
import { buildReleaseView, bestPathHeader } from '../src/engine/view.js';
import { blendYellowGreen, greenFraction } from '../src/engine/gradient.js';
import { createReleaseResolvers } from '../src/release-resolvers.js';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';

const assess = (id) => { const sc = SCENARIOS[id]; return assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version }); };
const R = Object.fromEntries(SCENARIO_IDS.map((id) => [id, assess(id)]));
const V = Object.fromEntries(SCENARIO_IDS.map((id) => [id, buildReleaseView(R[id])]));

test('view: nothing on the page says must-ship, and no decision keeps a task "in this release"', () => {
  for (const id of SCENARIO_IDS) {
    const text = JSON.stringify({ ...V[id], report: null });
    assert.ok(!/must.?ship|Keep in this release|stays in this release/i.test(text), id);
  }
});

test('gradient: row i of n goes from 100% yellow at move 1 to 100% green at the last move', () => {
  assert.equal(greenFraction(1, 15), 0);
  assert.equal(greenFraction(15, 15), 1);
  assert.equal(greenFraction(8, 15), 0.5);
  assert.equal(greenFraction(1, 1), 1);
  assert.equal(blendYellowGreen(0), '#ffd23f');
  assert.equal(blendYellowGreen(1), '#2ee59d');
  assert.equal(blendYellowGreen(0.5), '#97dc6e');
  assert.equal(blendYellowGreen(greenFraction(1, 1)), '#2ee59d');
  const css = readFileSync(new URL('../src/custom-ui/release-page/app.css', import.meta.url), 'utf8').toLowerCase();
  assert.ok(css.includes('--yellow: #ffd23f') && css.includes('--green: #2ee59d'), 'the gradient ends match the page yellow and green');
});

test('view: What-If shows the best path to 100, the score after every move, badge color blended per row', () => {
  const expect = { demo: null, launch: [55, 15], easy: [67, 4], hard: [null, 48] };
  for (const id of SCENARIO_IDS) {
    const w = V[id].whatIf; const rows = V[id].plan.moves; const bp = bestPath(R[id]);
    assert.deepEqual(rows.map((r) => r.scoreAfter), bp.steps.map((s) => s.scoreAfter), id);
    assert.deepEqual(rows.map((r) => r.order), rows.map((_, i) => i + 1), id);
    assert.equal(w.header, bestPathHeader(bp), id);
    assert.equal(w.moves, rows.length, id);
    const n = rows.length;
    rows.forEach((r, i) => { assert.equal(r.color, blendYellowGreen(n === 1 ? 1 : i / (n - 1)), id); });
    if (n) {
      assert.equal(rows[0].color, n === 1 ? '#2ee59d' : '#ffd23f', id);
      assert.equal(rows[n - 1].color, '#2ee59d', id);
    }
    if (expect[id]) {
      assert.equal(rows.at(-1).scoreAfter, 100, id);
      assert.equal(rows.length, expect[id][1], id);
      if (expect[id][0] !== null) assert.equal(w.start, expect[id][0], id);
    }
    for (let i = 1; i < rows.length; i += 1) assert.ok(rows[i].scoreAfter >= rows[i - 1].scoreAfter, id);
  }
  assert.equal(V.launch.whatIf.header, 'Best path: 55% to 100% in 15 moves');
  assert.deepEqual(V.launch.plan.moves.slice(0, 3).map((r) => [r.order, r.verb, r.key, r.scoreAfter, r.color]), [[1, 'Finish', 'LNCH-11', 58, '#ffd23f'], [2, 'Finish', 'LNCH-12', 62, '#f0d346'], [3, 'Finish', 'LNCH-13', 64, '#e1d54c']]);
});
test('resolvers: getVersions and getReleaseView pass the project key, preset and version, and return plain JSON', async () => {
  const calls = [];
  const sc = SCENARIOS.launch;
  const service = {
    async versions(project) { calls.push(['versions', project]); return [{ id: '1', name: sc.version, released: false }]; },
    async release(project, version, opts) { calls.push(['release', project, version, opts.preset]); return { report: assessRelease(sc.issues, { now: sc.now, projectKey: project, version, preset: opts.preset || undefined }) }; },
  };
  const r = createReleaseResolvers(service);
  const context = { extension: { project: { key: 'LNCH' } } };
  assert.deepEqual(await r.getVersions({ context }), [{ id: '1', name: sc.version, released: false }]);
  const view = await r.getReleaseView({ payload: { version: sc.version, preset: 'strict' }, context });
  assert.deepEqual(calls, [['versions', 'LNCH'], ['release', 'LNCH', sc.version, 'strict']]);
  assert.deepEqual(Object.keys(view), ['tabs', 'blockers', 'plan', 'why', 'release', 'overview', 'decisions', 'whatIf', 'best', 'report']);
  assert.deepEqual(JSON.parse(JSON.stringify(view)), view);
  assert.equal(view.release.project, 'LNCH');
  assert.equal(view.release.preset, 'strict');
});

test('custom UI: no animation, reduced motion respected, sentence case, Jira theme tokens with light and dark, no outside loads', () => {
  const css = readFileSync(new URL('../src/custom-ui/release-page/app.css', import.meta.url), 'utf8');
  assert.ok(!/@keyframes/i.test(css));
  for (const m of css.matchAll(/(animation|transition)[a-z-]*\s*:\s*([^;}]+)/gi)) assert.match(m[2].trim(), /^none( !important)?$/, m[0]);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.ok(!/text-transform:\s*uppercase/.test(css), 'sentence case, not all caps');
  assert.match(css, /var\(--ds-surface/); assert.match(css, /var\(--ds-text/); assert.match(css, /var\(--ds-border-focused/);
  assert.match(css, /html\[data-color-mode="light"\]/); assert.match(css, /html\[data-color-mode="dark"\]/);
  assert.match(css, /--pill-ink: #06101c/); assert.match(css, /\.pill\.state \{ color: var\(--pill-ink\)/);
  assert.match(css, /:focus-visible \{ outline: 2px solid var\(--focus\)/);
  assert.match(css, /\.pill\.pct\s*\{[^}]*var\(--c\)/);
  assert.ok(!/@import|url\(\s*['"]?https?:/i.test(css), 'no outside fonts or images');
  const html = readFileSync(new URL('../src/custom-ui/release-page/index.html', import.meta.url), 'utf8');
  assert.ok(!/(src|href)=["']https?:/i.test(html), 'no outside scripts or styles');
  assert.match(html, /<title>ReadyToShip by AutoManEE<\/title>/);
  const dir = new URL('../static/release-page/', import.meta.url);
  if (existsSync(dir)) {
    assert.deepEqual(readdirSync(dir).sort(), ['app.css', 'app.js', 'index.html', 'worker.js']);
    assert.ok(!/(src|href)=["']https?:/i.test(readFileSync(new URL('index.html', dir), 'utf8')));
  }
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  assert.match(ui, /theme\.enable\(\)/, 'Jira theme turned on');
  assert.ok(!/<tr[^>]*aria-expanded/.test(ui), 'no aria-expanded on table rows');
  assert.match(ui, /className="row-btn" aria-expanded=\{isOpen\}/, 'a real button opens a row');
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  assert.match(manifest, /path: static\/release-page/);
  assert.match(manifest, /fad6073e-1d1b-484c-aaea-88cbd68b450d/);
});

test('contrast: dark pill text on the blue and red pills, and input borders at least 3:1 against the cards, in both themes', () => {
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const bg of ['#579dff', '#ff6b78', '#ffa36b', '#ffd23f', '#2ee59d']) assert.ok(ratio('#06101c', bg) >= 4.5, bg);
  assert.ok(ratio('#7f8db0', '#111a2b') >= 3 && ratio('#7f8db0', '#18233a') >= 3, 'dark input border');
  assert.ok(ratio('#6b778c', '#ffffff') >= 3 && ratio('#6b778c', '#f1f2f4') >= 3, 'light input border');
});

test('v6 UI: score first, one verdict line, four tabs with no visited ticks, Release wording, keys and summaries on screen', () => {
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  const i = (s) => ui.indexOf(s);
  assert.ok(i('<ScoreCard v={shown} />') < i('<ChatCard') && i('<ChatCard') < i('<Tabs tabs='), 'score, then chat, then tabs');
  assert.match(ui, /role="tablist"/); assert.match(ui, /role="tab"/); assert.match(ui, /role="tabpanel"/);
  assert.ok(!/✓|is-done/.test(ui), 'no ticks for visited tabs');
  assert.match(ui, /<label className="ctl">Release/); assert.ok(!/>Project</.test(ui));
  assert.match(ui, /o\.line\.text/);
  assert.match(ui, /Strictness sets the bar/);
  assert.match(ui, /<span className="key">\{t\.key\}<\/span>/);
  assert.ok(!/points?\b/i.test(ui));
  assert.ok(!/GoLive/i.test(ui));
});

test('v6 chat UI: "Is this ready to ship?" button, answers only in the live region, collapsed on phones, no face cycle under reduced motion', () => {
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  assert.match(ui, /const SHIP_Q = 'Is this ready to ship\?'/);
  assert.equal((ui.match(/aria-live/g) || []).length, 2, 'one for chat answers, one for score changes');
  assert.match(ui, /data-testid="announce">\{said\}/);
  assert.match(ui, /className="sr-only" aria-live="polite" aria-atomic="true">\{showAnswer \? chat\.answer\.lines\.join/);
  assert.match(ui, /useState\(\(\) => !isPhone\(\)\)/);
  assert.match(ui, /if \(reduceMotion\(\)\) \{ answer\(\); dispatch\(\{ type: 'settle' \}\)/);
  assert.match(ui, /uniq\(/);
});

test('v6 data: the Blockers and Plan views use the Jira key and summary', () => {
  for (const id of SCENARIO_IDS) {
    const v = V[id];
    for (const r of [...v.plan.rows, ...v.plan.moves]) { assert.match(r.key, /^[A-Z][A-Z0-9]*-\d+$/, id); assert.ok(r.summary, id); }
    for (const r of [...v.blockers.blocked, ...v.blockers.holding, ...v.blockers.missing]) assert.match(r.key, /^[A-Z][A-Z0-9]*-\d+$/, id);
    const shown = JSON.stringify({ tabs: v.tabs, blockers: v.blockers, plan: v.plan, line: v.overview.line });
    assert.ok(!/"T\d{3}|\bD\d{3}\b|\bR\d{3}\b|\bV\d{3}\b/.test(shown), id + ': no internal codes');
    assert.ok(!/points?\b/i.test(shown), id + ': percentages, not points');
  }
});
test('v6 data: four tabs, one verdict line, the Plan columns use plain words, and the Why view never shows penalty numbers', () => {
  const v = V.demo;
  assert.deepEqual(v.tabs.map((t) => t.label), ['Overview', 'Blockers', 'Plan', 'Why this score']);
  assert.match(v.overview.line.text, /^(Ready to ship|Ship with caveats|Not yet): \d+%\./);
  assert.deepEqual(v.plan.columns, ['Order', 'Task', 'Status', 'Score after this', 'Holds up']);
  assert.deepEqual(v.plan.movesColumns, ['Order', 'Move', 'Score after this']);
  assert.ok(v.plan.rows.every((r) => ['Yes', 'Later'].includes(r.fastest)));
  assert.ok(v.why.reasons.length > 0 && v.why.reasons.every((r) => !/\d+\s*(points?|pts)|−\d|-\d+%/.test(typeof r === 'string' ? r : JSON.stringify(r))));
  assert.equal(typeof v.why.strictness.ready, 'number'); assert.ok(v.why.strictness.caveats < v.why.strictness.ready);
});

test('phone layout: tables carry field labels for stacked card rows, and the phone CSS stacks them without sideways scrolling', () => {
  const ui = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  const up = readFileSync(new URL('../src/custom-ui/release-page/upload.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/custom-ui/release-page/app.css', import.meta.url), 'utf8');
  assert.match(ui, /<td className="desc" data-label="Task">/);
  assert.match(ui, /<td className="pct-col" data-label="Score after this">/);
  assert.match(css, /min-height: 44px/, 'phone buttons and fields are at least 44 px tall');
  // The private code tables are gone from the page.
  assert.ok(!/CodeTable|Requirements|Variables|codeRanges/.test(ui));
  for (const l of ['Code', 'Description', 'Acceptance criteria', 'Deliverable', 'Needs first', 'Status', 'Remove']) assert.ok(up.includes('data-label="' + l + '"'), 'CHECK step label ' + l);
  const phone = css.slice(css.indexOf('@media (max-width: 700px)'));
  assert.ok(phone.length > 0, 'phone breakpoint present');
  assert.match(phone, /table\.codes thead \{ display: none; \}/);
  assert.match(phone, /content: attr\(data-label\)/);
  assert.ok(!/overflow-x:\s*auto/.test(phone), 'no sideways scrolling on phone');
  assert.ok(!/min-width:\s*\d{3,}px/.test(phone), 'no wide minimum widths on phone');
});
