import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeInUp, useReducedMotion } from 'react-native-reanimated';
import { KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_QUESTION, type AgentMessage } from '@/core/agent';
import { PLACE_QUESTION_TOPIC, PLACE_REPLY_TOPIC, placeName } from '@/core/places';
import { QUESTION_TOPIC, REPLY_TOPIC } from '@/core/visits';
import { KeyPlaceReplies } from '@/components/key-place-replies';
import { PlaceReplies } from '@/components/place-replies';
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

/** The two kinds of question OX asks in the chat, each paired only with its own replies. */
const ASKS = [
  { question: QUESTION_TOPIC, reply: REPLY_TOPIC },
  { question: PLACE_QUESTION_TOPIC, reply: PLACE_REPLY_TOPIC },
] as const;

/**
 * OX's questions (key places and places) in reading order: each answered one right before its reply,
 * open ones last above their suggested replies (presentation only; the stored order is unchanged).
 */
function lastAsked(messages: readonly AgentMessage[], open: readonly { messageId: string }[]): readonly AgentMessage[] {
  const askOf = (m: AgentMessage) => ASKS.findIndex((a) => m.topic?.startsWith(a.question) === true);
  const replyOf = (m: AgentMessage) => (m.role === 'USER' ? ASKS.findIndex((a) => m.topic?.startsWith(a.reply) === true) : -1);
  const openIds = new Set(open.map((q) => q.messageId));
  // Each reply is drawn right after the question it answers: the nearest earlier question of its kind
  // not yet paired. Open questions go last, above their suggested replies.
  const waiting: AgentMessage[][] = ASKS.map(() => []);
  const out: AgentMessage[] = [];
  for (const m of messages) {
    // Also the line OX offers its list of kinds under, which is no question of either kind.
    if (openIds.has(m.id)) continue;
    const ask = askOf(m);
    if (ask !== -1) {
      waiting[ask].push(m);
      continue;
    }
    const reply = replyOf(m);
    if (reply !== -1) {
      const question = waiting[reply].pop();
      if (question !== undefined) out.push(question);
    }
    out.push(m);
  }
  // A question whose reply was deleted (Forget this) stays where it was asked, as history.
  const unpaired = new Set(waiting.flat().map((m) => m.id));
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
  const { mode, entries, messages, refreshConversation, ask, thinking, openQuestions, answerPlaceName } = useLifeGraph();
  // "Something else" on a place's name hands the composer over for the name on the sign: the one place
  // in OX's questions where the person types. It ends when the question does.
  const open = openQuestions.at(-1);
  const nameQuestion = open?.about === 'place' && open.step === 'name' ? open : null;
  const [namingFor, setNamingFor] = useState<string | null>(null);
  const naming = nameQuestion !== null && namingFor === nameQuestion.messageId;
  // The name has its own draft, so a question being written is still there when naming ends.
  const [nameDraft, setNameDraft] = useState('');
  const [invalidName, setInvalidName] = useState(false);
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
    // …and when the keyboard comes or goes, so the replies above the field stay in view.
  }, [messages.length, thinking, openQuestions.length, lift]);

  const setNaming = (on: boolean) => {
    if (nameQuestion === null || on === naming) return;
    setInvalidName(false);
    setNameDraft('');
    setNamingFor(on ? nameQuestion.messageId : null);
  };
  // The name is checked by the same fixed rule state applies (placeName); an invalid one stays in the
  // field with one line saying how to fix it.
  const sendName = (text: string) => {
    if (nameQuestion === null || text.trim().length === 0) return;
    const name = placeName(text);
    if (name === null) {
      setInvalidName(true);
      return;
    }
    haptic.commit();
    setNamingFor(null);
    setNameDraft('');
    answerPlaceName(nameQuestion.merchantId, name);
  };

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
          // A reply tapped while the keyboard is up counts on the first tap.
          keyboardShouldPersistTaps="handled"
          data={rows(lastAsked(messages, openQuestions))}
          keyExtractor={(row) => row.id}
          getItemType={(row) => row.kind}
          contentContainerStyle={styles.list}
          maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2 }}
          ListHeaderComponent={Intro}
          ListEmptyComponent={NoMessages}
          ListFooterComponent={thinking ? Thinking : open?.about === 'place' ? <PlaceReplies naming={naming} onNaming={setNaming} onLayout={() => void list.current?.scrollToEnd({ animated: true })} /> : KeyPlaceReplies}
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
          {naming && invalidName ? <Text variant="muted">Use letters, digits and spaces, up to 40.</Text> : null}
          <View style={styles.row}>
            <Input
              // A new field for the name, so the keyboard comes up for it and its settings apply.
              key={naming ? 'name' : 'ask'}
              style={styles.input}
              value={naming ? nameDraft : draft}
              onChangeText={(text) => {
                if (!naming) {
                  setDraft(text);
                  return;
                }
                setNameDraft(text);
                if (invalidName) setInvalidName(false);
              }}
              placeholder={naming ? 'Name on the sign' : 'Ask OX about a place'}
              maxLength={naming ? 40 : MAX_QUESTION}
              multiline={!naming}
              autoFocus={naming || focus === '1'}
              autoCapitalize={naming ? 'words' : 'sentences'}
              autoCorrect={!naming}
              returnKeyType={naming ? 'send' : 'default'}
              enablesReturnKeyAutomatically={naming}
              submitBehavior={naming ? 'submit' : undefined}
              onSubmitEditing={naming ? () => sendName(nameDraft) : undefined}
              accessibilityLabel={naming ? 'Name on the sign' : 'Message to OX'}
            />
            <IconButton
              glyph="↑"
              variant="filled"
              style={styles.sendButton}
              onPress={() => (naming ? sendName(nameDraft) : send(draft))}
              disabled={naming ? nameDraft.trim().length === 0 : draft.trim().length === 0 || thinking}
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
