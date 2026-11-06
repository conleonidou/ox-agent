import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_QUESTION, type AgentMessage } from '@/core/agent';
import { QUESTION_TOPIC, REPLY_TOPIC } from '@/core/visits';
import { KeyPlaceReplies } from '@/components/key-place-replies';
import { localDay } from '@/components/visit-time';
import { useLifeGraph } from '@/state/life-graph';
import {
  Bubble,
  BubbleContent,
  Button,
  EASE_OUT,
  Elevated,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Footnote,
  IconButton,
  Input,
  Marker,
  Message,
  MessageContent,
  MessageHeader,
  Monogram,
  Text,
  haptic,
  spacing,
  useTheme,
} from '@/ui';

const LABELS: Partial<Record<AgentMessage['kind'], string>> = { NUDGE: 'Routine change', DIGEST: 'Weekly summary' };

/** The day of a message in the iPhone's time zone, e.g. "1 Nov 2026". */
const dayOf = (millis: number) => localDay(millis);

type Row = { kind: 'day'; id: string; label: string } | { kind: 'message'; id: string; message: AgentMessage; after: AgentMessage | undefined };

/** Messages with a day marker before the first message of each day. */
function rows(messages: readonly AgentMessage[]): Row[] {
  const out: Row[] = [];
  let day: string | null = null;
  let after: AgentMessage | undefined;
  for (const message of messages) {
    const label = dayOf(message.createdAtMillis);
    if (label !== day) {
      out.push({ kind: 'day', id: `day:${label}`, label });
      day = label;
    }
    out.push({ kind: 'message', id: message.id, message, after });
    after = message;
  }
  return out;
}

/**
 * Key place questions in reading order: each answered one right before its reply, open ones last above
 * their suggested replies (presentation only; the stored order is unchanged).
 */
function lastAsked(messages: readonly AgentMessage[], open: readonly { messageId: string }[]): readonly AgentMessage[] {
  const isQuestion = (m: AgentMessage) => m.topic?.startsWith(QUESTION_TOPIC) === true;
  const isReply = (m: AgentMessage) => m.role === 'USER' && m.topic?.startsWith(REPLY_TOPIC) === true;
  const openIds = new Set(open.map((q) => q.messageId));
  // Each reply is drawn right after the question it answers: the nearest earlier question not yet
  // paired. Open questions go last, above their suggested replies.
  const waiting: AgentMessage[] = [];
  const out: AgentMessage[] = [];
  for (const m of messages) {
    if (isQuestion(m)) {
      if (!openIds.has(m.id)) waiting.push(m);
      continue;
    }
    if (isReply(m)) {
      const question = waiting.pop();
      if (question !== undefined) out.push(question);
    }
    out.push(m);
  }
  // A question whose reply was deleted (Forget this) stays where it was asked, as history.
  const unpaired = new Set(waiting.map((m) => m.id));
  const placed = messages.filter((m) => unpaired.has(m.id));
  const result = out.slice();
  for (const q of placed) {
    const at = result.findIndex((m) => m.createdAtMillis > q.createdAtMillis);
    result.splice(at === -1 ? result.length : at, 0, q);
  }
  return [...result, ...messages.filter((m) => openIds.has(m.id))];
}

/**
 * A message that arrives while the chat is open rises 8 pt into place as it fades in (220 ms, strong
 * ease-out); OX's reply to a tapped answer follows the person's by 240 ms, as if it had read it. With
 * Reduce Motion it only fades. Messages already there when the chat opens don't move.
 */
function Arrival({ message, after, seen, children }: { message: AgentMessage; after: AgentMessage | undefined; seen: ReadonlySet<string>; children: ReactNode }) {
  const reduced = useReducedMotion();
  if (seen.has(message.id)) return <>{children}</>;
  // OX's reply written in the same step as the person's (a tapped answer) waits a beat behind it.
  const delay = message.role === 'AGENT' && after?.role === 'USER' && after.createdAtMillis === message.createdAtMillis ? 240 : 0;
  const entering = reduced ? FadeIn.duration(200).delay(delay) : FadeInUp.duration(220).easing(EASE_OUT).delay(delay).withInitialValues({ transform: [{ translateY: 8 }] });
  return <Animated.View entering={entering}>{children}</Animated.View>;
}

