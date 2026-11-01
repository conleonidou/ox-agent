import { FlashList } from '@shopify/flash-list';
import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert as NativeAlert, ScrollView, StyleSheet, View } from 'react-native';

import type { IntelligenceEntry, MerchantEvent } from '@/core/model';
import {
  analysisOf,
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
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Separator,
  Text,
  haptic,
  spacing,
  useTheme,
} from '@/ui';

/**
 * A place, read top to bottom: what the agent concluded, the partner offer if any, why it thinks so,
 * and the purchases behind it (each removable). Statistics are behind "Show details".
 */
function Summary({ entry, sample }: { entry: IntelligenceEntry; sample: boolean }) {
  const router = useRouter();
  const { leadMatch, subscriptions } = useLifeGraph();
  const [details, setDetails] = useState(false);
  const r = entry.relationship;
  const f = r.features;
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const analysis = analysisOf(explainable);
  const negative = entry.negativeEvent;
  const offer = leadMatch(entry);
  const subscribed = offer !== null && subscriptions.some((c) => c.merchantId === entry.merchant.id && c.recipientId === offer.partner.id);
  return (
    <View style={styles.sections}>
      <View style={styles.intro}>
        {sample ? <Text variant="muted">Fictional example</Text> : null}
        <Text variant="display" accessibilityRole="header">
          {entry.merchant.displayName}
        </Text>
        <Text variant="heading">{stateSentence(r.state)}</Text>
        <Text variant="muted">{`${routineSummary(explainable)} · ${formatConfidence(r.confidence)} confident`}</Text>
      </View>

      {offer !== null ? (
        <View style={styles.offer}>
          <View style={styles.offerText}>
            <Text variant="heading">{subscribed ? 'Subscribed to offers' : `Offers from ${offer.partner.displayName}`}</Text>
            <Text variant="muted">{subscribed ? 'On this iPhone only. Nothing has been sent.' : 'You review the exact text first.'}</Text>
          </View>
          <Button
            size="sm"
            variant={subscribed ? 'outline' : 'default'}
            onPress={() => router.push(`/lead/${encodeURIComponent(entry.merchant.id)}`)}>
            {subscribed ? 'Review' : 'Subscribe'}
          </Button>
        </View>
      ) : null}

      <View style={styles.intro}>
        <Text variant="heading" accessibilityRole="header">
          Why
        </Text>
        <Text>{explanation(explainable)}</Text>
        {negative !== null ? <Text>{`A purchase expected around ${formatDate(negative.expectedAtMillis)} was not observed.`}</Text> : null}
        <Text variant="muted">A missing record doesn’t prove you made no purchase.</Text>
        <Button size="sm" variant="ghost" onPress={() => setDetails((d) => !d)} accessibilityState={{ expanded: details }}>
          {details ? 'Hide details' : 'Show details'}
        </Button>
        {details ? (
          <View style={styles.details}>
            <Text variant="muted">{`${typeLabel(r.relationshipType)} · ${stateLabel(r.state)} · evaluated ${formatDate(r.updatedAtMillis)}`}</Text>
            <Text variant="muted">{`Purchases · 30 days: ${f.eventCount30d} · 90 days: ${f.eventCount90d} · 365 days: ${f.eventCount365d}`}</Text>
            <Text variant="muted">{`Usual interval: ${formatInterval(analysis?.expectedIntervalHours ?? null)}`}</Text>
            <Text variant="muted">{`Median gap: ${formatInterval(f.medianIntervalHours)} · deviation ${formatInterval(f.intervalMadHours)}`}</Text>
            <Text variant="muted">{`Gap variance: ${analysis?.intervalVarianceHoursSquared != null ? `${formatNumber(analysis.intervalVarianceHoursSquared)} hours²` : 'Not established'}`}</Text>
            <Text variant="muted">{`Most frequent day: ${f.dominantDayOfWeek !== null ? dayName(f.dominantDayOfWeek) : 'No dominant day'} (UTC)`}</Text>
            <Text variant="muted">{`Regularity ${formatConfidence(f.regularityScore)} · confidence is a heuristic, not a probability`}</Text>
            <Text variant="muted">{`First ${formatDate(r.firstSeenAtMillis)} · last ${formatDate(r.lastSeenAtMillis)} · gap ${recency(r)}`}</Text>
          </View>
        ) : null}
      </View>

      <View style={styles.intro}>
        <Text variant="heading" accessibilityRole="header">
          Purchases
        </Text>
        <Text variant="muted">Remove any that isn’t yours and this is recalculated.</Text>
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
        <View key={candidate.id} style={styles.purchase}>
          <View style={styles.offerText}>
            <Text>{formatAmount(event.amountMinor, event.currency)}</Text>
            <Text variant="muted">{`${formatDate(event.occurredAtMillis)} · ${candidate.source === 'WALLET_SHORTCUT' ? 'Apple Pay' : candidate.source.toLowerCase().replace(/_/g, ' ')}`}</Text>
          </View>
          <Button
            size="sm"
            variant="ghost"
            onPress={() => confirmRemoval(candidate.id)}
            accessibilityLabel={`Not my purchase: ${formatAmount(event.amountMinor, event.currency)} on ${formatDate(event.occurredAtMillis)}`}>
            Not mine
          </Button>
        </View>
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
  sections: { gap: spacing[6], paddingBottom: spacing[2] },
  intro: { gap: spacing[2] },
  confidenceRow: { flexDirection: 'row', justifyContent: 'space-between' },
  offer: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  offerText: { flex: 1, gap: spacing[1] },
  details: { gap: spacing[1] },
  purchase: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
});
