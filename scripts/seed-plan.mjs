// Turns a scenario (test/scenarios.js) into a flat seeding plan: what to create, in what state, linked to what.
// Pure and offline, so the dry run and the tests can use it.
const DAY = 86400000;
export const adfText = (doc) => (doc?.content || []).map((p) => (p.content || []).map((t) => t.text || '').join('')).join('\n');

export function planFrom(scenario, { shift = false, now = Date.now() } = {}) {
  const date = (d) => {
    if (!d || !shift) return d || null;
    const offsetDays = Math.round((Date.parse(d + 'T12:00:00Z') - Date.parse(new Date(scenario.now).toISOString().slice(0, 10) + 'T12:00:00Z')) / DAY);
    return new Date(now + offsetDays * DAY).toISOString().slice(0, 10);
  };
  const keys = new Set(scenario.issues.map((i) => i.key));
  // Blockers that live outside the release (other releases or no release).
  const externals = new Map();
  for (const i of scenario.issues) {
    for (const l of i.fields.issuelinks || []) {
      const b = l.inwardIssue;
      if (b && !keys.has(b.key) && !externals.has(b.key)) {
        const hint = scenario.externals?.[b.key] || {};
        externals.set(b.key, {
          fixtureKey: b.key, summary: b.fields.summary, type: 'Task', priority: hint.priority || 'High', status: b.fields.status.name, assignToMe: hint.assignToMe !== false,
          inRelease: false, otherVersion: hint.version || null, description: ['Needed before the release can ship.'], comments: [], subtasks: [], blockedBy: [], reopen: false,
        });
      }
    }
  }
  const release = scenario.issues.map((i) => {
    const f = i.fields;
    return {
      fixtureKey: i.key, summary: f.summary, type: f.issuetype.name, priority: f.priority.name, status: f.status.name, assignToMe: Boolean(f.assignee), assignee: f.assignee?.displayName || null,
      inRelease: true, duedate: date(f.duedate), description: adfText(f.description).split('\n'),
      comments: (f.comment?.comments || []).map((c) => ({ author: c.author.displayName, text: adfText(c.body) })),
      subtasks: (f.subtasks || []).map((s) => ({ fixtureKey: s.key, status: s.fields.status.name, summary: s.fields.summary || null })),
      blockedBy: (f.issuelinks || []).filter((l) => l.inwardIssue).map((l) => l.inwardIssue.key),
      labels: i.fields.labels || [],
      reopen: (i.changelog?.histories || []).some((h) => (h.items || []).some((it) => it.field === 'status' && /done|closed|resolved/i.test(it.fromString || ''))),
    };
  });
  const links = release.flatMap((it) => it.blockedBy.map((b) => ({ blocker: b, blocked: it.fixtureKey })));
  const versions = [...new Set([scenario.version, ...[...externals.values()].map((e) => e.otherVersion).filter(Boolean)])];
  return { externals: [...externals.values()], release, links, versions };
}