function ChatMessage({ message }: { message: AgentMessage }) {
  if (message.role === 'USER') {
    return (
      <Message align="end" accessibilityLabel={`You: ${message.text}`}>
        <MessageContent>
          <Bubble variant="default" align="end">
            <BubbleContent inverted>{message.text}</BubbleContent>
          </Bubble>
        </MessageContent>
      </Message>
    );
  }
  const label = LABELS[message.kind];
  return (
    <Message align="start" style={styles.fromOx} accessibilityLabel={`OX${label ? `, ${label}` : ''}: ${message.text}`}>
      <Monogram label="OX" size={28} filled />
      <MessageContent>
        {label ? (
          <MessageHeader>
            <Text variant="muted">{label}</Text>
          </MessageHeader>
        ) : null}
        <Bubble variant="outline">
          <BubbleContent>{message.text}</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

function Intro() {
  const { mode } = useLifeGraph();
  return (
    <View style={styles.intro}>
      {mode === 'sample' ? <Footnote>Fictional example · 27 March 2026</Footnote> : null}
    </View>
  );
}

function NoMessages() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia label="OX" />
        <EmptyTitle>Ask OX about a place</EmptyTitle>
        <EmptyDescription>
          OX writes when a routine changes and once a week. Ask about a place by the name shown on home.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** The chat is a sheet over home, so it takes the elevated surfaces in Dark Mode. */
export default function Chat() {
  return (
    <Elevated>
      <Conversation />
    </Elevated>
  );
}

function Conversation() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { q, focus } = useLocalSearchParams<{ q?: string; focus?: string }>();
  const { mode, entries, messages, refreshConversation, ask, thinking, openQuestions } = useLifeGraph();
  // Messages not here when the chat opened arrived while it was open, so they animate in.
  const [seen] = useState<ReadonlySet<string>>(() => new Set(messages.map((m) => m.id)));
  // A question handed over from a card is prefilled, never sent on the user's behalf.
  const [draft, setDraft] = useState(typeof q === 'string' ? q.slice(0, MAX_QUESTION) : '');
  const [failed, setFailed] = useState(false);
  const list = useRef<FlashListRef<Row>>(null);
  // Once per keyboard change (not per frame): reserve the space the sticky composer moves into, so the
  // list's end stays above it; maintainVisibleContentPosition keeps the newest message in view.
  const keyboard = useKeyboardState((k) => (k.isVisible ? k.height : 0));
  const lift = keyboard > 0 ? keyboard - insets.bottom + spacing[3] : 0;

  // Opening the chat appends anything that became due, like the Android conversation screen.
  useEffect(() => {
    refreshConversation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  // Follow new messages, including the answer to the question just sent.
  useEffect(() => {
    void list.current?.scrollToEnd({ animated: true });
  }, [messages.length, thinking, openQuestions.length]);

  // One haptic per send, on the same frame the message appears; never the only feedback.
  const send = (text: string) => {
    if (text.trim().length === 0 || thinking) return;
    haptic.commit();
    setDraft('');
    setFailed(false);
    void ask(text).then((ok) => {
      setFailed(!ok);
      if (!ok) setDraft(text);
    });
  };

  // Suggestions name only places OX knows, so every suggestion gets a grounded answer.
  // While OX waits for a reply, its suggested replies are the only suggestions on screen.
  const suggestions = openQuestions.length > 0 ? [] : entries.slice(0, 3).map((e) => `How am I doing with ${e.merchant.displayName}?`);

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.screen, { paddingBottom: lift }]}>
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          data={rows(lastAsked(messages, openQuestions))}
          keyExtractor={(row) => row.id}
          getItemType={(row) => row.kind}
          contentContainerStyle={styles.list}
          maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2 }}
          ListHeaderComponent={Intro}
          ListEmptyComponent={NoMessages}
          ListFooterComponent={thinking ? Thinking : KeyPlaceReplies}
          ItemSeparatorComponent={Gap}
          renderItem={({ item }) =>
            item.kind === 'day' ? (
              <Marker>{item.label}</Marker>
            ) : (
              <Arrival message={item.message} after={item.after} seen={seen}>
                <ChatMessage message={item.message} />
              </Arrival>
            )
          }
        />
      </View>
      {/* The composer rides the keyboard's real position, frame by frame, so it never lags or leads it. */}
      <KeyboardStickyView offset={{ closed: 0, opened: insets.bottom - spacing[3] }}>
        <View style={[styles.composer, { backgroundColor: theme.background, paddingBottom: Math.max(insets.bottom, spacing[3]) }]}>
          {suggestions.length > 0 && draft.length === 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.suggestions} keyboardShouldPersistTaps="handled">
              {suggestions.map((s) => (
                <Button key={s} size="sm" variant="secondary" onPress={() => send(s)} accessibilityHint="Sends this question">
                  {s}
                </Button>
              ))}
            </ScrollView>
          ) : null}
          {failed ? <Text variant="muted">That message could not be saved. Try again.</Text> : null}
          <View style={styles.row}>
            <Input
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              placeholder="Ask OX about a place"
              maxLength={MAX_QUESTION}
              multiline
              autoFocus={focus === '1'}
              accessibilityLabel="Message to OX"
            />
            <IconButton
              glyph="↑"
              variant="filled"
              style={styles.sendButton}
              onPress={() => send(draft)}
              disabled={draft.trim().length === 0 || thinking}
              accessibilityLabel="Send"
            />
          </View>
        </View>
      </KeyboardStickyView>
    </View>
  );
}

/** While OX answers on the device: its usual bubble, with a quiet line instead of words. */
function Thinking() {
  return (
    <Message align="start" style={[styles.fromOx, styles.thinking]} accessibilityLabel="OX is answering">
      <Monogram label="OX" size={28} filled />
      <MessageContent>
        <Bubble variant="outline">
          <BubbleContent>…</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  thinking: { marginTop: spacing[3] },
  screen: { flex: 1 },
  list: { paddingHorizontal: spacing[5], paddingVertical: spacing[4] },
  intro: { gap: spacing[2], paddingBottom: spacing[2] },
  gap: { height: spacing[3] },
  composer: { paddingHorizontal: spacing[4], paddingTop: spacing[2], gap: spacing[2] },
  suggestions: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[2] },
  input: { flex: 1, maxHeight: 120, minHeight: 44, borderRadius: 22, paddingHorizontal: spacing[4], paddingTop: 11, paddingBottom: 11 },
  sendButton: { marginBottom: 0 },
  fromOx: { gap: spacing[2], alignItems: 'flex-start' },
});
