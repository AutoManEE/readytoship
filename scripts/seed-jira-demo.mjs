#!/usr/bin/env node
// Seeds a Jira Cloud site with a ReadyToShip demo release. Pick one with --scenario:
//   demo     project SHIP, version 2.4.0 (test/fixtures.js, demo/sample-release-report.md)  [default]
//   launch   project LNCH, a test-only mobile app release, tracked start to finish
//   easy     project EASY, 6 issues, a small clean release
//   hard     project HARD, 52 issues, deep chains, cross-release blockers, gaps, open questions
// Scenarios live in test/scenarios.js. Nothing runs against Jira unless you run it without --dry-run.
//
// Usage:
//   npm run seed:demo:dry                      # offline preview, no credentials, no network
//   JIRA_SITE=yoursite.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=*** npm run seed:demo
//
// Options:
//   --scenario NAME    demo (default), launch, easy or hard. --list-scenarios shows them.
//   --dry-run          Print what would be created and exit (no credentials, no network).
//   --shift-dates      Shift the fixture due dates so they keep the same offset from "today"
//                      instead of using the fixture's literal dates (2026-12-10/14/18).
//   --fresh            Create new demo issues even if issues with the same summaries exist.
//   --repair           Fix links in place on an already seeded project: reversed links are deleted and
//                      recreated the right way, missing links are added. Never creates issues.
//                      Also reports duplicate and extra issues. Add --apply to make changes
//                      (without --apply it only reports). Add --delete-duplicates to remove newer
//                      copies of seeder issues (same summary, created by you). Other extras are only listed.
//   --help             Show this help.
//
// Environment:
//   JIRA_SITE          e.g. yoursite.atlassian.net (https:// prefix optional)
//   JIRA_EMAIL         Atlassian account email that owns the API token
//   JIRA_API_TOKEN     API token from https://id.atlassian.com/manage-profile/security/api-tokens
//   JIRA_PROJECT_KEY   optional, default per scenario (the project must already exist)
//   JIRA_VERSION_NAME  optional, default per scenario
//
// Zero dependencies: Node 18+ built-in fetch only. Seeding never deletes anything. --repair --apply deletes only
// reversed links (then recreates them the right way) and, with --delete-duplicates, newer duplicate copies of seeder issues.

import { SCENARIOS, SCENARIO_IDS } from '../test/scenarios.js';
import { adfText, planFrom } from './seed-plan.mjs';
import { linkState, createBlocksBody } from './seed-links.mjs';

const argv = process.argv.slice(2);
const args = new Set(argv);
const flagValue = (name) => {
  const eq = argv.find((a) => a.startsWith(name + '='));
  if (eq) return eq.slice(name.length + 1);
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : null;
};
const DRY = args.has('--dry-run');
const SHIFT = args.has('--shift-dates');
const FRESH = args.has('--fresh');
const REPAIR = args.has('--repair');
const APPLY = args.has('--apply');
const DELETE_DUPES = args.has('--delete-duplicates');

if (args.has('--help') || args.has('-h')) {
  console.log('Usage: node scripts/seed-jira-demo.mjs [--scenario demo|launch|easy|hard] [--dry-run] [--shift-dates] [--fresh]\n       node scripts/seed-jira-demo.mjs --repair [--scenario demo|launch|easy|hard] [--apply] [--delete-duplicates]\nEnv: JIRA_SITE, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT_KEY (default per scenario), JIRA_VERSION_NAME (default per scenario)');
  process.exit(0);
}
if (args.has('--list-scenarios')) {
  for (const id of SCENARIO_IDS) console.log(id.padEnd(8) + SCENARIOS[id].project.padEnd(6) + String(SCENARIOS[id].issues.length).padStart(3) + ' issues  ' + SCENARIOS[id].label);
  process.exit(0);
}

