import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardStickyView, useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_QUESTION, type AgentMessage } from '@/core/agent';
import { localDay } from '@/components/visit-time';
import { useLifeGraph } from '@/state/life-graph';
import {
  Bubble,
  BubbleContent,
  Button,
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

type Row = { kind: 'day'; id: string; label: string } | { kind: 'message'; id: string; message: AgentMessage };

/** Messages with a day marker before the first message of each day. */
function rows(messages: readonly AgentMessage[]): Row[] {
  const out: Row[] = [];
  let day: string | null = null;
  for (const message of messages) {
    const label = dayOf(message.createdAtMillis);
    if (label !== day) {
      out.push({ kind: 'day', id: `day:${label}`, label });
      day = label;
    }
    out.push({ kind: 'message', id: message.id, message });
  }
  return out;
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
  const { mode, entries, messages, refreshConversation, ask, thinking } = useLifeGraph();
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
  }, [messages.length, thinking]);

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
  const suggestions = entries.slice(0, 3).map((e) => `How am I doing with ${e.merchant.displayName}?`);

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.screen, { paddingBottom: lift }]}>
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          data={rows(messages)}
          keyExtractor={(row) => row.id}
          getItemType={(row) => row.kind}
          contentContainerStyle={styles.list}
          maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2 }}
          ListHeaderComponent={Intro}
          ListEmptyComponent={NoMessages}
          ListFooterComponent={thinking ? Thinking : null}
          ItemSeparatorComponent={Gap}
          renderItem={({ item }) => (item.kind === 'day' ? <Marker>{item.label}</Marker> : <ChatMessage message={item.message} />)}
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
