// Blocker ("Blocks") issue links: direction rules shared by the seeder and its repair mode.
//
// What Jira returns when you GET an issue (Atlassian, "Jira issue linking model"):
//   a link listed with inwardIssue  is shown as type.inward  ("is blocked by") -> inwardIssue is the blocker
//   a link listed with outwardIssue is shown as type.outward ("blocks")       -> outwardIssue is blocked by this issue
//
// What POST /rest/api/3/issueLink stores: the live seeds on Dec 13, 2026 (LNCH, EASY, HARD) posted
// outwardIssue = blocker, inwardIssue = blocked, and every read-back showed the blocker under
// outwardIssue on the blocked issue, i.e. reversed. So on create, the BLOCKER goes in inwardIssue.
// (jira-mcp PR #35 reached the same conclusion on live Jira Cloud.)

const isBlocks = (l) => /block/i.test(l?.type?.name || '') || /blocked by/i.test(l?.type?.inward || '');

// 'correct'  blocked issue lists the blocker as inwardIssue ("is blocked by")
// 'reversed' blocked issue lists the blocker as outwardIssue ("blocks")
// 'missing'  no Blocks link between the two
export function linkState(blockedLinks, blockerKey) {
  const ls = (blockedLinks || []).filter(isBlocks);
  const correct = ls.filter((l) => l.inwardIssue?.key === blockerKey);
  const reversed = ls.filter((l) => l.outwardIssue?.key === blockerKey);
  return { state: correct.length ? 'correct' : reversed.length ? 'reversed' : 'missing', correct, reversed };
}

export const createBlocksBody = (blockerKey, blockedKey) => ({
  type: { name: 'Blocks' },
  inwardIssue: { key: blockerKey },
  outwardIssue: { key: blockedKey },
});
