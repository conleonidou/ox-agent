import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLifeGraph } from '@/state/life-graph';
import { briefing } from '@/state/memory';
import { Hero, Monogram, Stat, StatRow, Text, spacing } from '@/ui';

/**
 * OX speaks first: its latest routine change, else its briefing over what its memory holds, in its
 * own words when the on-device model is available. Answers to questions stay in the chat. Without
 * places or the model, it says what it can and cannot do. Replying is the Ask OX bar's job, so this
 * headline is never itself a button.
 */
export function Briefing() {
  const { messages, entries, mode } = useLifeGraph();
  const nudge = [...messages].reverse().find((m) => m.role === 'AGENT' && m.kind === 'NUDGE');
  const [spoken, setSpoken] = useState<string | null>(null);
  useEffect(() => {
    if (nudge !== undefined) return;
    let current = true;
    void briefing(mode, entries).then((text) => {
      if (current) setSpoken(text);
    });
    return () => {
      current = false;
    };
  }, [mode, entries, nudge]);
  const routines = entries.filter((e) => e.relationship.relationshipType === 'REGULAR').length;
  const purchases = entries.reduce((n, e) => n + e.events.length, 0);
  const intro =
    routines > 0
      ? 'I’m following your routines on this iPhone. Ask me about any place.'
      : entries.length > 0
        ? 'I’m still learning your routines. I’ll tell you when one is clear, or when it changes.'
        : 'I learn your routines from the Apple Pay purchases you record and tell you when one changes. Your memory stays on this iPhone.';
  return (
    <Hero>
      <View style={styles.who}>
        <Monogram label="OX" size={36} inverted />
        {nudge !== undefined ? (
          <Text variant="eyebrow" inverted>
            Routine change
          </Text>
        ) : null}
      </View>
      <Text variant="lead" inverted>
        {nudge?.text ?? spoken ?? intro}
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
