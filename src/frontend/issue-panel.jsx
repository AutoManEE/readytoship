import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Badge, Button, EmptyState, Inline, SectionMessage, Spinner, Stack, Strong, Text } from '@forge/react';
import { invoke } from '@forge/bridge';
import { FindingsTable, Keys, ScoreLine, StateLozenge } from './components.jsx';

const IssuePanel = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [reloads, setReloads] = useState(0);
  useEffect(() => {
    setError(null); setData(null);
    invoke('getIssueAssessment').then(setData).catch((e) => setError(e?.message || 'Could not load.'));
  }, [reloads]);
  if (error) {
    return (
      <SectionMessage appearance="error" actions={[<Button key="retry" onClick={() => setReloads((n) => n + 1)}>Try again</Button>]}>
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) return <Spinner label="Loading" />;
  if (data.state === 'complete') return <EmptyState header="Complete" />;
  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <StateLozenge state={data.state} />
        {data.rank ? <Badge appearance="primary">{'Priority ' + data.rank}</Badge> : null}
      </Inline>
      <ScoreLine score={data.score} verdict={data.verdict} />
      <Inline space="space.100"><Text><Strong>Prerequisites</Strong></Text><Keys list={data.prerequisites} /></Inline>
      <Inline space="space.100"><Text><Strong>Deliverables</Strong></Text><Keys list={data.deliverables} /></Inline>
      <FindingsTable findings={data.findings} />
      {data.decisions?.length ? (
        <SectionMessage appearance="information" title="Decided">
          {data.decisions.map((d, i) => <Text key={i}>{d.decision}{d.author ? ' - ' + d.author : ''}</Text>)}
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><IssuePanel /></React.StrictMode>);
