import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { SEGMENTS, SCENARIO_PROJECTS, SCENARIO_RELEASES, checkPlan } from '../scripts/record-plan.mjs';
import { SCENARIOS } from './scenarios.js';

test('video plan: continuous and under 5 minutes', () => {
  const c = checkPlan();
  assert.deepEqual(c.problems, []);
  assert.ok(c.total < 300);
  assert.deepEqual(SEGMENTS.filter((s) => s.scenario && s.shots.length).map((s) => s.scenario), ['launch', 'launch', 'easy', 'hard']);
});

test('video plan matches the seed scenarios', () => {
  for (const [id, project] of Object.entries(SCENARIO_PROJECTS)) {
    assert.equal(SCENARIOS[id].project, project);
    assert.equal(SCENARIOS[id].version, SCENARIO_RELEASES[id]);
  }
});

test('recorder: prints the plan offline, refuses to run without run-time settings, keeps no credentials', () => {
  const env = { ...process.env, NODE_NO_WARNINGS: '1', GLG_SITE_URL: '', GLG_APP_PATH: '' };
  const plan = spawnSync('node', ['scripts/record-demo.mjs', '--plan'], { encoding: 'utf8', env });
  assert.equal(plan.status, 0);
  assert.match(plan.stdout, /under|limit 5:00/);
  assert.match(plan.stdout, /launch-1-overview/);
  const login = spawnSync('node', ['scripts/record-demo.mjs', 'login'], { encoding: 'utf8', env });
  assert.equal(login.status, 2);
  assert.match(login.stderr, /GLG_SITE_URL|Playwright/);
  const src = readFileSync('scripts/record-demo.mjs', 'utf8');
  assert.doesNotMatch(src, /password|api[_-]?token\s*=|Bearer /i);
  assert.match(readFileSync('.gitignore', 'utf8'), /recordings\//);
});

test('video plan walks the seven chevron steps on the launch release and ends on What-If', () => {
  const launch = SEGMENTS.find((x) => x.id === 'launch');
  assert.deepEqual(launch.shots.map((x) => x.name), ['launch-1-overview', 'launch-2-still-needs', 'launch-3-could-change', 'launch-4-deliverables', 'launch-5-tasks', 'launch-6-decisions', 'launch-7-what-if']);
  assert.equal(launch.shots.filter((x) => x.do.some((a) => a.next)).length, 6);
  const steps = SEGMENTS.flatMap((x) => x.shots.flatMap((y) => y.do.filter((a) => a.step).map((a) => a.step)));
  assert.ok(steps.length && steps.every((n) => n >= 2 && n <= 7));
  assert.ok(!/Best plan|Best path'|Reset/.test(readFileSync('scripts/record-plan.mjs', 'utf8')));
});
