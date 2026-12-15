// Example releases for the preview page, the seeder and the tests. Made-up teams and tasks only.
//   demo  the 2.4.0 release
//   easy  a small, clean release that reaches Ready quickly
//   hard  a big, messy release: 52 issues, deep chains, cross-release blockers, gaps, open questions
import { NOW, issues as DEMO_ISSUES, subtaskIssues as DEMO_SUBTASKS } from '../../test/fixtures.js';

export { NOW };
const st = (name, key) => ({ name, statusCategory: { key } });
const STATUS = { open: st('To Do', 'new'), prog: st('In Progress', 'indeterminate'), done: st('Done', 'done') };
const BLOCKS = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
const doc = (...paras) => ({ type: 'doc', version: 1, content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const user = (id, name) => ({ accountId: id, displayName: name });

/** Build Jira-shaped issues from short specs. by = keys of blockers; externals = blockers that live outside the release. */
export function build(specs, { version, externals = {} } = {}) {
  const byKey = Object.fromEntries(specs.map((x) => [x.k, x]));
  const info = (key) => {
    if (byKey[key]) return { summary: byKey[key].s, status: STATUS[byKey[key].st] };
    const e = externals[key];
    if (!e) throw new Error('Unknown blocker ' + key);
    return { summary: e.summary, status: STATUS[e.st] };
  };
  return specs.map((x) => ({
    key: x.k,
    fields: {
      summary: x.s, status: STATUS[x.st], issuetype: { name: x.t || 'Task' }, priority: { name: x.p || 'Medium' }, assignee: x.who || null,
      fixVersions: [{ name: version }], updated: x.upd || '2026-12-12T12:00:00Z', created: x.cre || '2026-12-06T10:00:00Z', duedate: x.due || undefined,
      description: x.ac === false ? doc(x.d || 'Details to come.') : doc(x.d || x.s + '.', 'Acceptance criteria: ' + (x.acText || 'it works and is checked.')),
      issuelinks: (x.by || []).map((b) => ({ type: BLOCKS, inwardIssue: { key: b, fields: info(b) } })),
      subtasks: [],
      comment: { comments: (x.c || []).map(([who, at, text]) => ({ author: who, created: at, body: doc(text) })) },
      labels: x.labels || [],
    },
    changelog: { histories: x.reopen ? [{ created: '2026-12-05T10:00:00Z', items: [{ field: 'status', fromString: 'Done', toString: 'In Progress' }] }] : [] },
  }));
}

// ---------- Easy: small and clean ----------
const ANA = user('u-ana', 'Ana Ruiz');
const BEN = user('u-ben', 'Ben Cole');
const E = (n) => 'EASY-' + n;
const easySpecs = [
  { k: E(1), s: 'Add dark mode toggle', t: 'Story', p: 'High', st: 'done', who: ANA, upd: '2026-12-11T12:00:00Z' },
  { k: E(2), s: 'Fix typo on login screen', t: 'Bug', p: 'Low', st: 'done', who: BEN, upd: '2026-12-10T12:00:00Z' },
  { k: E(3), s: 'Update onboarding copy', st: 'prog', who: BEN, due: '2026-12-17', upd: '2026-12-13T09:00:00Z',
    c: [[ANA, '2026-12-12T10:00:00Z', 'Decision: keep the onboarding to three screens.']] },
  { k: E(4), s: 'Export settings to a file', t: 'Story', p: 'High', st: 'prog', who: ANA, due: '2026-12-18', by: [E(1)], upd: '2026-12-13T09:00:00Z' },
  { k: E(5), s: 'Add help link to the footer', st: 'open', who: BEN, due: '2026-12-18', by: [E(3)] },
  { k: E(6), s: 'Write release notes', st: 'open', who: ANA, due: '2026-12-19', by: [E(4)] },
];

// ---------- Hard: big and messy ----------
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const H_EXTERNALS = {
  'PLAT-12': { summary: 'Upgrade the identity provider', st: 'open', version: '6.0.0', priority: 'High' },
  'PLAT-31': { summary: 'Sign the payment gateway contract', st: 'prog', version: '5.1.0', priority: 'High' },
  'PLAT-44': { summary: 'Add search cluster capacity', st: 'open', version: '5.1.0', priority: 'Medium' },
  'PLAT-57': { summary: 'Stand up the push notification service', st: 'open', version: '6.0.0', priority: 'High' },
  'PLAT-63': { summary: 'Get data warehouse access', st: 'open', version: '5.1.0', priority: 'Medium' },
};
function hardSpecs() {
  const rnd = mulberry32(2026);
  const people = [ANA, BEN, user('u-cy', 'Cy Park'), user('u-di', 'Di Moreno')];
  const areas = ['Auth', 'Billing', 'Search', 'Mobile', 'Reports', 'Alerts', 'Admin', 'Import'];
  const stages = ['Design', 'API', 'Data', 'UI', 'QA', 'Docs'];
  const odds = { Design: [0.6, 0.3], API: [0.2, 0.4], Data: [0.2, 0.4], UI: [0, 0.25], QA: [0, 0.1], Docs: [0, 0.1] }; // [done, in progress]
  const key = (a, g) => 'HARD-' + (101 + areas.indexOf(a) * 10 + stages.indexOf(g));
  const need = {
    Design: () => [], API: (a) => [key(a, 'Design')], Data: (a) => [key(a, 'Design')], UI: (a) => [key(a, 'API')],
    QA: (a) => [key(a, 'UI'), key(a, 'Data')], Docs: (a) => [key(a, 'UI')],
  };
  const cross = {
    [key('Billing', 'API')]: [key('Auth', 'API')], [key('Search', 'API')]: [key('Auth', 'API')], [key('Mobile', 'UI')]: [key('Auth', 'API'), key('Billing', 'UI')],
    [key('Reports', 'Data')]: [key('Import', 'Data')], [key('Alerts', 'API')]: [key('Reports', 'API')], [key('Admin', 'API')]: [key('Auth', 'API'), key('Billing', 'API')],
    [key('Import', 'API')]: [key('Auth', 'Design')],
  };
  const ext = {
    [key('Auth', 'Design')]: ['PLAT-12'], [key('Billing', 'Design')]: ['PLAT-31'], [key('Search', 'Data')]: ['PLAT-44'],
    [key('Mobile', 'API')]: ['PLAT-57'], [key('Alerts', 'UI')]: ['PLAT-57'], [key('Import', 'Data')]: ['PLAT-63'], [key('Reports', 'Data')]: ['PLAT-63'],
  };
  const questions = ['Which currencies must we support?', 'Is offline mode in scope?', 'Who signs off on the copy?', 'Do we keep the old export format?', 'Should this ship behind a flag?', 'What is the limit per account?'];
  const specs = [];
  for (const a of areas) for (const g of stages) {
    const k = key(a, g); const [pd, pp] = odds[g]; const r = rnd();
    const stt = r < pd ? 'done' : r < pd + pp ? 'prog' : 'open';
    const who = stt !== 'done' && rnd() < 0.2 ? null : people[Math.floor(rnd() * people.length)];
    const noAc = stt !== 'done' && rnd() < 0.28;
    const day = 8 + Math.floor(rnd() * 22);
    const c = [];
    if (stt !== 'done' && rnd() < 0.18) c.push([people[Math.floor(rnd() * 4)], '2026-12-0' + (2 + Math.floor(rnd() * 4)) + 'T10:00:00Z', questions[Math.floor(rnd() * questions.length)]]);
    else if (rnd() < 0.1) c.push([people[0], '2026-12-05T10:00:00Z', 'Decision: ' + a + ' ' + g.toLowerCase() + ' follows the shared pattern.']);
    specs.push({
      k, s: a + ': ' + (g === 'API' ? 'build the API' : g === 'Data' ? 'migrate the data' : g === 'UI' ? 'build the screens' : g === 'QA' ? 'test end to end' : g === 'Docs' ? 'write the docs' : 'design'),
      t: g === 'QA' ? 'Task' : 'Story', p: ['Highest', 'High', 'Medium', 'Low'][Math.floor(rnd() * 4)], st: stt, who: stt === 'done' ? people[0] : who, ac: noAc ? false : undefined,
      due: rnd() < 0.55 ? '2026-12-' + String(day).padStart(2, '0') : undefined, reopen: stt === 'prog' && rnd() < 0.08,
      upd: rnd() < 0.2 ? '2026-11-20T12:00:00Z' : '2026-12-1' + (1 + Math.floor(rnd() * 3)) + 'T12:00:00Z', c,
      by: [...need[g](a), ...(cross[k] || []), ...(ext[k] || [])],
    });
  }
  const docsKeys = areas.map((a) => key(a, 'Docs'));
  const qaKeys = areas.map((a) => key(a, 'QA'));
  specs.push(
    { k: 'HARD-181', s: 'Load test the full release', t: 'Task', p: 'Highest', st: 'open', who: people[2], by: qaKeys, due: '2026-12-26' },
    { k: 'HARD-182', s: 'Security review', t: 'Task', p: 'Highest', st: 'open', who: null, by: [key('Auth', 'API'), key('Admin', 'API'), key('Billing', 'API')], due: '2026-12-22', ac: false },
    { k: 'HARD-183', s: 'Write the release notes', t: 'Task', p: 'Medium', st: 'open', who: people[1], by: docsKeys },
    { k: 'HARD-184', s: 'Plan the rollback', t: 'Task', p: 'High', st: 'open', who: people[3], by: ['HARD-181'],
      c: [[people[3], '2026-12-04T10:00:00Z', 'Can we roll back the data migration?']] },
  );
  return specs;
}

const easyIssues = build(easySpecs, { version: '1.0.0' });
const hardIssues = build(hardSpecs(), { version: '5.0.0', externals: H_EXTERNALS });

export const SCENARIOS = {
  // subtasks: what the live app fetches next to the release search (sub-tasks of release issues usually have no fix version).
  demo: { label: 'Demo release (2.4.0)', project: 'SHIP', version: '2.4.0', issues: DEMO_ISSUES, subtasks: DEMO_SUBTASKS, now: NOW, externals: {} },
  easy: { label: 'Easy: small and clean', project: 'EASY', version: '1.0.0', issues: easyIssues, now: NOW, externals: {} },
  hard: { label: 'Hard: big and messy', project: 'HARD', version: '5.0.0', issues: hardIssues, now: NOW, externals: H_EXTERNALS },
};
export const SCENARIO_IDS = Object.keys(SCENARIOS);
