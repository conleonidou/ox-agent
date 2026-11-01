import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { formatDate } from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import { Badge, Bubble, BubbleContent, Button, Text, spacing } from '@/ui';

const KIND_LABEL = { NUDGE: 'Routine change', DIGEST: 'Weekly summary', ANSWER: 'Answer', NOTE: 'Note' } as const;

/**
 * The agent speaks first: the home screen opens on its latest message in its own voice, with a
 * reply one tap away. Before it has said anything, it introduces what it can and cannot do
 * (setting expectations, Amershi et al. guideline 1–2), so capability text lives where the agent
 * talks instead of in a banner.
 */
export function Briefing() {
  const router = useRouter();
  const { mode, messages, entries } = useLifeGraph();
  // Lead with what changed: the newest routine change, else the newest news, else a note.
  const newest = [...messages].reverse().filter((m) => m.role === 'AGENT');
  const latest = newest.find((m) => m.kind === 'NUDGE') ?? newest.find((m) => m.kind !== 'NOTE') ?? newest[0];
  const intro = entries.some((e) => e.relationship.relationshipType === 'REGULAR')
    ? 'I’m following your routines on this iPhone. Ask me about any place below.'
    : entries.length > 0
      ? 'I’m still learning your routines from the Apple Pay purchases you record. I’ll tell you when one is clear, or when it changes.'
      : 'I learn your routines from the Apple Pay purchases you record, and tell you when one changes. I can’t read your messages, bank or past purchases, and nothing leaves this iPhone.';
  return (
    <View style={styles.briefing}>
      <View style={styles.meta}>
        <Text variant="eyebrow">{mode === 'sample' ? 'Your agent · fictional sample' : 'Your agent'}</Text>
        {latest !== undefined && latest.kind in KIND_LABEL ? (
          <Badge variant="secondary">{KIND_LABEL[latest.kind as keyof typeof KIND_LABEL]}</Badge>
        ) : null}
      </View>
      <Bubble variant="outline" style={styles.bubble}>
        <BubbleContent>{latest?.text ?? intro}</BubbleContent>
      </Bubble>
      <View style={styles.meta}>
        {latest !== undefined ? <Text variant="muted">{formatDate(latest.createdAtMillis)}</Text> : null}
      </View>
      <Button size="sm" variant="secondary" style={styles.reply} onPress={() => router.push('/chat')}>
        {latest !== undefined ? 'Reply' : 'Ask your agent'}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  briefing: { gap: spacing[2] },
  meta: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  bubble: { alignSelf: 'stretch' },
  reply: { alignSelf: 'flex-start' },
});
