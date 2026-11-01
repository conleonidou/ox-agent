import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert as NativeAlert, ScrollView, StyleSheet, View } from 'react-native';

import type { IntelligenceEntry, MerchantEvent } from '@/core/model';
import {
  analysisOf,
  confidenceLabel,
  dayName,
  explanation,
  formatAmount,
  formatConfidence,
  formatDate,
  formatInterval,
  formatNumber,
  recency,
  routineSummary,
  stateLabel,
  stateSentence,
  typeLabel,
} from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Progress,
  Separator,
  Text,
  haptic,
  spacing,
  useTheme,
} from '@/ui';

/**
 * Why the agent concluded what it did, and how to correct it: the explanation comes from the stored
 * relationship and its supporting events only (never a model), and each supporting purchase can be
 * removed, which recomputes the conclusion (guardrail 8).
 */
/** A partner's subscription for this place, when its evidence qualifies. Nothing is shared by showing it. */
function Offers({ entry }: { entry: IntelligenceEntry }) {
  const router = useRouter();
  const { leadMatch, subscriptions } = useLifeGraph();
  const match = leadMatch(entry);
  if (match === null) return null;
  const subscribed = subscriptions.some((c) => c.merchantId === entry.merchant.id && c.recipientId === match.partner.id);
  const open = () => router.push(`/lead/${encodeURIComponent(entry.merchant.id)}`);
  return (
    <Card>
      <CardHeader>
        {match.partner.demo ? <Badge variant="secondary">Fictional partner</Badge> : null}
        <CardTitle>{`Offers from ${match.partner.displayName}`}</CardTitle>
        <CardDescription>
          {subscribed
            ? 'Subscribed, on this iPhone only. Nothing has been sent.'
            : `${match.partner.displayName} is a partner. Subscribe to say you’d like to hear about ${match.partner.purpose.toLowerCase()}; you review the exact text first.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button size="sm" variant={subscribed ? 'outline' : 'default'} style={styles.ask} onPress={open}>
          {subscribed ? 'Review subscription' : 'Subscribe'}
        </Button>
      </CardContent>
    </Card>
  );
}

function Summary({ entry, sample }: { entry: IntelligenceEntry; sample: boolean }) {
  const router = useRouter();
  const r = entry.relationship;
  const f = r.features;
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const analysis = analysisOf(explainable);
  const negative = entry.negativeEvent;
  return (
    <View style={styles.sections}>
      <View style={styles.intro}>
        {sample ? <Badge variant="secondary">Fictional sample · 27 March 2026</Badge> : null}
        <Text variant="display" accessibilityRole="header">
          {entry.merchant.displayName}
        </Text>
        <Text variant="heading">{stateSentence(r.state)}</Text>
        <Text variant="muted">{routineSummary(explainable)}</Text>
        <View style={styles.confidenceRow}>
          <Text variant="muted">{confidenceLabel(r.confidence)}</Text>
          <Text variant="muted">{formatConfidence(r.confidence)}</Text>
        </View>
        <Progress value={r.confidence} label={`${confidenceLabel(r.confidence)}, ${formatConfidence(r.confidence)}`} />
        <Button
          size="sm"
          variant="outline"
          style={styles.ask}
          onPress={() => router.push({ pathname: '/chat', params: { q: `How am I doing with ${entry.merchant.displayName}?` } })}>
          Ask the agent about this
        </Button>
      </View>

      <Offers entry={entry} />

      <Card>
        <CardHeader>
          <CardTitle>Why the agent thinks this</CardTitle>
        </CardHeader>
        <CardContent>
          <Text>{explanation(explainable)}</Text>
          {negative !== null ? (
            <Text>{`An expected purchase around ${formatDate(negative.expectedAtMillis)} was not observed (${negative.severity.toLowerCase()} deviation).`}</Text>
          ) : null}
          <CardDescription>
            A missing record does not prove you made no purchase, and a purchase does not prove a visit. Confidence is a heuristic, not a probability.
          </CardDescription>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pattern details</CardTitle>
          <CardDescription>{`${typeLabel(r.relationshipType)} · ${stateLabel(r.state)} · evaluated ${formatDate(r.updatedAtMillis)}`}</CardDescription>
        </CardHeader>
        <CardContent>
          <Text variant="muted">{`Purchases · 30 days: ${f.eventCount30d} · 90 days: ${f.eventCount90d} · 365 days: ${f.eventCount365d}`}</Text>
          <Text variant="muted">{`Usual interval: ${formatInterval(analysis?.expectedIntervalHours ?? null)}`}</Text>
          <Text variant="muted">{`Median gap: ${formatInterval(f.medianIntervalHours)} · deviation ${formatInterval(f.intervalMadHours)}`}</Text>
          <Text variant="muted">{`Gap variance: ${analysis?.intervalVarianceHoursSquared != null ? `${formatNumber(analysis.intervalVarianceHoursSquared)} hours²` : 'Not established'}`}</Text>
          <Text variant="muted">{`Most frequent day: ${f.dominantDayOfWeek !== null ? dayName(f.dominantDayOfWeek) : 'No dominant day'} (UTC)`}</Text>
          <Text variant="muted">{`Regularity: ${formatConfidence(f.regularityScore)}`}</Text>
          <Text variant="muted">{`First ${formatDate(r.firstSeenAtMillis)} · last ${formatDate(r.lastSeenAtMillis)} · gap ${recency(r)}`}</Text>
        </CardContent>
      </Card>

      <View style={styles.intro}>
        <Text variant="heading" accessibilityRole="header">
          Purchases behind this
        </Text>
        <Text variant="muted">
          {`${entry.observations.length} records on this iPhone, newest first. Remove any that isn’t yours and the conclusion is recalculated.`}
        </Text>
      </View>
    </View>
  );
}

function Evidence({ entry, event }: { entry: IntelligenceEntry; event: MerchantEvent }) {
  const { deletePurchase } = useLifeGraph();
  const sources = entry.observations.filter((o) => event.observationIds.includes(o.candidate.id));
  const confirmRemoval = (observationId: string) =>
    NativeAlert.alert(
      'Remove this purchase?',
      'It is deleted from your memory, with everything derived from it. The routine is recalculated without it. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          onPress: () => {
            haptic.remove();
            deletePurchase(observationId);
          },
        },
      ],
    );
  return (
    <View>
      {sources.map(({ candidate }) => (
        <Item key={candidate.id}>
          <ItemContent>
            <ItemTitle>{`${formatAmount(event.amountMinor, event.currency)} · ${formatDate(event.occurredAtMillis)}`}</ItemTitle>
            <ItemDescription>{`${candidate.normalized.merchant_descriptor ?? entry.merchant.displayName} · ${candidate.source === 'WALLET_SHORTCUT' ? 'Apple Pay' : candidate.source.toLowerCase().replace(/_/g, ' ')} · read with ${formatConfidence(candidate.confidence)} confidence`}</ItemDescription>
            <Text variant="eyebrow">{`Record ${candidate.id}`}</Text>
          </ItemContent>
          <ItemActions>
            <Button
              size="sm"
              variant="outline"
              onPress={() => confirmRemoval(candidate.id)}
              accessibilityLabel={`Not my purchase: ${formatAmount(event.amountMinor, event.currency)} on ${formatDate(event.occurredAtMillis)}`}>
              Not my purchase
            </Button>
          </ItemActions>
        </Item>
      ))}
      <Separator />
    </View>
  );
}

export default function RelationshipDetail() {
  const theme = useTheme();
  const { merchantId } = useLocalSearchParams<{ merchantId: string }>();
  const { entries, mode, error } = useLifeGraph();
  const entry = entries.find((e) => e.merchant.id === merchantId);

  if (entry === undefined) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>This routine is no longer in your memory</EmptyTitle>
            <EmptyDescription>
              {error ?? 'Its supporting purchases may have been removed. Go back to see what your agent knows now.'}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </ScrollView>
    );
  }

  const supported = new Set(entry.relationship.observationIds);
  const events = entry.events
    .filter((e) => e.observationIds.some((id) => supported.has(id)))
    .sort((a, b) => b.occurredAtMillis - a.occurredAtMillis || (a.id < b.id ? -1 : 1));

  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      data={events}
      keyExtractor={(event) => event.id}
      ListHeaderComponent={<Summary entry={entry} sample={mode === 'sample'} />}
      renderItem={({ item }) => <Evidence entry={entry} event={item} />}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5] },
  sections: { gap: spacing[5], paddingBottom: spacing[2] },
  intro: { gap: spacing[2] },
  confidenceRow: { flexDirection: 'row', justifyContent: 'space-between' },
  ask: { alignSelf: 'flex-start', marginTop: spacing[2] },
});
