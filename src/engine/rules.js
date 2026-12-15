// Tunable scoring rules. Penalties are subtracted from a perfect 100.
// Three strictness presets.
export const DEFAULT_RULES = {
  id: 'standard',
  label: 'Standard',
  staleDays: 7,
  dueSoonDays: 2,
  unansweredQuestionDays: 2,
  penalties: {
    unresolvedBlocker: 25,
    unresolvedBlockerCap: 50,
    noAcceptanceCriteria: 10,
    openSubtask: 5,
    openSubtaskCap: 20,
    noAssignee: 10,
    stale: 10,
    reopened: 10,
    reopenedCap: 20,
    overdue: 20,
    dueSoonNotStarted: 10,
    unansweredQuestion: 5,
    noFixVersion: 5,
  },
  verdicts: { ready: 80, caveats: 55 },
  priorityWeight: { Highest: 3, High: 2, Medium: 1, Low: 0.75, Lowest: 0.5 },
};

const withOverrides = (base, over) => ({
  ...base, ...over,
  penalties: { ...base.penalties, ...(over.penalties || {}) },
  verdicts: { ...base.verdicts, ...(over.verdicts || {}) },
  priorityWeight: { ...base.priorityWeight, ...(over.priorityWeight || {}) },
});

export const PRESETS = {
  startup: withOverrides(DEFAULT_RULES, {
    id: 'startup', label: 'Startup',
    penalties: { noAcceptanceCriteria: 5, openSubtask: 3, openSubtaskCap: 12, noAssignee: 8, stale: 5, reopened: 8, reopenedCap: 16, overdue: 15, dueSoonNotStarted: 8, unansweredQuestion: 3, noFixVersion: 2 },
    verdicts: { ready: 70, caveats: 45 },
  }),
  standard: DEFAULT_RULES,
  strict: withOverrides(DEFAULT_RULES, {
    id: 'strict', label: 'Strict',
    penalties: { unresolvedBlocker: 35, unresolvedBlockerCap: 70, noAcceptanceCriteria: 15, openSubtask: 8, openSubtaskCap: 30, noAssignee: 15, stale: 12, reopened: 15, reopenedCap: 30, overdue: 25, dueSoonNotStarted: 12, unansweredQuestion: 8, noFixVersion: 8 },
    verdicts: { ready: 90, caveats: 70 },
  }),
};

export const PRESET_IDS = ['startup', 'standard', 'strict'];

export function getRules(preset) {
  const key = String(preset || 'standard').trim().toLowerCase();
  return PRESETS[key] || DEFAULT_RULES;
}

// One place that turns a finding (its id + how many times it happened) into points lost.
export function penaltyFor(id, count = 1, rules = DEFAULT_RULES) {
  const p = rules.penalties;
  const n = Math.max(1, count || 1);
  switch (id) {
    case 'unresolved-blockers': return Math.min(n * p.unresolvedBlocker, p.unresolvedBlockerCap);
    case 'open-subtasks': return Math.min(n * p.openSubtask, p.openSubtaskCap);
    case 'reopened': return Math.min(n * p.reopened, p.reopenedCap);
    case 'no-acceptance-criteria': return p.noAcceptanceCriteria;
    case 'no-assignee': return p.noAssignee;
    case 'stale': return p.stale;
    case 'overdue': return p.overdue;
    case 'due-soon-not-started': return p.dueSoonNotStarted;
    case 'unanswered-question': return p.unansweredQuestion;
    case 'no-fix-version': return p.noFixVersion;
    default: return 0;
  }
}

export function verdictFor(score, rules = DEFAULT_RULES) {
  if (score >= rules.verdicts.ready) return { key: 'ready', label: 'Ready to ship' };
  if (score >= rules.verdicts.caveats) return { key: 'caveats', label: 'Ship with caveats' };
  return { key: 'hold', label: 'Hold' };
}
