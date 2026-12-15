// Offline stand-in for @forge/bridge, used only by the preview build (npm run preview:ui) and the screenshots.
// invoke() runs the real release resolvers on the seed scenarios, so the page shows real engine output.
import { assessRelease } from '../engine/assess.js';
import { getRules } from '../engine/rules.js';
import { createReleaseResolvers } from '../release-resolvers.js';
import { SCENARIOS, SCENARIO_IDS } from '../demo/scenarios.js';

// The demo release comes first, so the preview opens on it.
const IDS = ['demo', 'easy', 'hard'].filter((id) => SCENARIO_IDS.includes(id));
const LABEL = { demo: 'Demo release', easy: 'Small release', hard: 'Big release' };
const service = {
  versions: () => IDS.map((id) => ({ id, name: SCENARIOS[id].version, label: LABEL[id] + ' (' + SCENARIOS[id].version + ')', releaseDate: null })),
  release: async (projectKey, version, { preset = null } = {}) => {
    const id = IDS.find((x) => SCENARIOS[x].version === version) || IDS[0];
    const sc = SCENARIOS[id];
    // Like the live service: the release search plus the sub-tasks of its issues.
    return { report: assessRelease([...sc.issues, ...(sc.subtasks || [])], { now: sc.now, rules: getRules(preset), projectKey: sc.project, version: sc.version }) };
  },
};
const resolvers = createReleaseResolvers(service);
export async function invoke(name, payload) {
  const fn = resolvers[name];
  if (!fn) throw new Error('No resolver ' + name);
  return JSON.parse(JSON.stringify(await fn({ payload, context: { extension: { project: { key: 'SHIP' } } } })));
}
// Jira sets the page theme; the preview sets it on <html> the same way, following the device's light or dark setting.
const deviceMode = () => (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
export const view = {
  getContext: async () => ({ extension: { project: { key: 'SHIP' } } }),
  theme: { enable: async () => { const el = document.documentElement; if (!el.getAttribute('data-color-mode')) el.setAttribute('data-color-mode', deviceMode()); el.setAttribute('data-theme', 'dark:dark light:light'); } },
};
