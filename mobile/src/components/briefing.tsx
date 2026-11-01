import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useLifeGraph } from '@/state/life-graph';
import { Bubble, BubbleContent, PressableScale, Text, spacing } from '@/ui';

/**
 * The agent speaks first: its latest routine change (or news, or note) in its own words. Before it
 * has said anything, it says what it can and cannot do. Tapping the message opens the chat.
 */
export function Briefing() {
  const router = useRouter();
  const { messages, entries } = useLifeGraph();
  const newest = [...messages].reverse().filter((m) => m.role === 'AGENT');
  const latest = newest.find((m) => m.kind === 'NUDGE') ?? newest.find((m) => m.kind !== 'NOTE') ?? newest[0];
  const intro = entries.some((e) => e.relationship.relationshipType === 'REGULAR')
    ? 'I’m following your routines on this iPhone. Ask me about any place.'
    : entries.length > 0
      ? 'I’m still learning your routines. I’ll tell you when one is clear, or when it changes.'
      : 'I learn your routines from the Apple Pay purchases you record and tell you when one changes. Nothing leaves this iPhone.';
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`Your agent: ${latest?.text ?? intro}`}
      accessibilityHint="Opens the conversation"
      onPress={() => router.push('/chat')}>
      <View style={styles.briefing}>
        <Bubble variant="outline" style={styles.bubble}>
          <BubbleContent>{latest?.text ?? intro}</BubbleContent>
        </Bubble>
        <Text variant="muted">{latest !== undefined ? 'Your agent · tap to reply' : 'Your agent · tap to ask'}</Text>
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  briefing: { gap: spacing[2] },
  bubble: { alignSelf: 'stretch' },
});
