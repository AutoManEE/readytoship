#!/usr/bin/env node
// Captures ReadyToShip screens (and optionally a screen video) from a LIVE Jira site with Playwright.
// Nothing here runs until YOU run it. No credentials are stored in any file.
//
//   node scripts/record-demo.mjs --plan                       # print the shot list and timings (no browser, no network)
//   node scripts/record-demo.mjs login                        # opens a browser; sign in yourself; saves a session file OUTSIDE the repo
//   node scripts/record-demo.mjs capture [--video] [--only launch|easy|hard]
//
// Supplied at run time (environment):
//   GLG_SITE_URL   https://yoursite.atlassian.net
//   GLG_APP_PATH   the path of the ReadyToShip project page, copied from the browser address bar after installing the app,
//                  with the project key replaced by {KEY}   e.g. /jira/software/projects/{KEY}/apps/<app-id>/<env-id>
//   GLG_AUTH_FILE  where the signed-in session is kept (default ~/.golivegauge/auth.json; never inside the repo)
//   GLG_OUT_DIR    output folder (default ./recordings/<date>; git-ignored)
//
// One-time setup: npm install --no-save playwright && npx playwright install chromium
import { mkdirSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { SEGMENTS, SCENARIO_PROJECTS, SCENARIO_RELEASES, checkPlan, mmss } from './record-plan.mjs';

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const mode = flag('--plan') ? 'plan' : argv[0];

function printPlan() {
  const c = checkPlan();
  console.log('ReadyToShip demo video plan (' + mmss(c.total) + ' total, limit 5:00)' + (c.ok ? '' : '  PROBLEMS: ' + c.problems.join('; ')) + '\n');
  for (const s of SEGMENTS) {
    console.log(mmss(s.start) + '-' + mmss(s.end) + '  ' + s.title + (s.manual ? '  [manual: Rovo chat and MCP client]' : ''));
    for (const shot of s.shots) console.log('        ' + shot.name + '  ' + (shot.do.map((a) => (a.next ? 'Next step' : a.step ? 'step ' + a.step : 'click "' + a.click + '"')).join(' > ') || '(opening screen)'));
  }
  console.log('\nScenarios: ' + Object.entries(SCENARIO_PROJECTS).map(([k, v]) => k + ' = project ' + v + ', release "' + SCENARIO_RELEASES[k] + '"').join('; '));
}

const need = (name) => { const v = (process.env[name] || '').trim(); if (!v) { console.error('Missing environment variable ' + name + '. See the header of this script.'); process.exit(2); } return v; };
const authFile = () => process.env.GLG_AUTH_FILE || path.join(homedir(), '.golivegauge', 'auth.json');
const siteUrl = () => { const u = need('GLG_SITE_URL').replace(/\/+$/, ''); if (!/^https:\/\//.test(u)) { console.error('GLG_SITE_URL must start with https://'); process.exit(2); } return u; };

async function loadPlaywright() {
  try { return await import('playwright'); }
  catch { console.error('Playwright is not installed. Run: npm install --no-save playwright && npx playwright install chromium'); process.exit(2); }
}

async function login() {
  const site = siteUrl();
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(site);
  console.log('Sign in in the browser window (including any code prompt). When your Jira home page shows, come back here and press Enter.');
  await new Promise((ok) => process.stdin.once('data', ok));
  mkdirSync(path.dirname(authFile()), { recursive: true });
  await ctx.storageState({ path: authFile() });
  console.log('Saved session to ' + authFile() + ' (keep it private; delete it when done).');
  await browser.close();
  process.exit(0);
}

// The app renders inside a frame; find the one that has the step buttons.
async function appFrame(page, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    for (const f of page.frames()) {
      if (await f.getByRole('button', { name: /^(✓\s*)?1\s+Overview/i }).count().catch(() => 0)) return f;
    }
    await page.waitForTimeout(500);
  }
  throw new Error('ReadyToShip did not appear. Check GLG_APP_PATH and that the app is installed.');
}

async function capture() {
  const { chromium } = await loadPlaywright();
  if (!existsSync(authFile())) { console.error('No session at ' + authFile() + '. Run "login" first.'); process.exit(2); }
  const base = siteUrl(); const appPath = need('GLG_APP_PATH');
  if (!appPath.includes('{KEY}')) { console.error('GLG_APP_PATH must contain {KEY}.'); process.exit(2); }
  const out = process.env.GLG_OUT_DIR || path.join('recordings', new Date().toISOString().slice(0, 10));
  const only = value('--only');
  const browser = await chromium.launch({ headless: false });
  const ctx = await browser.newContext({ storageState: authFile(), viewport: { width: 1920, height: 1080 }, ...(flag('--video') ? { recordVideo: { dir: out, size: { width: 1920, height: 1080 } } } : {}) });
  const page = await ctx.newPage();
  for (const seg of SEGMENTS.filter((s) => s.shots.length && (!only || s.scenario === only))) {
    const dir = path.join(out, seg.id); mkdirSync(dir, { recursive: true });
    await page.goto(base + appPath.replace('{KEY}', SCENARIO_PROJECTS[seg.scenario]));
    let f = await appFrame(page);
    const release = f.getByLabel('Release');
    if (await release.count()) await release.first().selectOption(SCENARIO_RELEASES[seg.scenario]);
    let n = 0;
    for (const shot of seg.shots) {
      for (const a of shot.do) {
        f = await appFrame(page);
        if (a.next) await f.getByRole('button', { name: /^Next step/i }).click();
        else if (a.step) await f.getByRole('button', { name: new RegExp('^(✓\\s*)?' + a.step + '\\s', 'i') }).click();
        else if (a.click) await f.getByRole('button', { name: a.click, exact: true }).first().click();
        await page.waitForTimeout(900);
      }
      n += 1;
      const file = path.join(dir, String(n).padStart(2, '0') + '-' + shot.name + '.png');
      await page.screenshot({ path: file });
      console.log('saved ' + file);
    }
  }
  await ctx.close(); await browser.close();
  console.log('Done. Review everything in ' + out + ' before anything is published.');
}

if (mode === 'plan') printPlan();
else if (mode === 'login') login().catch((e) => { console.error(e.message); process.exit(1); });
else if (mode === 'capture') capture().catch((e) => { console.error(e.message); process.exit(1); });
else { console.log('Usage: node scripts/record-demo.mjs --plan | login | capture [--video] [--only launch|easy|hard]'); process.exit(mode ? 2 : 0); }