const SCENARIO_ID = (flagValue('--scenario') || 'demo').toLowerCase();
const SCENARIO = SCENARIOS[SCENARIO_ID];
if (!SCENARIO) { console.error('Unknown scenario "' + SCENARIO_ID + '". Choose one of: ' + SCENARIO_IDS.join(', ')); process.exit(2); }

const PROJECT = (process.env.JIRA_PROJECT_KEY || SCENARIO.project).trim().toUpperCase();
const VERSION = (process.env.JIRA_VERSION_NAME || SCENARIO.version).trim();

// ---------- Plan (derived from test/scenarios.js) ----------
const PLAN = planFrom(SCENARIO, { shift: SHIFT });
const EXTERNALS = PLAN.externals;
const RELEASE_ISSUES = PLAN.release;
const SUBTASK_SUMMARIES = { 'SHIP-102': 'Tokenize saved cards', 'SHIP-103': 'Saved card picker UI' };

const toAdf = (lines) => ({
  type: 'doc', version: 1,
  content: (Array.isArray(lines) ? lines : [lines]).map((t) => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] })),
});

// ---------- Dry run ----------
function dryRun() {
  console.log('ReadyToShip demo seeder - DRY RUN (no credentials read for auth, no network calls)\n');
  console.log('Scenario: ' + SCENARIO_ID + ' - ' + SCENARIO.label);
  console.log('Project:  ' + PROJECT + ' (must already exist)');
  for (const v of PLAN.versions) console.log('Version:  create "' + (v === SCENARIO.version ? VERSION : v) + '" if missing  -> POST /rest/api/3/version');
  const all = [...EXTERNALS, ...RELEASE_ISSUES];
  const subs = all.reduce((n, i) => n + (i.subtasks || []).length, 0);
  console.log('Totals:   ' + RELEASE_ISSUES.length + ' release issues, ' + EXTERNALS.length + ' outside blockers, ' + subs + ' subtasks, ' + PLAN.links.length + ' links, ' +
    RELEASE_ISSUES.filter((i) => !i.assignToMe).length + ' unassigned\n');
  console.log('Issues to create (POST /rest/api/3/issue):');
  for (const it of all) {
    console.log('  [' + it.fixtureKey + '] ' + it.type.padEnd(5) + ' | ' + it.priority.padEnd(7) + ' | ' + it.status.padEnd(11) + ' | ' +
      (it.assignToMe ? 'assignee: you' : 'UNASSIGNED') + ' | ' + (it.inRelease ? 'fixVersion ' + VERSION : it.otherVersion ? 'fixVersion ' + it.otherVersion + ' (other release)' : 'no fixVersion (blocker only)') +
      (it.duedate ? ' | due ' + it.duedate : '') + ' | ' + it.summary);
    console.log('        description: ' + JSON.stringify(it.description.join(' / ')));
    if (it.labels && it.labels.length) console.log('        labels: ' + it.labels.join(', '));
    for (const s of it.subtasks || []) {
      console.log('        subtask [' + s.fixtureKey + '] ' + (s.summary || SUBTASK_SUMMARIES[s.fixtureKey] || 'Subtask') + ' -> ' + s.status);
    }
  }
  console.log('\nTransitions (POST /rest/api/3/issue/{key}/transitions):');
  for (const it of all) {
    if (it.reopen) console.log('  [' + it.fixtureKey + '] To Do -> In Progress -> Done -> In Progress   (creates the reopen changelog entry)');
    else if (it.status !== 'To Do') console.log('  [' + it.fixtureKey + '] To Do -> ' + it.status);
    for (const s of it.subtasks || []) console.log('  [' + s.fixtureKey + '] To Do -> ' + s.status);
  }
  console.log('\nIssue link (POST /rest/api/3/issueLink):');
  for (const l of PLAN.links) console.log('  Blocks: [' + l.blocker + '] blocks [' + l.blocked + ']   (inwardIssue=' + l.blocker + ', outwardIssue=' + l.blocked + ')');
  console.log('\nComments (POST /rest/api/3/issue/{key}/comment):');
  for (const it of RELEASE_ISSUES) for (const c of it.comments) console.log('  [' + it.fixtureKey + '] (' + c.author + ' in fixture) ' + JSON.stringify(c.text));
  console.log('\nREST limitations (cannot be reproduced through the Jira Cloud REST API):');
  console.log('  - Issue keys: Jira assigns keys; they only match the fixture keys if the project counter happens to line up.');
  console.log('  - "updated" timestamps cannot be backdated, so staleness ("No activity for 15 days") will not show right after seeding.');
  console.log('  - Comment "created" dates cannot be backdated, so an unanswered question only flags after 2 days (unansweredQuestionDays).');
  console.log('  - Comment authors and assignees are the API token owner, not the names in the fixture (cosmetic only).');
  console.log('\nTip: seed at least 2 days before recording so the unanswered-question findings appear.');
  if (SCENARIO_ID === 'demo') console.log('Tip: the status bar (14% / 43% / 14% / 29%) and priorities (1 SHIP-140, 2 SHIP-103, 3 SHIP-101) match on day 1; the 53/100 score needs the stale + unanswered findings, which appear with time.');
  else console.log('Tip: the status bar and priorities match the fixtures on day 1; the exact score needs the stale + unanswered findings, which appear with time. Run "npm run demo" for the offline numbers.');
}

