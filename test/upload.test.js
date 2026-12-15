import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { readUpload, buildUploadView, tasksToIssues, MAX_UPLOAD_BYTES } from '../src/engine/upload.js';

const DIR = new URL('./fixtures/upload/', import.meta.url);
const load = (f) => readUpload(f, new Uint8Array(readFileSync(new URL(f, DIR))));
const NOW = Date.parse('2026-12-13T18:00:00Z');
const titles = (r) => r.tasks.map((t) => t.title);
const deps = (r) => Object.fromEntries(r.tasks.map((t) => [String(t.id), (t.deps || []).join(',')]));
const SIX = ['Add dark mode toggle', 'Fix typo on login screen', 'Update onboarding copy', 'Export settings to a file', 'Add help link to the footer', 'Write release notes'];
const LAUNCH = ['Buy the domain', 'Design the home page', 'Write the launch copy', 'Set up hosting', 'Publish the site', 'Review with the team'];

test('upload fixtures exist for every format', () => {
  const files = readdirSync(DIR);
  for (const f of ['tasks.xlsx', 'tasks.xls', 'tasks.csv', 'tasks.pdf', 'launch.pdf', 'launch.docx', 'launch.txt', 'launch.md', 'project.xml', 'plan.mpp', 'jira-export.csv', 'jira-export.json', 'tasks.json']) assert.ok(files.includes(f), f);
});

for (const [f, format] of [['tasks.xlsx', 'Excel (.xlsx)'], ['tasks.xls', 'Excel (.xls)'], ['tasks.csv', 'CSV']]) {
  test('upload ' + f + ': columns map exactly, with status, owner, due, needs first and group', async () => {
    const r = await load(f);
    assert.equal(r.format, format); assert.equal(r.kind, 'exact');
    assert.deepEqual(titles(r), SIX);
    assert.deepEqual(r.tasks.map((t) => t.status), ['Done', 'Done', 'In Progress', 'To Do', 'To Do', 'To Do']);
    assert.equal(r.tasks[2].owner, 'Ben Cole');
    assert.equal(r.tasks[3].due, '2026-12-18');
    assert.deepEqual(deps(r), { 1: '', 2: '', 3: '', 4: '3', 5: '', 6: '4,5' });
    assert.equal(r.tasks[5].parent, 'Docs');
  });
}

test('upload Jira CSV export: repeated "Inward issue link (Blocks)" columns are merged into needs first', async () => {
  const r = await load('jira-export.csv');
  assert.equal(r.format, 'Jira CSV export'); assert.equal(r.kind, 'exact');
  assert.deepEqual(titles(r), SIX);
  assert.deepEqual(deps(r), { 'EASY-1': '', 'EASY-2': '', 'EASY-3': '', 'EASY-4': 'EASY-3', 'EASY-5': '', 'EASY-6': 'EASY-4,EASY-5' });
});

test('upload Jira JSON export: keys, statuses and Blocks links', async () => {
  const r = await load('jira-export.json');
  assert.equal(r.format, 'Jira JSON export'); assert.equal(r.kind, 'exact'); assert.equal(r.name, 'Launch');
  assert.deepEqual(r.tasks.map((t) => t.id), ['WEB-1', 'WEB-2', 'WEB-3']);
  assert.deepEqual(deps(r), { 'WEB-1': '', 'WEB-2': 'WEB-1', 'WEB-3': 'WEB-2' });
});

test('upload JSON task list: camelCase keys match (dependsOn)', async () => {
  const r = await load('tasks.json');
  assert.equal(r.format, 'JSON'); assert.equal(r.kind, 'exact'); assert.equal(r.name, 'Website Launch');
  assert.deepEqual(titles(r), LAUNCH);
  assert.deepEqual(deps(r), { 1: '', 2: '', 3: '2', 4: '1', 5: '3,4', 6: '5' });
});

test('upload Microsoft Project XML: tasks, percent complete, predecessors, summary tasks as groups', async () => {
  const r = await load('project.xml');
  assert.equal(r.format, 'Microsoft Project XML'); assert.equal(r.kind, 'exact'); assert.equal(r.name, 'Website Launch');
  assert.deepEqual(titles(r), ['Buy the domain', 'Set up hosting', 'Design the home page', 'Write the launch copy', 'Publish the site']);
  assert.deepEqual(deps(r), { 2: '', 3: '2', 5: '', 6: '5', 7: '3,6' });
  assert.deepEqual(r.tasks.map((t) => t.parent), ['Prepare', 'Prepare', 'Build', 'Build', '']);
  const v = buildUploadView(r.tasks, { name: r.name, now: NOW });
  assert.equal(v.report.issues.find((x) => x.key.endsWith('-2')).statusCategory, 'done');
});

test('upload Microsoft Project .mpp and old Word .doc say clearly that they are not supported', async () => {
  await assert.rejects(load('plan.mpp'), /Microsoft Project \.mpp files cannot be read here.*Save As and pick XML/);
  await assert.rejects(load('notes.doc'), /\.docx/);
});

for (const [f, format] of [['launch.pdf', 'PDF'], ['launch.docx', 'Word (.docx)'], ['launch.txt', 'Text'], ['launch.md', 'Markdown']]) {
  test('upload ' + f + ': best-guess extraction for the CHECK step', async () => {
    const r = await load(f);
    assert.equal(r.format, format); assert.equal(r.kind, 'guess'); assert.equal(r.name, 'Website Launch');
    assert.deepEqual(titles(r), LAUNCH);
    const d = deps(r);
    assert.equal(d['3'], '2', f); assert.equal(d['4'], '1', f); assert.equal(d['5'], '3,4', f);
    assert.match(String(r.tasks[0].status), /done/i);
  });
}

