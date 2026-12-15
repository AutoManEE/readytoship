import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createJiraClient, ISSUE_FIELDS } from '../src/jira.js';
import { createService, resolveIssueKey, resolveProjectKey } from '../src/service.js';
import { NOW, issues } from './fixtures.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });

test('getIssue requests changelog and the needed fields with an encoded key', async () => {
  const calls = [];
  const jira = createJiraClient(async (path, init) => { calls.push({ path, init }); return ok(issues[0]); });
  await jira.getIssue('SHIP-101');
  assert.equal(calls[0].path, '/rest/api/3/issue/SHIP-101?expand=changelog&fields=' + ISSUE_FIELDS.join(','));
  await jira.getIssue('../evil');
  assert.ok(calls[1].path.startsWith('/rest/api/3/issue/..%2Fevil?'));
});

test('release search uses enhanced JQL search, escapes input and follows nextPageToken', async () => {
  const bodies = [];
  const pages = [{ issues: issues.slice(0, 3), nextPageToken: 'p2' }, { issues: issues.slice(3) }];
  const jira = createJiraClient(async (path, init) => { assert.equal(path, '/rest/api/3/search/jql'); assert.equal(init.method, 'POST'); bodies.push(JSON.parse(init.body)); return ok(pages[bodies.length - 1]); });
  const got = await jira.searchReleaseIssues('SHIP', '2.4.0 "beta"');
  assert.equal(got.length, issues.length);
  assert.equal(bodies[0].jql, 'project = "SHIP" AND fixVersion = "2.4.0 \\"beta\\"" ORDER BY priority DESC');
  assert.equal(bodies[0].expand, 'changelog');
  assert.equal(bodies[1].nextPageToken, 'p2');
});

test('unreleased versions are filtered', async () => {
  const jira = createJiraClient(async () => ok([{ id: '1', name: '2.3.0', released: true }, { id: '2', name: '2.4.0', released: false, releaseDate: '2026-12-20' }, { id: '3', name: 'old', archived: true }]));
  assert.deepEqual(await jira.listUnreleasedVersions('SHIP'), [{ id: '2', name: '2.4.0', releaseDate: '2026-12-20' }]);
});

test('HTTP errors surface a readable message', async () => {
  const jira = createJiraClient(async () => ({ ok: false, status: 404, text: async () => 'Issue does not exist' }));
  await assert.rejects(() => jira.getIssue('NOPE-1'), /404.*Issue does not exist/);
});

test('service wires the client to the engine end to end', async () => {
  const fake = {
    getIssue: async (k) => issues.find((i) => i.key === k),
    searchReleaseIssues: async () => issues,
    listUnreleasedVersions: async () => [{ name: '2.4.0' }],
  };
  const svc = createService(fake, { now: () => NOW });
  const one = await svc.issue('SHIP-105');
  assert.equal(one.assessment.verdict.key, 'hold');
  assert.match(one.text, /SHIP-105/);
  const rel = await svc.release('SHIP', '2.4.0');
  assert.equal(rel.report.blockers.length, 2);
  assert.match(rel.markdown, /\*\*Not yet: 59%\. Unblock 2 tasks to ship with caveats\.\*\*/);
  await assert.rejects(() => svc.issue(''), /issue key is required/);
  await assert.rejects(() => svc.release('SHIP'), /fix version/);
});

test('Rovo payload helpers fall back to the page context', () => {
  assert.equal(resolveIssueKey({ issueKey: ' ship-7 ' }), 'SHIP-7');
  assert.equal(resolveIssueKey({ context: { jira: { issueKey: 'SHIP-9' } } }), 'SHIP-9');
  assert.equal(resolveIssueKey({}), null);
  assert.equal(resolveProjectKey({ context: { jira: { projectKey: 'ship' } } }), 'SHIP');
  assert.equal(resolveProjectKey({}), null);
});


test('Jira client retries 429 using Retry-After, then succeeds', async () => {
  const waits = [];
  let n = 0;
  const jira = createJiraClient(async () => (++n < 3 ? { ok: false, status: 429, headers: { get: () => '2' }, text: async () => 'slow down' } : ok(issues[0])),
    { sleep: async (ms) => { waits.push(ms); } });
  const got = await jira.getIssue('SHIP-101');
  assert.equal(got.key, 'SHIP-101');
  assert.deepEqual(waits, [2000, 2000]);
});