// ---------- Live run ----------
function need(name) {
  const v = (process.env[name] || '').trim();
  if (!v) { console.error('Missing environment variable ' + name + '. Run with --dry-run to preview without credentials.'); process.exit(2); }
  return v;
}

async function main() {
  const site = need('JIRA_SITE').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const email = need('JIRA_EMAIL');
  const token = need('JIRA_API_TOKEN');
  const base = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(need('JIRA_SITE').replace(/\/$/, '')) ? need('JIRA_SITE').replace(/\/$/, '') : 'https://' + site;
  const auth = 'Basic ' + Buffer.from(email + ':' + token).toString('base64');
  const warnings = [];

  async function api(method, path, body) {
    let res;
    for (let attempt = 0; ; attempt += 1) {
      res = await fetch(base + path, {
        method,
        headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status !== 429 || attempt >= 4) break;
      await new Promise((ok) => setTimeout(ok, (Number(res.headers.get('retry-after')) || 2 * (attempt + 1)) * 1000));
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const detail = json ? JSON.stringify(json.errors || json.errorMessages || json) : text.slice(0, 300);
      const err = new Error(method + ' ' + path + ' -> HTTP ' + res.status + ': ' + detail);
      err.status = res.status;
      throw err;
    }
    return json;
  }

  const me = await api('GET', '/rest/api/3/myself');
  console.log('Connected to ' + base + ' as ' + me.displayName);

  let project;
  try { project = await api('GET', '/rest/api/3/project/' + encodeURIComponent(PROJECT)); }
  catch (e) {
    if (e.status === 404) throw new Error('Project ' + PROJECT + ' not found on ' + site + '. Create it in Jira first (or set JIRA_PROJECT_KEY).');
    throw e;
  }
  console.log('Project ' + project.key + ' (' + project.name + ', ' + (project.style || 'unknown') + ')');

  // Version
  const versions = await api('GET', '/rest/api/3/project/' + encodeURIComponent(PROJECT) + '/versions');
  async function ensureVersion(name) {
    const have = versions.find((v) => v.name === name);
    if (have) { console.log('Version "' + name + '" already exists (id ' + have.id + ')'); return have; }
    const made = await api('POST', '/rest/api/3/version', { name, projectId: Number(project.id), description: 'ReadyToShip demo release' });
    versions.push(made);
    console.log('Created version "' + name + '" (id ' + made.id + ')');
    return made;
  }
  const version = REPAIR ? null : await ensureVersion(VERSION);
  const otherVersions = {};
  if (!REPAIR) for (const name of PLAN.versions) if (name !== SCENARIO.version) otherVersions[name] = await ensureVersion(name);

  // Issue types + priorities available in this project
  const meta = REPAIR ? {} : await api('GET', '/rest/api/3/issue/createmeta/' + encodeURIComponent(PROJECT) + '/issuetypes?maxResults=100');
  const types = meta.issueTypes || meta.values || [];
  const pickType = (wanted, subtask = false) => {
    const byName = types.find((t) => !t.subtask === !subtask && t.name.toLowerCase() === wanted.toLowerCase());
    if (byName) return byName;
    const fallback = types.find((t) => Boolean(t.subtask) === subtask && (subtask || !/epic/i.test(t.name)));
    if (!fallback) throw new Error('No ' + (subtask ? 'subtask' : 'standard') + ' issue type available in ' + PROJECT);
    warnings.push('Issue type "' + wanted + '" not found; using "' + fallback.name + '".');
    return fallback;
  };

  const jqlQuote = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  async function findExisting(summary) {
    if (FRESH) return null;
    const r = await api('POST', '/rest/api/3/search/jql', { jql: 'project = ' + jqlQuote(PROJECT) + ' AND summary ~ ' + jqlQuote(summary) + ' ORDER BY created ASC', fields: ['summary'], maxResults: 20 });
    return (r.issues || []).find((i) => i.fields.summary === summary) || null;
  }

  const created = {}; // fixtureKey -> real key

  async function setAssignee(key, assignToMe) {
    try { await api('PUT', '/rest/api/3/issue/' + key + '/assignee', { accountId: assignToMe ? me.accountId : null }); }
    catch (e) {
      if (!assignToMe) {
        try { await api('PUT', '/rest/api/3/issue/' + key + '/assignee', { accountId: '-1' }); return; } catch { /* fallthrough */ }
      }
      warnings.push('Could not ' + (assignToMe ? 'assign' : 'unassign') + ' ' + key + ': ' + e.message);
    }
  }

  async function statusOf(key) {
    const r = await api('GET', '/rest/api/3/issue/' + key + '?fields=status');
    return r.fields.status;
  }

  async function moveTo(key, targetName, targetCategory) {
    const cur = await statusOf(key);
    if (cur.name.toLowerCase() === targetName.toLowerCase()) return true;
    const { transitions } = await api('GET', '/rest/api/3/issue/' + key + '/transitions');
    let t = transitions.find((x) => x.to?.name?.toLowerCase() === targetName.toLowerCase());
    if (!t && targetCategory) t = transitions.find((x) => x.to?.statusCategory?.key === targetCategory);
    if (!t) return false;
    await api('POST', '/rest/api/3/issue/' + key + '/transitions', { transition: { id: t.id } });
    return true;
  }

  async function moveToViaProgress(key, targetName, targetCategory) {
    if (await moveTo(key, targetName, targetCategory)) return;
    await moveTo(key, 'In Progress', 'indeterminate');
    if (!(await moveTo(key, targetName, targetCategory))) warnings.push('No transition to "' + targetName + '" found for ' + key + '; set it manually.');
  }

  async function createIssue(it, { parentKey = null, subtask = false } = {}) {
    const existing = parentKey ? null : await findExisting(it.summary);
    if (existing) { console.log('Reusing existing ' + existing.key + ' for [' + it.fixtureKey + '] ' + it.summary); return { key: existing.key, reused: true }; }
    const type = pickType(subtask ? 'Sub-task' : it.type, subtask);
    const fields = {
      project: { key: PROJECT },
      issuetype: { id: type.id },
      summary: it.summary,
      description: toAdf(it.description || []),
    };
    if (parentKey) fields.parent = { key: parentKey };
    if (it.inRelease) fields.fixVersions = [{ id: version.id }];
    else if (it.otherVersion && otherVersions[it.otherVersion]) fields.fixVersions = [{ id: otherVersions[it.otherVersion].id }];
    if (it.duedate) fields.duedate = it.duedate;
    if (it.priority) fields.priority = { name: it.priority };
    if (it.labels && it.labels.length) fields.labels = it.labels;
    let res;
    try { res = await api('POST', '/rest/api/3/issue', { fields }); }
    catch (e) {
      // Some screens/priorities reject optional fields; retry without them.
      if (e.status === 400 && /priority|duedate|fixVersions/i.test(e.message)) {
        const retry = { ...fields };
        for (const k of ['priority', 'duedate', 'fixVersions']) if (e.message.includes(k)) delete retry[k];
        warnings.push('Create for [' + it.fixtureKey + '] retried without a rejected field: ' + e.message.slice(0, 160));
        res = await api('POST', '/rest/api/3/issue', { fields: retry });
        if (it.inRelease && !retry.fixVersions) await api('PUT', '/rest/api/3/issue/' + res.key, { fields: { fixVersions: [{ id: version.id }] } }).catch(() => {});
      } else throw e;
    }
    console.log('Created ' + res.key + ' for [' + it.fixtureKey + '] ' + it.summary);
    return { key: res.key, reused: false };
  }


  const linksOf = async (key) => (await api('GET', '/rest/api/3/issue/' + key + '?fields=issuelinks')).fields.issuelinks || [];

  // Makes "blockedKey is blocked by blockerKey" true. Returns a log line.
  async function ensureLink(blockerKey, blockedKey, write) {
    let st = linkState(await linksOf(blockedKey), blockerKey);
    const label = blockedKey + ' is blocked by ' + blockerKey;
    if (st.state === 'correct') {
      let extra = '';
      if (st.reversed.length && write) { for (const l of st.reversed) await api('DELETE', '/rest/api/3/issueLink/' + l.id); extra = ' (removed ' + st.reversed.length + ' reversed duplicate)'; }
      else if (st.reversed.length) extra = ' (also has a reversed duplicate)';
      return 'Link OK: ' + label + extra;
    }
    if (!write) return (st.state === 'reversed' ? 'Would fix reversed link: ' : 'Would add missing link: ') + label;
    for (const l of st.reversed) await api('DELETE', '/rest/api/3/issueLink/' + l.id);
    await api('POST', '/rest/api/3/issueLink', createBlocksBody(blockerKey, blockedKey));
    st = linkState(await linksOf(blockedKey), blockerKey);
    if (st.state !== 'correct') {
      warnings.push('Link still wrong after writing ' + label + ' (read back: ' + st.state + '). Check it in Jira.');
      return 'Link NOT verified: ' + label;
    }
    return (st.reversed.length ? 'Fixed reversed link: ' : 'Linked: ') + label + ' (verified)';
  }

  async function allProjectIssues() {
    const out = [];
    let nextPageToken;
    for (;;) {
      const body = { jql: 'project = ' + jqlQuote(PROJECT) + ' ORDER BY created ASC', fields: ['summary', 'created', 'creator', 'reporter', 'issuetype', 'parent', 'issuelinks'], maxResults: 100 };
      if (nextPageToken) body.nextPageToken = nextPageToken;
      const r = await api('POST', '/rest/api/3/search/jql', body);
      out.push(...(r.issues || []));
      nextPageToken = r.nextPageToken;
      if (!nextPageToken || r.isLast || !(r.issues || []).length) break;
    }
    return out;
  }

  async function repair() {
    console.log('Repair mode (' + (APPLY ? 'APPLY changes' : 'report only; add --apply to change links') + '), scenario ' + SCENARIO_ID + ', project ' + PROJECT);
    const issues = await allProjectIssues();
    const idNum = (k) => Number(String(k).split('-').pop()) || 0;
    issues.sort((a, b) => String(a.fields.created || '').localeCompare(String(b.fields.created || '')) || idNum(a.key) - idNum(b.key));
    const all = [...EXTERNALS, ...RELEASE_ISSUES];
    const planned = new Map(); // summary -> fixtureKey
    for (const it of all) planned.set(it.summary, it.fixtureKey);
    for (const it of all) for (const sub of it.subtasks || []) planned.set(sub.summary || SUBTASK_SUMMARIES[sub.fixtureKey] || it.summary + ' subtask', sub.fixtureKey);
    const bySummary = new Map();
    for (const i of issues) { const k = i.fields.summary; if (!bySummary.has(k)) bySummary.set(k, []); bySummary.get(k).push(i); }
    const created = {};
    const missing = [];
    for (const [summary, fk] of planned) {
      const hits = bySummary.get(summary) || [];
      if (!hits.length) { missing.push(fk + ' "' + summary + '"'); continue; }
      created[fk] = hits[0].key; // oldest copy
    }
    console.log('Project has ' + issues.length + ' issue(s); plan expects ' + planned.size + '.');
    if (missing.length) { console.log('Missing seeder issues (' + missing.length + '):'); for (const m of missing) console.log('  ' + m); }

    // Links
    let counts = { ok: 0, reversed: 0, missing: 0, fixed: 0, added: 0, failed: 0 };
    for (const l of PLAN.links) {
      const bk = created[l.blocker], dk = created[l.blocked];
      if (!bk || !dk) { warnings.push('Skipped link [' + l.blocker + '] -> [' + l.blocked + ']: issue missing.'); continue; }
      const before = linkState(await linksOf(dk), bk).state;
      if (before === 'correct') counts.ok += 1; else if (before === 'reversed') counts.reversed += 1; else counts.missing += 1;
      const line = await ensureLink(bk, dk, APPLY);
      if (APPLY && before !== 'correct') { if (/NOT verified/.test(line)) counts.failed += 1; else if (before === 'reversed') counts.fixed += 1; else counts.added += 1; }
      if (before !== 'correct' || /duplicate/.test(line)) console.log('  ' + line);
    }
    console.log('Links: ' + PLAN.links.length + ' planned; ' + counts.ok + ' correct, ' + counts.reversed + ' reversed, ' + counts.missing + ' missing' +
      (APPLY ? '; fixed ' + counts.fixed + ', added ' + counts.added + ', failed ' + counts.failed : ''));

    // Duplicates and extras
    const dupes = [];
    for (const [summary, hits] of bySummary) if (planned.has(summary) && hits.length > 1) for (const h of hits.slice(1)) dupes.push({ issue: h, of: hits[0].key });
    const extras = issues.filter((i) => !planned.has(i.fields.summary));
    const mine = (i) => (i.fields.creator?.accountId || i.fields.reporter?.accountId) === me.accountId;
    console.log('Duplicate seeder issues: ' + dupes.length);
    for (const d of dupes) console.log('  ' + d.issue.key + ' duplicates ' + d.of + ' "' + d.issue.fields.summary + '"' + (mine(d.issue) ? '' : ' (created by someone else; never deleted)'));
    console.log('Other issues not in the plan: ' + extras.length + ' (only listed, never deleted)');
    for (const e of extras) console.log('  ' + e.key + ' "' + e.fields.summary + '" created ' + (e.fields.created || '?') + ' by ' + (e.fields.creator?.displayName || e.fields.reporter?.displayName || '?'));
    if (DELETE_DUPES) {
      for (const d of dupes) {
        if (!mine(d.issue)) continue;
        if (!APPLY) { console.log('  Would delete duplicate ' + d.issue.key); continue; }
        await api('DELETE', '/rest/api/3/issue/' + d.issue.key + '?deleteSubtasks=true');
        console.log('  Deleted duplicate ' + d.issue.key);
      }
    } else if (dupes.length) console.log('Add --delete-duplicates (with --apply) to delete the newer duplicate copies.');
    if (warnings.length) { console.log('\nWarnings:'); for (const w of warnings) console.log('  - ' + w); }
    console.log('Repair done.');
  }

  if (REPAIR) return repair();

  // 1. Outside blockers first, then release issues in fixture order.
  for (const it of [...EXTERNALS, ...RELEASE_ISSUES]) {
    const { key, reused } = await createIssue(it);
    created[it.fixtureKey] = key;
    if (reused) continue;
    await setAssignee(key, it.assignToMe);
    if (it.reopen) {
      await moveToViaProgress(key, 'Done', 'done');
      await moveToViaProgress(key, 'In Progress', 'indeterminate');
      console.log('  ' + key + ': moved To Do -> Done -> In Progress (reopen)');
    } else if (it.status !== 'To Do') {
      await moveToViaProgress(key, it.status, it.status === 'Done' ? 'done' : 'indeterminate');
      console.log('  ' + key + ': moved to ' + it.status);
    }
    for (const s of it.subtasks || []) {
      const sub = await createIssue({ fixtureKey: s.fixtureKey, summary: s.summary || SUBTASK_SUMMARIES[s.fixtureKey] || it.summary + ' subtask', type: 'Subtask', assignToMe: true, inRelease: false, description: [] }, { parentKey: key, subtask: true });
      created[s.fixtureKey] = sub.key;
      // Subtasks can inherit the parent's fix version; keep them out of the release search only if inherited? Subtasks are not returned by
      // fixVersion search unless they carry the version, so clear it to be safe.
      await api('PUT', '/rest/api/3/issue/' + sub.key, { fields: { fixVersions: [] } }).catch(() => {});
      if (s.status !== 'To Do') await moveToViaProgress(sub.key, s.status, s.status === 'Done' ? 'done' : 'indeterminate');
      console.log('  subtask ' + sub.key + ' -> ' + s.status);
    }
  }

  // 2. Blocker links. On create the blocker goes in inwardIssue (see scripts/seed-links.mjs).
  //    Reversed links left by earlier seeds are deleted and recreated the right way.
  for (const it of RELEASE_ISSUES) {
    for (const b of it.blockedBy) {
      const blockerKey = created[b];
      const blockedKey = created[it.fixtureKey];
      if (!blockerKey || !blockedKey) { warnings.push('Skipped link [' + b + '] -> [' + it.fixtureKey + ']: issue not mapped.'); continue; }
      const r = await ensureLink(blockerKey, blockedKey, true);
      console.log(r);
    }
  }

  // 3. Comments (posted last so they are the latest comment on each issue).
  for (const it of RELEASE_ISSUES) {
    const key = created[it.fixtureKey];
    const existing = await api('GET', '/rest/api/3/issue/' + key + '/comment');
    const have = new Set((existing.comments || []).map((c) => adfText(c.body).trim()));
    for (const c of it.comments) {
      if (have.has(c.text.trim())) { console.log('Comment already on ' + key + ': ' + JSON.stringify(c.text)); continue; }
      await api('POST', '/rest/api/3/issue/' + key + '/comment', { body: toAdf(c.text) });
      console.log('Commented on ' + key + ': ' + JSON.stringify(c.text));
    }
  }

  console.log('\nKey mapping (fixture -> your site):');
  for (const [fk, rk] of Object.entries(created)) console.log('  ' + fk + ' -> ' + rk + '  ' + base + '/browse/' + rk);
  if (warnings.length) { console.log('\nWarnings:'); for (const w of warnings) console.log('  - ' + w); }
  console.log('\nNote: Jira sets "updated" and comment dates to now, so SHIP-105 stale (15 days) and its unanswered question (>= 2 days old)');
  console.log('will not flag immediately. Seed at least 2 days before recording; staleness needs 7+ days without edits.');
  console.log('Done. Open Project ' + PROJECT + ' > ReadyToShip > ' + VERSION + '.');
}

if (DRY) dryRun();
else main().catch((e) => { console.error('Seed failed: ' + e.message); process.exit(1); });
