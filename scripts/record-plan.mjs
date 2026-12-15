// The shot list for the ReadyToShip demo video. Used by scripts/record-demo.mjs.
// Times are seconds into the video. The whole video stays under 5:00.
export const VIDEO_LIMIT_SECONDS = 300;

// The release page has four tabs: Overview, Blockers, Plan, Why this score.
// The shot names below come from the older layout; they only name the captured files.
const walk = (name) => [{ name: name + '-1-overview', do: [] }, { name: name + '-2-still-needs', do: [{ next: true }] }, { name: name + '-3-could-change', do: [{ next: true }] },
  { name: name + '-4-deliverables', do: [{ next: true }] }, { name: name + '-5-tasks', do: [{ next: true }] }, { name: name + '-6-decisions', do: [{ next: true }] },
  { name: name + '-7-what-if', do: [{ next: true }] }];

export const SEGMENTS = [
  { id: 'intro', scenario: 'launch', start: 0, end: 20, title: 'Problem and promise', shots: [{ name: 'launch-1-overview', do: [] }] },
  { id: 'launch', scenario: 'launch', start: 20, end: 115, title: 'Launch: a mobile app release, start to finish',
    shots: walk('launch') },
  { id: 'easy', scenario: 'easy', start: 115, end: 145, title: 'Easy: small release, Ready in two moves',
    shots: [{ name: 'easy-1-overview', do: [] }, { name: 'easy-2-what-if', do: [{ step: 7 }] }] },
  { id: 'hard', scenario: 'hard', start: 145, end: 205, title: 'Hard: 52 issues, deep chains, still instant',
    shots: [{ name: 'hard-1-overview', do: [] }, { name: 'hard-2-still-needs', do: [{ step: 2 }] }, { name: 'hard-3-could-change', do: [{ step: 3 }] },
      { name: 'hard-5-tasks', do: [{ step: 5 }] }, { name: 'hard-7-what-if', do: [{ step: 7 }] }] },
  { id: 'agents', scenario: 'launch', start: 205, end: 245, title: 'Rovo agent and MCP tools', shots: [], manual: true },
  { id: 'close', scenario: 'launch', start: 245, end: 265, title: 'Close', shots: [] },
];

export const SCENARIO_RELEASES = { launch: '2.0.0', easy: '1.0.0', hard: '5.0.0' };
export const SCENARIO_PROJECTS = { launch: 'LNCH', easy: 'EASY', hard: 'HARD' };

export function checkPlan(segments = SEGMENTS) {
  const problems = [];
  let t = 0;
  for (const s of segments) {
    if (s.start !== t) problems.push(s.id + ' starts at ' + s.start + ', expected ' + t);
    if (s.end <= s.start) problems.push(s.id + ' has no length');
    t = s.end;
  }
  if (t >= VIDEO_LIMIT_SECONDS) problems.push('total ' + t + 's is not under ' + VIDEO_LIMIT_SECONDS + 's');
  return { ok: problems.length === 0, problems, total: t };
}

export const mmss = (n) => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
