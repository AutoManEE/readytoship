import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readUpload, buildUploadView } from '../src/engine/upload.js';
import { assessRelease } from '../src/engine/assess.js';
import { buildReleaseView } from '../src/engine/view.js';
import { SCENARIOS, SCENARIO_IDS } from './scenarios.js';

const DIR = new URL('./fixtures/upload/', import.meta.url);
const NOW = Date.parse('2026-12-13T18:00:00Z');
const preview = async (f) => { const r = await readUpload(f, new Uint8Array(readFileSync(new URL(f, DIR)))); return { r, v: buildUploadView(r.tasks, { name: r.name, now: NOW }), tasks: r.tasks }; };
const groups = (v) => v.overview.deliverables.filter((d) => !d.name.includes(' · ')).map((d) => [d.name, d.tasks]).sort((a, b) => a[0].localeCompare(b[0]));

for (const [f, want] of [
  ['deliverables.csv', [['Docs', 1], ['Onboarding', 1]]],
  ['deliverables.xlsx', [['Docs', 1], ['Onboarding', 1]]],
  ['project.xml', [['Build', 2], ['Prepare', 2]]],
  ['jira-export-groups.csv', [['Build', 2], ['Launch', 2], ['Setup', 2]]],
  ['jira-export-groups.json', [['Build', 2], ['Go live', 2], ['Setup', 2]]],
  ['launch-groups.md', [['Build', 2], ['Launch', 2], ['Setup', 2]]],
  ['launch-groups.docx', [['Build', 2], ['Launch', 2], ['Setup', 2]]],
]) {
  test('upload deliverables from the file: ' + f, async () => {
    const { v } = await preview(f);
    assert.deepEqual(groups(v), want);
  });
}

test('upload deliverables: a file with no deliverable/group column keeps the current behavior', async () => {
  for (const f of ['tasks.json', 'launch.pdf', 'launch.txt', 'jira-export.json']) {
    const { v } = await preview(f);
    assert.deepEqual(groups(v), [], f);
  }
});

test('upload deliverables: editing the Deliverable in the CHECK step changes the deliverables', async () => {
  const r = (await preview('launch.pdf')).r;
  const edited = r.tasks.map((t, i) => ({ ...t, parent: i < 2 ? 'Setup' : 'Launch' }));
  const v = buildUploadView(edited, { name: r.name, now: NOW });
  assert.deepEqual(groups(v).map((g) => g[0]), ['Launch', 'Setup']);
});

test('upload deliverables: Jira projects are unchanged (no upload deliverable field)', () => {
  for (const id of SCENARIO_IDS) {
    const sc = SCENARIOS[id];
    const rep = assessRelease(sc.issues, { now: sc.now, projectKey: sc.project, version: sc.version });
    assert.ok(rep.issues.every((a) => !('uploadDeliverable' in a)), id);
    const v = buildReleaseView(rep);
    assert.ok(v.overview.deliverables.every((d) => d.name && d.tasks > 0), id);
  }
});

test('upload CHECK step shows an editable Deliverable column', () => {
  const up = readFileSync(new URL('../src/custom-ui/release-page/upload.jsx', import.meta.url), 'utf8');
  assert.match(up, /<th>Code<\/th><th>Description<\/th><th>Acceptance criteria<\/th><th>Deliverable<\/th><th>Needs first<\/th><th>Owner<\/th>/);
  assert.match(up, /aria-label=\{'Deliverable ' \+ c\}/);
});
