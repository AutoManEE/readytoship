import Resolver from '@forge/resolver';
import api, { assumeTrustedRoute } from '@forge/api';
import { createJiraClient } from './jira.js';
import { createService } from './service.js';
import { createActions } from './actions.js';
import { createReleaseResolvers } from './release-resolvers.js';

// Every call runs as the current user, so ReadyToShip only sees what that user is allowed to see.
// Paths are built in jira.js with encodeURIComponent on every user-supplied segment. ReadyToShip never writes to Jira.
const jira = createJiraClient((path, init) => api.asUser().requestJira(assumeTrustedRoute(path), init));
const service = createService(jira);

// ---- Resolvers: issue panel (UI Kit) and release page (Custom UI) ----
const resolver = new Resolver();
const releasePage = createReleaseResolvers(service);

resolver.define('getIssueAssessment', async ({ payload, context }) => {
  const key = context?.extension?.issue?.key;
  return (await service.issue(key, { preset: payload?.preset })).assessment;
});

resolver.define('getVersions', releasePage.getVersions);

// The release page: everything it shows, built by the engine for one release and strictness.
resolver.define('getReleaseView', releasePage.getReleaseView);

export const handler = resolver.getDefinitions();

// ---- Rovo actions (also exposed as MCP tools through rovo:mcp) ----
// The bodies live in actions.js, built on the same view the release page draws (one scoring and verdict module).
const actions = createActions(service);
const safe = (fn) => async (payload) => {
  try {
    return await fn(payload || {});
  } catch (err) {
    return 'ReadyToShip could not complete that request: ' + (err?.message || String(err));
  }
};

export const assessIssueAction = safe(actions.assessIssue);
export const assessReleaseAction = safe(actions.assessRelease);
export const findBlockersAction = safe(actions.findBlockers);
export const decisionLogAction = safe(actions.decisionLog);
export const simulateReleaseAction = safe(actions.simulateRelease);
export const planPathAction = safe(actions.planPath);
export const goNoGoBriefAction = safe(actions.goNoGoBrief);
