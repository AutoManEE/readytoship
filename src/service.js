import { assessIssue, assessRelease } from './engine/assess.js';
import { withBestOrder } from './engine/order.js';
import { goNoGoBriefMarkdown, issueReportText, planText, releaseReportMarkdown, simulationText } from './engine/format.js';
import { getRules } from './engine/rules.js';
import { APP_NAME } from './config.js';
import { simulateRelease } from './engine/simulate.js';
import { bestPath, readyPlanFromBest } from './engine/bestpath.js';
import { buildGraph, linksFor } from './engine/graph.js';

// Business logic shared by the UI resolvers, the Rovo actions and the MCP tools. Everything is read-only.
export function createService(jira, { now = () => Date.now() } = {}) {
  async function release(projectKey, version, { preset = null } = {}) {
    if (!projectKey || !version) throw new Error('Both a project key and a fix version are required.');
    const rules = getRules(preset);
    const found = await jira.searchReleaseIssues(projectKey, String(version).trim());
    // Sub-tasks of release issues are part of the release even without a fix version: fetch the ones the search missed.
    const have = new Set(found.map((i) => i.key));
    const missing = [...new Set(found.flatMap((i) => (i?.fields?.subtasks || []).map((s) => s.key)))].filter((k) => k && !have.has(k));
    let extra = [];
    if (missing.length && typeof jira.getIssuesByKeys === 'function') {
      try { extra = await jira.getIssuesByKeys(missing); } catch { extra = []; /* the parent's copy of each sub-task is used instead */ }
    }
    const issues = [...found, ...extra.filter((i) => i && i.key && !have.has(i.key))];
    // One order everywhere: ranks follow the best path for this strictness.
    const report = withBestOrder(assessRelease(issues, { now: now(), rules, projectKey, version: String(version).trim() }), { preset: rules.id });
    return { report, markdown: releaseReportMarkdown(report) };
  }
  return {
    async issue(issueKey, { preset = null } = {}) {
      if (!issueKey) throw new Error('An issue key is required, for example SHIP-42.');
      const issue = await jira.getIssue(issueKey);
      const rules = getRules(preset);
      let assessment = assessIssue(issue, { now: now(), rules });
      // Prerequisites, deliverables and rank come from the issue's release (best effort; the panel still works without it).
      const version = issue?.fields?.fixVersions?.[0]?.name;
      const projectKey = issue?.fields?.project?.key || String(issueKey).split('-')[0];
      const g = buildGraph([issue]);
      assessment = { ...assessment, ...linksFor(g, issue.key, version || null), rank: null };
      if (version && assessment.statusCategory !== 'done') {
        try {
          const { report } = await release(projectKey, version, { preset });
          const mine = report.issues.find((a) => a.key === issue.key);
          if (mine) assessment = { ...assessment, prerequisites: mine.prerequisites, deliverables: mine.deliverables, rank: mine.rank, rankOf: report.priorities.length };
        } catch { /* keep single-issue view */ }
      }
      return { assessment, text: issueReportText(assessment) };
    },
    release,
    async simulate(projectKey, version, scenario, { preset = null } = {}) {
      const { report } = await release(projectKey, version, { preset });
      const sim = simulateRelease(report, scenario, { preset });
      return { sim, text: simulationText(sim) };
    },
    // The plan and the brief use the page's best path, cut where the release becomes Ready, so every answer agrees.
    async plan(projectKey, version, { preset = null, target = null } = {}) {
      const { report } = await release(projectKey, version, { preset });
      const goal = Math.max(1, Math.min(100, Number(target) || getRules(preset).verdicts.ready));
      const plan = readyPlanFromBest(bestPath(report, { preset }), goal);
      return { report, plan, text: planText(plan) };
    },
    async brief(projectKey, version, { preset = null } = {}) {
      const { report } = await release(projectKey, version, { preset });
      const plan = readyPlanFromBest(bestPath(report, { preset }), getRules(preset).verdicts.ready);
      return { report, plan, markdown: goNoGoBriefMarkdown(report, plan) };
    },
    versions(projectKey) {
      if (!projectKey) throw new Error('Open ' + APP_NAME + ' from a Jira project.');
      return jira.listUnreleasedVersions(projectKey);
    },
  };
}

// Rovo passes inputs plus a context object; fall back to the page the user is on.
export function resolveIssueKey(payload = {}) {
  const k = payload.issueKey || payload.context?.jira?.issueKey;
  return typeof k === 'string' ? k.trim().toUpperCase() : k != null ? String(k) : null;
}
export function resolveProjectKey(payload = {}) {
  const k = payload.projectKey || payload.context?.jira?.projectKey;
  return k ? String(k).trim().toUpperCase() : null;
}
