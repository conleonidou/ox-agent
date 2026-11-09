import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import type { KeyPlaceAnswer } from '@/core/visits';
import { useLifeGraph } from '@/state/life-graph';
import { PressableScale, Text, haptic, radius, spacing, useTheme } from '@/ui';

/** The replies, in the person's own words; the answer each one gives is fixed (decision K4). */
const REPLIES: readonly { answer: KeyPlaceAnswer; text: string }[] = [
  { answer: 'YES', text: 'Yes, I do' },
  { answer: 'NO', text: 'No' },
  { answer: 'NOT_NOW', text: 'Not now' },
];

/**
 * Suggested replies to OX's open question about a key place, at the end of the conversation, on the
 * person's side (docs/key-places-design.md, section 6.1). Each is the outline of the bubble it becomes:
 * a tap sends that reply, which takes its place as the person's message, and OX acknowledges it. The
 * answer goes through answerKeyPlace, fixed rules, never the model. Nothing to type.
 */
export function KeyPlaceReplies() {
  const theme = useTheme();
  const { openQuestions, answerKeyPlace } = useLifeGraph();
  const question = openQuestions.at(-1);
  if (question?.about !== 'key-place') return null;
  return (
    <Animated.View
      key={question.messageId}
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      style={styles.row}
      accessibilityRole="none"
      accessibilityLabel={`Replies to OX about ${question.landmark}`}>
      {REPLIES.map((reply) => (
        <PressableScale
          key={reply.answer}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityLabel={reply.text}
          accessibilityHint="Sends this reply to OX"
          style={[styles.reply, { borderColor: theme.input }]}
          onPress={() => {
            if (reply.answer === 'YES') haptic.commit();
            else haptic.select();
            answerKeyPlace(question.keyPlaceId, reply.answer);
          }}>
          <Text>{reply.text}</Text>
        </PressableScale>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // On the person's side, wrapping right to left if the text is enlarged.
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing[2], paddingTop: spacing[3] },
  // The person's bubble shape, drawn as an outline: 40 pt tall plus 4 pt of hit slop.
  reply: {
    minHeight: 40,
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: radius['2xl'],
    borderTopRightRadius: radius.sm,
    borderCurve: 'continuous',
    paddingHorizontal: spacing[4],
  },
});
