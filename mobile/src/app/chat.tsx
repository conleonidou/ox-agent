import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MAX_QUESTION, type AgentMessage } from '@/core/agent';
import { useLifeGraph } from '@/state/life-graph';
import { Badge, Button, Input, Text, radius, spacing, useTheme } from '@/ui';

const LABELS: Partial<Record<AgentMessage['kind'], string>> = { NUDGE: 'Routine change', DIGEST: 'Weekly summary' };

function Bubble({ message }: { message: AgentMessage }) {
  const theme = useTheme();
  if (message.role === 'USER') {
    return (
      <View style={[styles.bubble, styles.user, { backgroundColor: theme.primary }]} accessibilityLabel={`You: ${message.text}`}>
        <Text style={{ color: theme.primaryForeground }}>{message.text}</Text>
      </View>
    );
  }
  const label = LABELS[message.kind];
  return (
    <View
      style={[styles.bubble, styles.agent, { backgroundColor: theme.card, borderColor: theme.border }]}
      accessibilityLabel={`OX Agent${label ? `, ${label}` : ''}: ${message.text}`}>
      {label ? <Badge variant="secondary">{label}</Badge> : null}
      <Text>{message.text}</Text>
      {message.modelPhrased ? <Text variant="muted">Worded by the on-device model from the facts above.</Text> : null}
    </View>
  );
}

function Empty() {
  return (
    <View style={styles.empty}>
      <Text variant="heading">No messages yet</Text>
      <Text variant="muted">
        The agent speaks when a routine changes and once a week. Ask about any merchant in your timeline by its name.
      </Text>
    </View>
  );
}

export default function Chat() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { mode, messages, refreshConversation, ask } = useLifeGraph();
  const [draft, setDraft] = useState('');
  const [failed, setFailed] = useState(false);
  // KeyboardAvoidingView measures within its parent; offset it by where the screen starts (below the header).
  const root = useRef<ComponentRef<typeof View>>(null);
  const list = useRef<FlashListRef<AgentMessage>>(null);
  const [top, setTop] = useState(0);

  // Opening the chat appends anything that became due, like the Android conversation screen.
  useEffect(() => {
    refreshConversation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);
  // Follow new messages, including the answer to the question just sent.
  useEffect(() => {
    void list.current?.scrollToEnd({ animated: true });
  }, [messages.length]);

  const send = () => {
    if (draft.trim().length === 0) return;
    const ok = ask(draft);
    setFailed(!ok);
    if (ok) setDraft('');
  };

  return (
    <View ref={root} style={styles.screen} onLayout={() => root.current?.measureInWindow((_x, y) => setTop(y))}>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} style={[styles.screen, { backgroundColor: theme.background }]}>
        <FlashList
          ref={list}
          contentInsetAdjustmentBehavior="automatic"
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.2 }}
          ListHeaderComponent={
            mode === 'sample' ? (
              <View style={styles.header}>
                <Badge variant="secondary">Fictional</Badge>
                <Text variant="muted">The Coffee Lab sample conversation, at its evaluation time of 27 March 2026.</Text>
              </View>
            ) : null
          }
          ListEmptyComponent={Empty}
          ItemSeparatorComponent={Gap}
          renderItem={({ item }) => <Bubble message={item} />}
        />
        <View style={[styles.composer, { borderColor: theme.border, paddingBottom: Math.max(insets.bottom, spacing[3]) }]}>
          {failed ? <Text variant="muted">That message could not be saved. Try again.</Text> : null}
          <View style={styles.row}>
            <Input
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              placeholder="Ask about a merchant"
              maxLength={MAX_QUESTION}
              multiline
              accessibilityLabel="Message to your agent"
            />
            <Button onPress={send} disabled={draft.trim().length === 0} accessibilityLabel="Send">
              Send
            </Button>
          </View>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  list: { padding: spacing[4] },
  header: { gap: spacing[2], paddingBottom: spacing[4] },
  empty: { gap: spacing[2], paddingVertical: spacing[6] },
  gap: { height: spacing[3] },
  bubble: { maxWidth: '85%', borderRadius: radius.xl, paddingHorizontal: spacing[4], paddingVertical: spacing[3], gap: spacing[2] },
  agent: { alignSelf: 'flex-start', borderWidth: StyleSheet.hairlineWidth },
  user: { alignSelf: 'flex-end' },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing[4], paddingTop: spacing[3], gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[2] },
  input: { flex: 1, maxHeight: 120 },
});