test('upload PDF made from a spreadsheet table is still read as a best guess and goes to the CHECK step', async () => {
  const r = await load('tasks.pdf');
  assert.equal(r.kind, 'guess');
  assert.ok(r.tasks.length >= 5, 'found ' + r.tasks.length);
});

test('upload preview: the same engine builds the release page, and edits in CHECK change the result', async () => {
  const r = await load('launch.pdf');
  const v = buildUploadView(r.tasks, { name: r.name, now: NOW });
  assert.deepEqual(v.tabs.map((t) => t.label), ['Overview', 'Blockers', 'Plan', 'Why this score']);
  assert.equal(v.release.version, 'Website Launch');
  for (const row of v.plan.rows) { assert.ok(row.key && row.summary, row.key); }
  // Removing a task in the CHECK step removes it from the preview.
  const fewer = buildUploadView(r.tasks.slice(0, 5), { name: r.name, now: NOW });
  assert.equal(v.report.total, 6); assert.equal(fewer.report.total, 5);
  // Editing a description in the CHECK step shows up in the preview.
  const edited = buildUploadView(r.tasks.map((t, i) => (i === 0 ? { ...t, title: 'Buy the domain name' } : t)), { name: r.name, now: NOW });
  assert.ok(JSON.stringify(edited).includes('Buy the domain name'));
});

test('upload: the spreadsheet preview matches the Jira CSV export of the same tasks', async () => {
  const a = buildUploadView((await load('tasks.csv')).tasks, { name: 'X', now: NOW });
  const b = buildUploadView((await load('jira-export.csv')).tasks, { name: 'X', now: NOW });
  assert.equal(a.overview.score, b.overview.score);
  const num = (k) => k.replace(/^[A-Z]+-/, '');
  assert.deepEqual(a.plan.moves.map((x) => num(x.key)), b.plan.moves.map((x) => num(x.key)));
  assert.deepEqual(a.plan.moves.map((x) => x.scoreAfter), b.plan.moves.map((x) => x.scoreAfter));
});

test('upload: a "needs first" key from another Jira project becomes an outside item; text that matches nothing never becomes a fake task', async () => {
  const issues = tasksToIssues([{ id: '1', title: 'Ship it', deps: ['LEGAL-7'] }], { name: 'Up', now: NOW });
  assert.equal(issues.length, 2);
  assert.equal(issues[0].fields.issuelinks[0].inwardIssue.key, 'LEGAL-7');
  const none = tasksToIssues([{ id: '1', title: 'Ship it', deps: ['Legal review', 'T002', '1'] }], { name: 'Up', now: NOW });
  assert.equal(none.length, 1);
  assert.equal(none[0].fields.issuelinks.length, 0);
});

test('upload: empty, oversized and unknown files fail with a plain message', async () => {
  await assert.rejects(readUpload('a.csv', new Uint8Array(0)), /empty/);
  await assert.rejects(readUpload('a.csv', new Uint8Array(MAX_UPLOAD_BYTES + 1)), /5 MB/);
  await assert.rejects(readUpload('a.exe', new TextEncoder().encode('MZ....')), /not supported/);
});

test('upload UI: one Upload button with the accepted types and 5 MB next to it, every format goes through CHECK, progress shown, no network', () => {
  const main = readFileSync(new URL('../src/custom-ui/release-page/main.jsx', import.meta.url), 'utf8');
  const up = readFileSync(new URL('../src/custom-ui/release-page/upload.jsx', import.meta.url), 'utf8');
  assert.equal((up.match(/>Upload<\/button>/g) || []).length, 1);
  assert.match(up, /\{SUPPORTED_SHORT\} · up to \{MB\} MB/);
  assert.match(main, /<Panel v=\{shown\} upload=\{upload\} \/>/);
  // v7: an unreadable file shows its message next to Upload (role=alert) and the release stays on screen.
  assert.match(up, /className="upload-error" role="alert"/);
  assert.match(main, /const hide = st && \['check', 'busy'\]\.includes\(st\.stage\)/);
  // v7: reading and scoring run in the background worker, with the page as the fallback.
  assert.match(up, /runJob\('read'/); assert.match(up, /runJob\('score'/);
  assert.ok(!/invoke\(/.test(up), 'upload never calls a resolver');
  assert.ok(!/kind === 'guess'/.test(up), 'CSV, Excel and JSON go through CHECK too');
  assert.match(up, /setState\(\{ stage: 'check'/);
  assert.match(up, /<progress/); assert.match(up, /role="status"/);
  assert.match(up, /disabled=\{!left \|\| check\.problems > 0\}/, 'Approve blocked until fixed');
  assert.match(up, />Add row</);
  assert.match(up, /\/supported\/i\.test\(error\.message\) \? '' :/, 'supported-types line shown once');
  assert.match(up, /checked and approved/);
  for (const f of ['upload.js', 'upload-zip.js', 'upload-sheets.js', 'upload-docs.js']) {
    const s = readFileSync(new URL('../src/engine/' + f, import.meta.url), 'utf8');
    assert.ok(!/\bfetch\(|XMLHttpRequest|https?:\/\//.test(s.replace(/schemas\.microsoft\.com/g, '')), f + ' makes no network calls');
  }
  assert.match(up, /<th>Code<\/th><th>Description<\/th>/);
  assert.match(up, /nothing is written to Jira/);
});
