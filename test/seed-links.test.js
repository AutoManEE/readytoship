import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { linkState, createBlocksBody } from '../scripts/seed-links.mjs';
import { SCENARIOS } from './scenarios.js';
import { planFrom } from '../scripts/seed-plan.mjs';

const run = promisify(execFile);
const T = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };

// A tiny fake Jira Cloud. Link storage follows what the live seeds showed on Dec 13, 2026:
// the issue sent as outwardIssue ends up as the blocked side.
function fakeJira(project, seedIssues, links) {
  const issues = seedIssues.map((i) => ({ ...i, links: [] }));
  let nextId = 1000;
  const addLink = (blocker, blocked) => {
    const id = String(nextId++);
    issues.find((i) => i.key === blocked).links.push({ id, type: T, inwardIssue: { key: blocker } });
    issues.find((i) => i.key === blocker).links.push({ id, type: T, outwardIssue: { key: blocked } });
  };
  for (const [b, d] of links) addLink(b, d);
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://x');
      const json = body ? JSON.parse(body) : null;
      calls.push(req.method + ' ' + url.pathname);
      const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(obj === undefined ? '' : JSON.stringify(obj)); };
      if (url.pathname === '/rest/api/3/myself') return send(200, { accountId: 'me', displayName: 'Me' });
      if (url.pathname === '/rest/api/3/project/' + project) return send(200, { id: '1', key: project, name: project });
      if (url.pathname.endsWith('/versions')) return send(200, []);
      if (url.pathname === '/rest/api/3/search/jql') return send(200, { issues: issues.map((i) => ({ key: i.key, fields: { summary: i.summary, created: i.created, creator: { accountId: i.creator || 'me', displayName: 'Me' } } })), isLast: true });
      let m = url.pathname.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/);
      if (m && req.method === 'GET') {
        const it = issues.find((i) => i.key === m[1]);
        return it ? send(200, { key: it.key, fields: { issuelinks: it.links, status: { name: 'To Do' } } }) : send(404, {});
      }
      if (m && req.method === 'DELETE') {
        const k = m[1];
        const gone = issues.find((i) => i.key === k);
        for (const i of issues) i.links = i.links.filter((l) => l.inwardIssue?.key !== k && l.outwardIssue?.key !== k);
        issues.splice(issues.indexOf(gone), 1);
        return send(204);
      }
      if (url.pathname === '/rest/api/3/issueLink' && req.method === 'POST') {
        addLink(json.inwardIssue.key, json.outwardIssue.key); // outwardIssue = blocked side (live behavior)
        return send(201);
      }
      m = url.pathname.match(/^\/rest\/api\/3\/issueLink\/(\d+)$/);
      if (m && req.method === 'DELETE') { for (const i of issues) i.links = i.links.filter((l) => l.id !== m[1]); return send(204); }
      if (url.pathname === '/rest/api/3/issue' && req.method === 'POST') { calls.push('CREATED ISSUE'); return send(201, { key: project + '-999' }); }
      return send(400, { error: 'unexpected ' + req.method + ' ' + url.pathname });
    });
  });
  return { server, issues, calls };
}

async function withServer(fake, fn) {
  await new Promise((ok) => fake.server.listen(0, '127.0.0.1', ok));
  const port = fake.server.address().port;
  try { return await fn('http://127.0.0.1:' + port); } finally { fake.server.close(); }
}

const seed = (site, args) => run('node', ['scripts/seed-jira-demo.mjs', ...args], { env: { ...process.env, NODE_NO_WARNINGS: '1', JIRA_SITE: site, JIRA_EMAIL: 'e', JIRA_API_TOKEN: 't' } });

// Direction of every planned link as the fake site stores it now.
function states(fake, scenarioId, keyOf) {
  const plan = planFrom(SCENARIOS[scenarioId]);
  return plan.links.map((l) => linkState(fake.issues.find((i) => i.key === keyOf(l.blocked)).links, keyOf(l.blocker)).state);
}

test('link helpers read Jira the same way the engine does', () => {
  assert.equal(linkState([{ type: T, inwardIssue: { key: 'A-1' } }], 'A-1').state, 'correct');
  assert.equal(linkState([{ type: T, outwardIssue: { key: 'A-1' } }], 'A-1').state, 'reversed');
  assert.equal(linkState([], 'A-1').state, 'missing');
  assert.deepEqual(createBlocksBody('A-1', 'A-2'), { type: { name: 'Blocks' }, inwardIssue: { key: 'A-1' }, outwardIssue: { key: 'A-2' } });
});

test('repair: report only changes nothing; --apply fixes reversed links in place without creating issues', async () => {
  const sc = SCENARIOS.launch;
  const plan = planFrom(sc);
  const seeded = sc.issues.map((i, n) => ({ key: i.key, summary: i.fields.summary, created: '2026-12-13T19:3' + (n % 10) + ':00.000+0000' }));
  seeded.push({ key: 'LNCH-22', summary: seeded[3].summary, created: '2026-12-13T19:40:00.000+0000' });
  seeded.push({ key: 'LNCH-23', summary: 'Sample task from the project template', created: '2026-12-13T19:00:00.000+0000' });
  // Links as the old seeder left them: reversed.
  const fake = fakeJira('LNCH', seeded, plan.links.map((l) => [l.blocked, l.blocker]));
  await withServer(fake, async (site) => {
    const report = await seed(site, ['--scenario', 'launch', '--repair']);
    assert.match(report.stdout, /Project has 23 issue\(s\); plan expects 21\./);
    assert.match(report.stdout, new RegExp('Links: ' + plan.links.length + ' planned; 0 correct, ' + plan.links.length + ' reversed, 0 missing'));
    assert.match(report.stdout, /Duplicate seeder issues: 1/);
    assert.match(report.stdout, /LNCH-22 duplicates LNCH-4/);
    assert.match(report.stdout, /Other issues not in the plan: 1/);
    assert.match(report.stdout, /LNCH-23 "Sample task from the project template"/);
    assert.ok(states(fake, 'launch', (k) => k).every((s) => s === 'reversed'), 'report mode writes nothing');
    assert.ok(!fake.calls.some((c) => /DELETE|POST \/rest\/api\/3\/issueLink$|CREATED/.test(c)));

    const applied = await seed(site, ['--scenario', 'launch', '--repair', '--apply']);
    assert.match(applied.stdout, new RegExp('fixed ' + plan.links.length));
    assert.ok(states(fake, 'launch', (k) => k).every((s) => s === 'correct'));
    assert.ok(!fake.calls.includes('CREATED ISSUE'));
    assert.equal(fake.issues.length, 23, 'no issue deleted without --delete-duplicates');

    const again = await seed(site, ['--scenario', 'launch', '--repair', '--apply']);
    assert.match(again.stdout, new RegExp('Links: ' + plan.links.length + ' planned; ' + plan.links.length + ' correct, 0 reversed, 0 missing'));

    const del = await seed(site, ['--scenario', 'launch', '--repair', '--apply', '--delete-duplicates']);
    assert.match(del.stdout, /Deleted duplicate LNCH-22/);
    assert.ok(!fake.issues.some((i) => i.key === 'LNCH-22'));
    assert.ok(fake.issues.some((i) => i.key === 'LNCH-23'), 'issues outside the plan are never deleted');
  });
});
