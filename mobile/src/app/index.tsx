import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Briefing } from '@/components/briefing';
import { LearningCard, NewPlacesCard } from '@/components/memory-progress';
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
  PressableScale,
  Progress,
  Separator,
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
  const { subscriptions, leadMatch } = useLifeGraph();
  const subscribed = subscriptions.some((c) => c.merchantId === entry.merchant.id);
  // Partner offers live on the card itself; the tap opens the review of the exact text (guardrail 10).
  const offer = leadMatch(entry);
  const review = () => router.push(`/lead/${encodeURIComponent(entry.merchant.id)}`);
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const open = () => router.push(`/relationship/${encodeURIComponent(entry.merchant.id)}`);
  const ask = () => router.push({ pathname: '/chat', params: { q: `How am I doing with ${entry.merchant.displayName}?` } });
  return (
    <Card>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${entry.merchant.displayName}: ${stateSentence(r.state)}`}
        accessibilityHint="Shows why the agent reached this conclusion"
        onPress={open}
        style={styles.cardBody}>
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
      </PressableScale>
      {offer !== null ? (
        <>
          <Separator />
          <CardContent style={styles.offer}>
            <View style={styles.offerText}>
              <Text variant="heading">{subscribed ? 'Subscribed to offers' : `Offers from ${offer.partner.displayName}`}</Text>
              <Text variant="muted">
                {subscribed
                  ? 'On this iPhone only. Nothing has been sent.'
                  : `${offer.partner.demo ? 'Fictional partner · ' : ''}${offer.partner.purpose}. You review the exact text first.`}
              </Text>
            </View>
            <Button
              size="sm"
              variant={subscribed ? 'outline' : 'default'}
              onPress={review}
              accessibilityHint={subscribed ? 'Review or cancel your subscription' : 'Review the exact text before subscribing; nothing is sent'}>
              {subscribed ? 'Review' : 'Subscribe'}
            </Button>
          </CardContent>
        </>
      ) : null}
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

/** Places shows learned routines only; places still learning live in the Learning card. */
const isRoutine = (e: IntelligenceEntry) => e.relationship.relationshipType === 'REGULAR';

function Status() {
  const { entries, progress } = useLifeGraph();
  const routines = entries.filter(isRoutine).length;
  const parts = [`${routines} ${routines === 1 ? 'routine' : 'routines'} followed`];
  if (progress !== null && progress.learning.length > 0) parts.push(`${progress.learning.length} still learning`);
  return <Text variant="muted">{parts.join(' · ')}</Text>;
}

/**
 * Home, in the order the user needs it: what the agent says now, what needs a decision, then the
 * places, then quiet status. Navigation chrome (Privacy) lives in the header, not in the content.
 */
function Header() {
  const router = useRouter();
  const { mode, entries, progress, error, exploreSample, showPersonal, retry } = useLifeGraph();
  const nothingYet = entries.length === 0 && (progress === null || progress.purchases === 0);
  return (
    <View style={styles.header}>
      {mode === 'sample' ? (
        <Alert variant="muted">
          <AlertTitle>Coffee Lab sample</AlertTitle>
          <AlertDescription>Fictional purchases, evaluated on 27 March 2026. Nothing here touches your own memory.</AlertDescription>
          <Button size="sm" variant="secondary" onPress={showPersonal} style={styles.alertAction}>
            Back to my memory
          </Button>
        </Alert>
      ) : null}

      <Briefing />

      {mode === 'personal' ? <NewPlacesCard /> : null}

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
      ) : entries.some(isRoutine) ? (
        <View style={styles.sectionHeader}>
          <Text variant="title" accessibilityRole="header">
            Places
          </Text>
          <Status />
        </View>
      ) : null}
    </View>
  );
}

function Footer() {
  const { mode, entries, exploreSample } = useLifeGraph();
  return (
    <View style={styles.footer}>
      {mode === 'personal' ? <LearningCard /> : null}
      {mode === 'personal' && entries.length > 0 ? (
        <Button variant="ghost" onPress={exploreSample} style={styles.centered}>
          Explore the Coffee Lab sample
        </Button>
      ) : null}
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
      data={entries.filter(isRoutine)}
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
  header: { gap: spacing[6], paddingBottom: spacing[4] },
  sectionHeader: { gap: spacing[1], paddingTop: spacing[2] },
  centered: { alignSelf: 'center' },
  alertAction: { alignSelf: 'flex-start', marginTop: spacing[2] },
  cardBody: { gap: spacing[4] },
  cardHeader: { gap: spacing[2] },
  offer: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  offerText: { flex: 1, gap: spacing[1] },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing[2] },
  confidenceRow: { flexDirection: 'row', justifyContent: 'space-between' },
  cardFooter: { flexWrap: 'wrap' },
  gap: { height: spacing[4] },
  footer: { paddingTop: spacing[6], gap: spacing[6] },
});
