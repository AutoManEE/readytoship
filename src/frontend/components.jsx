import React from 'react';
import { Badge, DynamicTable, Heading, Inline, Lozenge, ProgressBar, Stack, Strong, Text } from '@forge/react';
import { STATES } from '../engine/status.js';

// Shared pieces for the issue panel (UI Kit). The release page is Custom UI (src/custom-ui/release-page).
export const STATE_LOZENGE = { 'not-started': 'accent-blue', pending: 'accent-red', wip: 'accent-yellow', complete: 'accent-green' };
const LABEL = Object.fromEntries(STATES.map((s) => [s.key, s.label]));

export const verdictAppearance = (key) => ({ ready: 'success', done: 'success', caveats: 'moved', hold: 'removed', empty: 'default' }[key] || 'default');

/** @param {{ state: string }} props */
export const StateLozenge = ({ state }) => <Lozenge appearance={STATE_LOZENGE[state] || 'default'} isBold>{LABEL[state] || state}</Lozenge>;

export const ScoreLine = ({ score, verdict, extra = null, delta = null }) => (
  <Stack space="space.100">
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Heading size="large">{score + '/100'}</Heading>
      <Lozenge appearance={verdictAppearance(verdict.key)} isBold>{verdict.label}</Lozenge>
      {extra}
      {delta ? <Badge appearance={delta > 0 ? 'added' : 'removed'}>{(delta > 0 ? '+' : '') + delta}</Badge> : null}
    </Inline>
    <ProgressBar value={Math.max(0, Math.min(1, score / 100))} appearance={verdict.key === 'hold' ? 'default' : 'success'} ariaLabel="Score" />
  </Stack>
);

export const Keys = ({ list }) => <Text>{list && list.length ? list.map((x) => x.key).join(', ') : 'None'}</Text>;

export const FindingsTable = ({ findings }) => {
  if (!findings.length) return <Text>No issues.</Text>;
  return <DynamicTable
    head={{ cells: [{ key: 'w', content: 'Finding' }, { key: 'p', content: 'Points' }, { key: 'n', content: 'Next' }] }}
    rows={findings.map((f, i) => ({ key: 'f' + i, cells: [
      { key: 'w', content: <Text><Strong>{f.title}</Strong> - {f.detail}</Text> },
      { key: 'p', content: <Badge appearance="removed">{'-' + f.penalty}</Badge> },
      { key: 'n', content: <Text>{f.action}</Text> },
    ] }))} />;
};