test('Jira client backs off exponentially without Retry-After and gives up after the retry budget', async () => {
  const waits = [];
  const jira = createJiraClient(async () => ({ ok: false, status: 503, text: async () => 'down' }), { retries: 2, baseDelayMs: 100, sleep: async (ms) => { waits.push(ms); } });
  await assert.rejects(() => jira.getIssue('SHIP-1'), /503/);
  assert.deepEqual(waits, [100, 200]);
});

test('Jira client does not retry permission errors and explains them', async () => {
  let n = 0;
  const jira = createJiraClient(async () => { n += 1; return { ok: false, status: 403, text: async () => 'Forbidden' }; }, { sleep: async () => {} });
  await assert.rejects(() => jira.getIssue('SHIP-1'), /403.*permission/);
  assert.equal(n, 1);
});

test('release search de-duplicates issues and stops on a repeated page token', async () => {
  let calls = 0;
  const jira = createJiraClient(async () => { calls += 1; return ok({ issues: issues.slice(0, 2), nextPageToken: 'same' }); });
  const got = await jira.searchReleaseIssues('SHIP', '2.4.0');
  assert.equal(got.length, 2);
  assert.equal(calls, 2);
});

test('release search respects the max cap', async () => {
  let i = 0;
  const jira = createJiraClient(async () => ok({ issues: Array.from({ length: 100 }, () => ({ key: 'K-' + (i += 1), fields: {} })), nextPageToken: 't' + i }));
  assert.equal((await jira.searchReleaseIssues('SHIP', '1', { max: 250 })).length, 250);
});

test('versions are sorted soonest first with undated last', async () => {
  const jira = createJiraClient(async () => ok([{ id: '1', name: 'later' }, { id: '2', name: '3.0', releaseDate: '2027-02-01' }, { id: '3', name: '2.4.0', releaseDate: '2026-12-20' }]));
  assert.deepEqual((await jira.listUnreleasedVersions('SHIP')).map((v) => v.name), ['2.4.0', '3.0', 'later']);
});

test('service: presets, simulate, plan, brief and rules are wired end to end', async () => {
  const fake = { getIssue: async (k) => issues.find((x) => x.key === k), searchReleaseIssues: async () => issues, listUnreleasedVersions: async () => [] };
  const svc = createService(fake, { now: () => NOW });
  assert.equal((await svc.release('SHIP', ' 2.4.0 ')).report.version, '2.4.0');
  assert.ok((await svc.release('SHIP', '2.4.0', { preset: 'strict' })).report.score < 59);
  assert.equal((await svc.issue('SHIP-101', { preset: 'strict' })).assessment.score, 100 - 35 - 8);
  const sim = await svc.simulate('SHIP', '2.4.0', { descope: 'SHIP-105', resolveBlockers: 'SHIP-140', complete: 'SHIP-106' });
  assert.equal(sim.sim.after.score, 74);
  assert.match(sim.text, /^What-if: 59% -> 74% \(\+15\)\. Not yet: 74%\. Unblock 1 task to ship with caveats\./);
  assert.match(sim.text, /Nothing changed in Jira/);
  const panel = (await svc.issue('SHIP-108')).assessment;
  assert.equal(panel.state, 'pending');
  assert.equal(panel.rank, 6); // best path: SHIP-140, SHIP-103, SHIP-101, SHIP-105, SHIP-106, SHIP-108
  assert.deepEqual(panel.prerequisites.map((p) => p.key), ['SHIP-101', 'SHIP-140']);
  assert.match((await svc.issue('SHIP-108')).text, /Waits on: SHIP-101, SHIP-140/);
  const plan = await svc.plan('SHIP', '2.4.0', { target: 70 });
  assert.equal(plan.plan.target, 70);
  assert.ok(plan.plan.reached);
  const brief = await svc.brief('SHIP', '2.4.0');
  assert.match(brief.markdown, /Go\/No-Go: SHIP 2\.4\.0/);
  assert.match(brief.markdown, /\*\*Not yet: 59%\. Unblock 2 tasks to ship with caveats\.\*\*/);
  // The brief's path is the same best path the page shows: SHIP-103 (sub-task) before its parent SHIP-101.
  assert.match(brief.markdown, /1\. Resolve SHIP-140 -> \*\*65\*\*\n2\. Finish SHIP-103 -> \*\*68\*\*\n3\. Finish SHIP-101 -> \*\*73\*\*/);
  assert.throws(() => svc.versions(undefined), /from a Jira project/);
  await assert.rejects(() => svc.simulate('SHIP', '', {}), /fix version/);
});
