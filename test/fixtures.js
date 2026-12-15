// A realistic fixture release: project SHIP, fix version 2.4.0. "Now" is 2026-12-13 18:00 UTC.
// SHIP-140 (outside the release) is a shared prerequisite: it blocks SHIP-101 and SHIP-108, and SHIP-101 also blocks SHIP-108.
export const NOW = Date.parse('2026-12-13T18:00:00Z');
const st = (name, key) => ({ name, statusCategory: { key } });
const DONE = st('Done', 'done');
const TODO = st('To Do', 'new');
const PROG = st('In Progress', 'indeterminate');
const doc = (...paras) => ({ type: 'doc', version: 1, content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const user = (id, name) => ({ accountId: id, displayName: name });
const ANA = user('u-ana', 'Ana Ruiz');
const BEN = user('u-ben', 'Ben Cole');
const v240 = [{ name: '2.4.0' }];
const BLOCKS = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };

export const issues = [
  { key: 'SHIP-101', fields: { summary: 'Checkout: support saved cards', status: PROG, issuetype: { name: 'Story' }, priority: { name: 'Highest' }, assignee: ANA, fixVersions: v240,
    updated: '2026-12-12T15:00:00Z', created: '2026-11-20T10:00:00Z', duedate: '2026-12-18',
    description: doc('Let returning shoppers pay with a saved card.', 'Acceptance criteria:', 'Given a saved card when the shopper pays then no card form is shown.'),
    issuelinks: [
      { type: BLOCKS, inwardIssue: { key: 'SHIP-140', fields: { summary: 'Card token vault migration', status: TODO } } },
      { type: BLOCKS, outwardIssue: { key: 'SHIP-108', fields: { summary: 'Wallet pay button on cart', status: TODO } } },
    ],
    subtasks: [{ key: 'SHIP-102', fields: { summary: 'Tokenize saved cards', status: DONE } }, { key: 'SHIP-103', fields: { summary: 'Saved card picker UI', status: PROG } }],
    comment: { comments: [{ author: BEN, created: '2026-12-01T09:00:00Z', body: doc('Decision: we only support credit and debit cards in 2.4.0, store cards move to 2.5.') }] } }, changelog: { histories: [] } },
  { key: 'SHIP-104', fields: { summary: 'Fix rounding on multi-currency totals', status: DONE, issuetype: { name: 'Bug' }, priority: { name: 'High' }, assignee: BEN, fixVersions: v240,
    updated: '2026-12-10T12:00:00Z', created: '2026-11-25T10:00:00Z', description: doc('Totals off by one cent.'), issuelinks: [], subtasks: [], comment: { comments: [] } }, changelog: { histories: [] } },
  { key: 'SHIP-105', fields: { summary: 'Order history export to CSV', status: TODO, issuetype: { name: 'Story' }, priority: { name: 'Medium' }, assignee: null, fixVersions: v240,
    updated: '2026-11-28T12:00:00Z', created: '2026-11-18T10:00:00Z', duedate: '2026-12-10',
    description: doc('Users want to export their orders.'), issuelinks: [], subtasks: [],
    comment: { comments: [{ author: BEN, created: '2026-12-02T10:00:00Z', body: doc('Should the export include refunded orders?') }] } }, changelog: { histories: [] } },
  { key: 'SHIP-106', fields: { summary: 'Promo codes stack incorrectly', status: PROG, issuetype: { name: 'Bug' }, priority: { name: 'High' }, assignee: ANA, fixVersions: v240,
    updated: '2026-12-13T09:00:00Z', created: '2026-11-22T10:00:00Z',
    description: doc('Two promo codes can be combined.', '- [ ] Only one code applies', '- [ ] Error message explains why'), issuelinks: [], subtasks: [],
    comment: { comments: [{ author: ANA, created: '2026-12-11T10:00:00Z', body: doc('We decided to apply the higher-value code and show a toast.') }] } },
    changelog: { histories: [{ created: '2026-12-05T10:00:00Z', items: [{ field: 'status', fromString: 'Done', toString: 'In Progress' }] }] } },
  { key: 'SHIP-107', fields: { summary: 'Update shipping estimate copy', status: DONE, issuetype: { name: 'Task' }, priority: { name: 'Low' }, assignee: BEN, fixVersions: v240,
    updated: '2026-12-09T12:00:00Z', created: '2026-12-01T10:00:00Z', description: doc('Copy tweak.'), issuelinks: [], subtasks: [], comment: { comments: [] } }, changelog: { histories: [] } },
  { key: 'SHIP-108', fields: { summary: 'Wallet pay button on cart', status: TODO, issuetype: { name: 'Story' }, priority: { name: 'High' }, assignee: ANA, fixVersions: v240,
    updated: '2026-12-12T10:00:00Z', created: '2026-12-05T10:00:00Z', duedate: '2026-12-14',
    description: doc('Add wallet pay.', 'AC: button shows only when a wallet is set up.'),
    issuelinks: [
      { type: BLOCKS, inwardIssue: { key: 'SHIP-140', fields: { summary: 'Card token vault migration', status: TODO } } },
      { type: BLOCKS, inwardIssue: { key: 'SHIP-101', fields: { summary: 'Checkout: support saved cards', status: PROG } } },
    ],
    subtasks: [], comment: { comments: [] } }, changelog: { histories: [] } },
  { key: 'SHIP-109', fields: { summary: 'Gift card balance check', status: TODO, issuetype: { name: 'Story' }, priority: { name: 'Medium' }, assignee: BEN, fixVersions: v240,
    updated: '2026-12-12T16:00:00Z', created: '2026-12-08T10:00:00Z', duedate: '2026-12-21',
    description: doc('Shoppers can check a gift card balance at checkout.', 'Acceptance criteria: balance shows within 2 seconds.'), issuelinks: [], subtasks: [], comment: { comments: [] } }, changelog: { histories: [] } },
];

export const perfectIssue = { key: 'SHIP-200', fields: { summary: 'Healthy story', status: PROG, issuetype: { name: 'Story' }, priority: { name: 'Medium' }, assignee: ANA, fixVersions: v240,
  updated: '2026-12-13T10:00:00Z', created: '2026-12-10T10:00:00Z', description: doc('Acceptance criteria: it works.'), issuelinks: [], subtasks: [], comment: { comments: [] } }, changelog: { histories: [] } };

// The sub-tasks of SHIP-101 as Jira returns them when ReadyToShip fetches them (sub-tasks usually have no fix version,
// so the release search does not return them). The demo release includes them, like the live app does.
export const subtaskIssues = [
  { key: 'SHIP-102', fields: { summary: 'Tokenize saved cards', status: DONE, issuetype: { name: 'Sub-task', subtask: true }, priority: { name: 'Highest' }, assignee: ANA, fixVersions: [],
    parent: { key: 'SHIP-101', fields: { summary: 'Checkout: support saved cards' } }, updated: '2026-12-09T15:00:00Z', created: '2026-11-21T10:00:00Z',
    description: doc('Store a token, never the card number.'), issuelinks: [], subtasks: [], comment: { comments: [] }, labels: [] }, changelog: { histories: [] } },
  { key: 'SHIP-103', fields: { summary: 'Saved card picker UI', status: PROG, issuetype: { name: 'Sub-task', subtask: true }, priority: { name: 'Highest' }, assignee: BEN, fixVersions: [],
    parent: { key: 'SHIP-101', fields: { summary: 'Checkout: support saved cards' } }, updated: '2026-12-12T11:00:00Z', created: '2026-11-21T10:00:00Z',
    description: doc('Show saved cards as a list the shopper can pick from.'), issuelinks: [], subtasks: [], comment: { comments: [] }, labels: [] }, changelog: { histories: [] } },
];
