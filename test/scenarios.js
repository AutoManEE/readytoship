// Test scenarios: the public example releases plus one test-only release with generic release tasks.
import { NOW, build, SCENARIOS as PUBLIC } from '../src/demo/scenarios.js';

export { NOW, build };
const user = (id, name) => ({ accountId: id, displayName: name });
// ---------- Launch: a test-only release about shipping a mobile app ----------
const MAYA = user('u-maya', 'Maya Torres');
const BOT = user('u-robin', 'Robin Hale');
const LN = (n) => 'LNCH-' + n;
const launchSpecs = [
  { k: LN(1), s: 'Build the app shell with sign-in', t: 'Story', p: 'Highest', st: 'done', who: MAYA, upd: '2026-12-13T10:00:00Z' },
  { k: LN(2), s: 'Add offline mode for saved lists', t: 'Story', p: 'High', st: 'done', who: MAYA, upd: '2026-12-13T10:00:00Z' },
  { k: LN(3), s: 'Add push notifications for reminders', t: 'Story', p: 'High', st: 'done', who: MAYA, upd: '2026-12-13T10:00:00Z' },
  { k: LN(4), s: 'Tests and checks pass', st: 'done', who: MAYA, upd: '2026-12-13T10:00:00Z' },
  { k: LN(5), s: 'Create the app icons', st: 'done', who: BOT, upd: '2026-12-13T10:00:00Z' },
  { k: LN(6), s: 'Write the release notes', st: 'prog', p: 'High', who: MAYA, due: '2026-12-17', upd: '2026-12-13T12:00:00Z' },
  { k: LN(7), s: 'Write the setup guide for new users', p: 'High', st: 'open', who: MAYA, due: '2026-12-17', by: [LN(1)] },
  { k: LN(8), s: 'Write the app store listing text', p: 'High', st: 'open', who: MAYA, due: '2026-12-17', by: [LN(2), LN(3)] },
  { k: LN(9), s: 'Set up crash reporting', p: 'High', st: 'open', who: MAYA, due: '2026-12-14',
    c: [[MAYA, '2026-12-13T12:00:00Z', 'Decision: crash reports stay anonymous and are off until the user agrees.']] },
  { k: LN(10), s: 'Create the app signing certificate', p: 'High', st: 'done', who: MAYA, due: '2026-12-14', upd: '2026-12-13T18:00:00Z' },
  { k: LN(11), s: 'Finish the release build and install it on test devices', t: 'Story', p: 'Highest', st: 'open', who: MAYA, due: '2026-12-15', by: [LN(10), LN(4)] },
  { k: LN(12), s: 'Load the sample data for testing', st: 'open', who: BOT, due: '2026-12-16', by: [LN(11)] },
  { k: LN(13), s: 'Prepare the download page', p: 'High', st: 'open', who: MAYA, due: '2026-12-16', by: [LN(11)],
    c: [[MAYA, '2026-12-10T12:00:00Z', 'Does the download page need a QR code, or is the link enough?']] },
  { k: LN(14), s: 'Write the support instructions', p: 'High', st: 'open', who: MAYA, due: '2026-12-17', by: [LN(13), LN(12)], ac: false },
  { k: LN(15), s: 'Capture 2-3 real screenshots', st: 'open', who: BOT, due: '2026-12-17', by: [LN(12)] },
  { k: LN(16), s: 'Record the walkthrough video (under 5 minutes, with captions)', t: 'Story', p: 'Highest', st: 'open', who: BOT, due: '2026-12-18', by: [LN(12), LN(14), LN(6)],
    acText: 'under 5:00, English, with captions.' },
  { k: LN(17), s: 'Maya reviews the video', p: 'High', st: 'open', who: MAYA, due: '2026-12-19', by: [LN(16)] },
  { k: LN(18), s: 'Upload the video to the website', p: 'High', st: 'open', who: MAYA, due: '2026-12-19', by: [LN(17)] },
  { k: LN(19), s: 'Check the listing text and screenshots', st: 'open', who: MAYA, due: '2026-12-20', by: [LN(18), LN(6), LN(8)] },
  { k: LN(20), s: 'Fill in the app store submission form', t: 'Story', p: 'Highest', st: 'open', who: MAYA, due: '2026-12-20', by: [LN(9), LN(13), LN(14), LN(15), LN(18), LN(6), LN(7), LN(8)] },
  { k: LN(21), s: 'Release to the app store by Dec 21', t: 'Story', p: 'Highest', st: 'open', who: MAYA, due: '2026-12-21', by: [LN(19), LN(20)],
    c: [[MAYA, '2026-12-13T12:00:00Z', 'Decision: our internal target is Dec 21. Store review can take until Dec 22.']] },
];

const launchIssues = build(launchSpecs.map((x) => ({ ...x, p: 'Highest', labels: ['must-ship'] })), { version: '2.0.0' });

export const SCENARIOS = {
  demo: PUBLIC.demo,
  launch: { label: 'Launch: a test-only release', project: 'LNCH', version: '2.0.0', issues: launchIssues, now: NOW, externals: {} },
  easy: PUBLIC.easy,
  hard: PUBLIC.hard,
};
export const SCENARIO_IDS = Object.keys(SCENARIOS);
