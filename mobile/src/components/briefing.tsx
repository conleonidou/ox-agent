import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { useLifeGraph } from '@/state/life-graph';
import { briefing } from '@/state/memory';
import { Hero, Stat, StatRow, Text, spacing } from '@/ui';

/**
 * OX speaks first: its latest routine change; on day one, the fixed line about the first purchase
 * (docs/welcome-setup-design.md, W11) until a place is confirmed or a second purchase arrives; else its briefing over what its memory holds, in its
 * own words when the on-device model is available. Answers to questions stay in the chat. Without
 * places or the model, it says what it can and cannot do. Replying is the Ask OX bar's job, so this
 * headline is never itself a button.
 */
export function Briefing() {
  const { messages, entries, mode, firstPurchaseLine } = useLifeGraph();
  const nudge = [...messages].reverse().find((m) => m.role === 'AGENT' && m.kind === 'NUDGE');
  const [spoken, setSpoken] = useState<string | null>(null);
  useEffect(() => {
    if (nudge !== undefined || firstPurchaseLine !== null) return;
    let current = true;
    void briefing(mode, entries).then((text) => {
      if (current) setSpoken(text);
    });
    return () => {
      current = false;
    };
  }, [mode, entries, nudge, firstPurchaseLine]);
  const routines = entries.filter((e) => e.relationship.relationshipType === 'REGULAR').length;
  const purchases = entries.reduce((n, e) => n + e.events.length, 0);
  const intro =
    routines > 0
      ? 'I’m following your routines. Ask me about any place.'
      : entries.length > 0
        ? 'I’m still learning. I’ll tell you when a routine is clear.'
        : 'I learn your routines from Apple Pay and tell you when one changes.';
  return (
    <Hero>
      {nudge !== undefined ? <Text variant="muted">Routine change</Text> : null}
      <Text variant="lead">{nudge?.text ?? firstPurchaseLine ?? spoken ?? intro}</Text>
      {entries.length > 0 ? (
        <StatRow style={styles.stats}>
          <Stat value={String(entries.length)} label={entries.length === 1 ? 'Place' : 'Places'} />
          <Stat value={String(routines)} label={routines === 1 ? 'Routine' : 'Routines'} />
          <Stat value={String(purchases)} label={purchases === 1 ? 'Purchase' : 'Purchases'} />
        </StatRow>
      ) : null}
    </Hero>
  );
}

const styles = StyleSheet.create({
  stats: { paddingTop: spacing[1] },
});
