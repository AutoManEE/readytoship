// Rovo agent actions, also served as the MCP tools (manifest rovo:mcp lists the same action keys, so each MCP tool runs
// the same function). Every answer is read from buildReleaseView, the exact object the release page draws, and from the
// shared readiness module, so the page, the chat, the agent and the MCP tools always say the same thing.
import { buildReleaseView } from './engine/view.js';
import { verdictFor, whatIf, whatIfFinish } from './engine/readiness.js';
import { getRules } from './engine/rules.js';
import { stateText } from './engine/status.js';
import { simulationText } from './engine/format.js';
import { resolveIssueKey, resolveProjectKey } from './service.js';

const list = (x) => (Array.isArray(x) ? x : String(x || '').split(/[\s,;]+/)).map((s) => String(s).trim().toUpperCase()).filter(Boolean);

/** The release facts every tool shares, straight from the page's view. */
export function releaseFacts(view) {
  const o = view.overview;
  return {
    project: view.release.project, version: view.release.version, strictness: view.release.presetLabel,
    score: o.score, verdict: o.line.text, done: o.done, total: o.total,
    status: o.split5.map((s) => ({ status: s.label, percent: s.pct, tasks: s.count })),
    doFirst: o.topTasks.map((t) => ({ order: t.order, key: t.key, summary: t.summary, status: t.status, why: t.why, ...(t.subtaskOf ? { subtaskOf: t.subtaskOf } : {}) })),
  };
}

/** @param {any} service createService(jira) */
export function createActions(service) {
  const presetOf = (payload) => getRules(payload.preset).id;
  const viewOf = async (payload) => {
    const preset = presetOf(payload);
    const { report, markdown } = await service.release(resolveProjectKey(payload), payload.version, { preset });
    return { report, markdown, view: buildReleaseView(report, { preset }), preset };
  };
  return {
    async assessIssue(payload) {
      const { assessment, text } = await service.issue(resolveIssueKey(payload), { preset: presetOf(payload) });
      return {
        summary: text, status: stateText(assessment), doFirstOrder: assessment.rank ?? null, score: assessment.score, verdict: assessment.verdict.label,
        ...(assessment.subtaskOf ? { subtaskOf: assessment.subtaskOf } : {}),
        waitsOn: (assessment.prerequisites || []).map((p) => p.key), holdsUp: (assessment.deliverables || []).filter((d) => d.kind !== 'release').map((d) => d.key),
        findings: assessment.findings.map((f) => ({ finding: f.title, detail: f.detail, points: -f.penalty, next: f.action })),
      };
    },
    async assessRelease(payload) {
      const { view, markdown } = await viewOf(payload);
      const b = view.blockers;
      return {
        report: markdown, ...releaseFacts(view),
        blocked: b.blocked.map((x) => ({ key: x.key, waitsOn: x.waitsOn.map((w) => w.key) })),
        missingInfo: b.missing.map((x) => ({ key: x.key, needs: x.text })),
        alsoMissingInfo: b.alsoMissing.map((x) => ({ key: x.key, status: x.status, needs: x.text })),
      };
    },
    async findBlockers(payload) {
      const { view } = await viewOf(payload);
      const b = view.blockers;
      if (!b.holding.length) return 'No open blockers in ' + view.release.project + ' ' + view.release.version + '. ' + view.overview.line.text;
      return [view.overview.line.text, ...b.holding.map((x) => x.key + (x.outside ? ' (outside this release)' : ' (' + x.status + ')') + ' holds up ' + x.waiting.map((w) => w.key).join(', '))].join('\n');
    },
    async decisionLog(payload) {
      const { report } = await viewOf(payload);
      if (!report.decisions.length) return 'No decisions are recorded in ' + report.projectKey + ' ' + report.version + '. Tip: write "Decision: ..." in a comment to log one.';
      return report.decisions.map((d) => '- ' + d.issueKey + ': ' + d.decision + (d.author ? ' (' + d.author + ')' : '')).join('\n');
    },
    async simulateRelease(payload) {
      const { report, preset } = await viewOf(payload);
      const finish = list(payload.finish); const resolve = list(payload.resolveBlockers); const descope = list(payload.descope);
      // "Finish" means the same as in the chat: the task and everything it still waits on.
      if (finish.length && !resolve.length && !descope.length) {
        const w = whatIfFinish(report, finish, { preset });
        if (!w.result) return { summary: w.lines.join('\n'), verdictAfter: verdictFor(report, preset).text };
        const r = w.result;
        return { summary: w.lines.join('\n'), scoreBefore: r.before.score, scoreAfter: r.after.score, delta: r.after.score - r.before.score, verdictAfter: r.after.verdict.text, unblocked: r.unblocked, finished: w.finish.complete, resolved: w.finish.resolve };
      }
      const r = whatIf(report, { complete: finish, resolveBlockers: resolve, descope }, { preset });
      return { summary: simulationText(r.sim), scoreBefore: r.before.score, scoreAfter: r.after.score, delta: r.after.score - r.before.score, verdictAfter: r.after.verdict.text, unblocked: r.unblocked, ignored: r.sim.ignored };
    },
    async planPath(payload) {
      const { view } = await viewOf(payload);
      const p = view.plan;
      const readyAt = view.best.steps.findIndex((s) => s.scoreAfter >= view.release.ready && !s.blockedAfter);
      return {
        summary: p.movesHeader, verdict: view.overview.line.text, start: view.best.start, finalScore: view.best.max,
        steps: p.moves.map((m) => ({ order: m.order, action: m.verb + ' ' + m.key, summary: m.summary, scoreAfter: m.scoreAfter })),
        readyAfterMove: view.overview.line.key === 'ready' ? 0 : readyAt >= 0 ? readyAt + 1 : null,
      };
    },
    async goNoGoBrief(payload) {
      const { markdown } = await service.brief(resolveProjectKey(payload), payload.version, { preset: presetOf(payload) });
      return markdown;
    },
  };
}
