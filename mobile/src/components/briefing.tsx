import { StyleSheet, View } from 'react-native';

import type { AgentMessage } from '@/core/agent';
import { useLifeGraph } from '@/state/life-graph';
import { Hero, Monogram, Stat, StatRow, Text, spacing } from '@/ui';

const LABELS: Partial<Record<AgentMessage['kind'], string>> = { NUDGE: 'Routine change', DIGEST: 'Weekly summary' };

/**
 * OX speaks first: its latest routine change (or news, or note) in its own words, over what its
 * memory holds. Before it has said anything, it says what it can and cannot do. Replying is the
 * Ask OX bar's job, so this headline is never itself a button.
 */
export function Briefing() {
  const { messages, entries } = useLifeGraph();
  const newest = [...messages].reverse().filter((m) => m.role === 'AGENT');
  const latest = newest.find((m) => m.kind === 'NUDGE') ?? newest.find((m) => m.kind !== 'NOTE') ?? newest[0];
  const routines = entries.filter((e) => e.relationship.relationshipType === 'REGULAR').length;
  const purchases = entries.reduce((n, e) => n + e.events.length, 0);
  const intro =
    routines > 0
      ? 'I’m following your routines on this iPhone. Ask me about any place.'
      : entries.length > 0
        ? 'I’m still learning your routines. I’ll tell you when one is clear, or when it changes.'
        : 'I learn your routines from the Apple Pay purchases you record and tell you when one changes. Nothing leaves this iPhone.';
  const label = latest !== undefined ? LABELS[latest.kind] : undefined;
  return (
    <Hero>
      <View style={styles.who}>
        <Monogram label="OX" size={36} inverted />
        {label !== undefined ? (
          <Text variant="eyebrow" inverted>
            {label}
          </Text>
        ) : null}
      </View>
      <Text variant="lead" inverted>
        {latest?.text ?? intro}
      </Text>
      {entries.length > 0 ? (
        <StatRow style={styles.stats}>
          <Stat inverted value={String(entries.length)} label={entries.length === 1 ? 'Place' : 'Places'} />
          <Stat inverted value={String(routines)} label={routines === 1 ? 'Routine' : 'Routines'} />
          <Stat inverted value={String(purchases)} label={purchases === 1 ? 'Purchase' : 'Purchases'} />
        </StatRow>
      ) : null}
    </Hero>
  );
}

const styles = StyleSheet.create({
  who: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  stats: { paddingTop: spacing[1] },
});
