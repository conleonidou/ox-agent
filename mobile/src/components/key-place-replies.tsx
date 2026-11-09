import type { ReactNode } from 'react';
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
 * A row of suggested replies at the end of the conversation, on the person's side. It fades in when
 * OX asks (200 ms) and out when answered (150 ms); a fade only, so Reduce Motion changes nothing.
 * `id` keys the row, so a new set of replies fades in afresh; `onLayout` lets the chat keep a row that
 * grows (more choices) in view.
 */
export function ReplyRow({ id, label, onLayout, children }: { id: string; label: string; onLayout?: () => void; children: ReactNode }) {
  return (
    <Animated.View
      key={id}
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      style={styles.row}
      accessibilityRole="none"
      accessibilityLabel={label}
      onLayout={onLayout}>
      {children}
    </Animated.View>
  );
}

/**
 * One suggested reply: the outline of the bubble it becomes. `selected` fills it, for a reply that
 * opened more choices ("No, it's…"), and tapping it again closes them.
 */
export function ReplyChip({ text, onPress, hint = 'Sends this reply to OX', selected }: { text: string; onPress: () => void; hint?: string; selected?: boolean }) {
  const theme = useTheme();
  return (
    <PressableScale
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityHint={hint}
      accessibilityState={selected === undefined ? undefined : { expanded: selected }}
      style={[styles.reply, selected === true ? { backgroundColor: theme.primary, borderColor: theme.primary } : { borderColor: theme.input }]}
      onPress={onPress}>
      <Text style={selected === true ? { color: theme.primaryForeground } : undefined}>{text}</Text>
    </PressableScale>
  );
}

/**
 * Suggested replies to OX's open question about a key place (docs/key-places-design.md, section
 * 6.1). A tap sends that reply, which takes its place as the person's message, and OX acknowledges
 * it. The answer goes through answerKeyPlace, fixed rules, never the model. Nothing to type.
 */
export function KeyPlaceReplies() {
  const { openQuestions, answerKeyPlace } = useLifeGraph();
  const question = openQuestions.at(-1);
  if (question?.about !== 'key-place') return null;
  return (
    <ReplyRow id={question.messageId} label={`Replies to OX about ${question.landmark}`}>
      {REPLIES.map((reply) => (
        <ReplyChip
          key={reply.answer}
          text={reply.text}
          onPress={() => {
            if (reply.answer === 'YES') haptic.commit();
            else haptic.select();
            answerKeyPlace(question.keyPlaceId, reply.answer);
          }}
        />
      ))}
    </ReplyRow>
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
