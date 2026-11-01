import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { MemoryProgressCard } from '@/components/memory-progress';
import type { IntelligenceEntry } from '@/core/model';
import { confidenceLabel, formatConfidence, formatDate, routineSummary, stateLabel, stateSentence } from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Progress,
  Text,
  spacing,
  useTheme,
} from '@/ui';

/**
 * The timeline follows the guidelines for human–AI interaction (Amershi et al., CHI 2019): it says
 * what the agent can and cannot do, leads each card with the conclusion in everyday words and how
 * sure the agent is, and keeps the explanation ("Why?") and the agent ("Ask") one tap away.
 */
function RelationshipCard({ entry }: { entry: IntelligenceEntry }) {
  const router = useRouter();
  const r = entry.relationship;
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const open = () => router.push(`/relationship/${encodeURIComponent(entry.merchant.id)}`);
  const ask = () => router.push({ pathname: '/chat', params: { q: `How am I doing with ${entry.merchant.displayName}?` } });
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${entry.merchant.displayName}: ${stateSentence(r.state)}`}
        accessibilityHint="Shows why the agent reached this conclusion"
        onPress={open}
        style={({ pressed }) => [styles.cardBody, pressed && styles.pressed]}>
        <CardHeader style={styles.cardHeader}>
          <View style={styles.titleRow}>
            <CardTitle>{entry.merchant.displayName}</CardTitle>
            <Badge variant={r.state === 'AT_RISK' || r.state === 'LAPSED' ? 'default' : 'secondary'}>{stateLabel(r.state)}</Badge>
          </View>
          <Text>{stateSentence(r.state)}</Text>
          <CardDescription>{routineSummary(explainable)}</CardDescription>
        </CardHeader>
        <CardContent>
          <View style={styles.confidenceRow}>
            <Text variant="muted">{confidenceLabel(r.confidence)}</Text>
            <Text variant="muted">{formatConfidence(r.confidence)}</Text>
          </View>
          <Progress value={r.confidence} label={`${confidenceLabel(r.confidence)}, ${formatConfidence(r.confidence)}`} />
          {entry.negativeEvent !== null ? (
            <Text variant="muted">{`Expected around ${formatDate(entry.negativeEvent.expectedAtMillis)}, not observed`}</Text>
          ) : null}
        </CardContent>
      </Pressable>
      <CardFooter style={styles.cardFooter}>
        <Button size="sm" variant="secondary" onPress={open} accessibilityHint="Shows the evidence and lets you correct it">
          Why?
        </Button>
        <Button size="sm" variant="outline" onPress={ask} accessibilityHint="Opens the chat with this question">
          Ask the agent
        </Button>
      </CardFooter>
    </Card>
  );
}

function Status() {
  const { mode, entries, progress } = useLifeGraph();
  const routines = entries.filter((e) => e.relationship.relationshipType === 'REGULAR').length;
  const parts = [routines === 0 ? 'No routines yet' : `${routines} ${routines === 1 ? 'routine' : 'routines'} followed`];
  if (mode === 'personal' && progress !== null) {
    if (progress.learning.length > 0) parts.push(`${progress.learning.length} learning`);
    if (progress.newPlaces.length > 0) parts.push(`${progress.newPlaces.length} to confirm`);
  }
  return <Text variant="muted">{parts.join(' · ')}</Text>;
}

function Header() {
  const router = useRouter();
  const { mode, entries, progress, error, exploreSample, showPersonal, retry } = useLifeGraph();
  const nothingYet = entries.length === 0 && (progress === null || progress.purchases === 0);
  return (
    <View style={styles.header}>
      <View style={styles.intro}>
        <Text variant="eyebrow">{mode === 'sample' ? 'Fictional sample' : 'On this iPhone'}</Text>
        <Text variant="title">What my agent knows</Text>
        <Status />
      </View>

      {mode === 'sample' ? (
        <Alert variant="muted">
          <AlertTitle>You are viewing the Coffee Lab sample</AlertTitle>
          <AlertDescription>Fictional purchases, evaluated on 27 March 2026. Nothing here touches your own memory.</AlertDescription>
          <Button size="sm" variant="secondary" onPress={showPersonal} style={styles.alertAction}>
            Back to my memory
          </Button>
        </Alert>
      ) : (
        <Alert>
          <AlertTitle>What your agent does</AlertTitle>
          <AlertDescription>
            Learns your routines from purchases you record, tells you when one changes, and answers questions about a place.
            It cannot read your messages, bank or past purchases, and nothing leaves this iPhone.
          </AlertDescription>
        </Alert>
      )}

      <View style={styles.actions}>
        <Button onPress={() => router.push('/chat')}>Message your agent</Button>
        <Button variant="outline" onPress={() => router.push('/privacy')}>
          Privacy Center
        </Button>
      </View>

      {mode === 'personal' ? <MemoryProgressCard /> : null}

      {error !== null ? (
        <Alert>
          <AlertTitle>Memory could not be read</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <Button size="sm" onPress={retry} style={styles.alertAction}>
            Try again
          </Button>
        </Alert>
      ) : nothingYet && mode === 'personal' ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia>OX</EmptyMedia>
            <EmptyTitle>No routines yet</EmptyTitle>
            <EmptyDescription>
              Set up Apple Pay recording and your routines appear here after a few purchases at the same place. You can
              explore a fictional example first.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onPress={() => router.push('/wallet-setup')}>Set up Apple Pay recording</Button>
            <Button variant="outline" onPress={exploreSample}>
              Explore the Coffee Lab sample
            </Button>
          </EmptyContent>
        </Empty>
      ) : entries.length > 0 ? (
        <Text variant="eyebrow" accessibilityRole="header">
          Places
        </Text>
      ) : null}
    </View>
  );
}

function Footer() {
  const { mode, entries, exploreSample } = useLifeGraph();
  if (mode !== 'personal' || entries.length === 0) return null;
  return (
    <View style={styles.footer}>
      <Button variant="ghost" onPress={exploreSample}>
        Explore the Coffee Lab sample
      </Button>
    </View>
  );
}

export default function Timeline() {
  const theme = useTheme();
  const { entries } = useLifeGraph();
  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      data={entries}
      keyExtractor={(entry) => entry.merchant.id}
      ListHeaderComponent={Header}
      ListFooterComponent={Footer}
      ItemSeparatorComponent={Gap}
      renderItem={({ item }) => <RelationshipCard entry={item} />}
    />
  );
}

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  content: { padding: spacing[5] },
  header: { gap: spacing[5], paddingBottom: spacing[4] },
  intro: { gap: spacing[1] },
  actions: { gap: spacing[3] },
  alertAction: { alignSelf: 'flex-start', marginTop: spacing[2] },
  cardBody: { gap: spacing[4] },
  cardHeader: { gap: spacing[2] },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing[2] },
  confidenceRow: { flexDirection: 'row', justifyContent: 'space-between' },
  cardFooter: { flexWrap: 'wrap' },
  gap: { height: spacing[4] },
  footer: { paddingTop: spacing[6], alignItems: 'center' },
  pressed: { opacity: 0.7 },
});
