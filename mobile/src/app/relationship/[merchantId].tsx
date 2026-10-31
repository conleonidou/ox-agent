import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import type { MerchantEvent } from '@/core/model';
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
  stateLabel,
  typeLabel,
} from '@/core/presentation';
import type { IntelligenceEntry } from '@/data/repositories';
import { useLifeGraph } from '@/state/life-graph';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Separator, Text, spacing, useTheme } from '@/ui';

function Summary({ entry, sample }: { entry: IntelligenceEntry; sample: boolean }) {
  const r = entry.relationship;
  const f = r.features;
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const analysis = analysisOf(explainable);
  const negative = entry.negativeEvent;
  return (
    <View style={styles.sections}>
      <View style={styles.intro}>
        {sample ? <Text variant="eyebrow">Fictional sample · 27 March 2026</Text> : null}
        <Text variant="title" accessibilityRole="header">
          {entry.merchant.displayName}
        </Text>
        <Text variant="heading">{`${typeLabel(r.relationshipType)} · ${stateLabel(r.state)}`}</Text>
        <Text variant="eyebrow">{`Evaluated ${formatDate(r.updatedAtMillis)}`}</Text>
      </View>

      <Card>
        <CardHeader>
          <CardTitle>Why this conclusion?</CardTitle>
        </CardHeader>
        <CardContent>
          <Text>{explanation(explainable)}</Text>
          {negative !== null ? (
            <>
              <Text variant="heading">Expected purchase not observed</Text>
              <Text>{`Due by ${formatDate(negative.expectedAtMillis)} · ${negative.severity.toLowerCase()} deviation`}</Text>
            </>
          ) : null}
          <CardDescription>
            A missing observation does not prove that you made no purchase. Purchases alone do not establish a physical visit.
          </CardDescription>
        </CardContent>
      </Card>

      <View style={styles.intro}>
        <Text variant="heading" accessibilityRole="header">
          Pattern details
        </Text>
        <Text>{`Purchases · 30 days: ${f.eventCount30d} · 90 days: ${f.eventCount90d} · 365 days: ${f.eventCount365d}`}</Text>
        <Text>{`Usual interval: ${formatInterval(analysis?.expectedIntervalHours ?? null)}`}</Text>
        <Text>{`Median gap: ${formatInterval(f.medianIntervalHours)}`}</Text>
        <Text>{`Median gap deviation: ${formatInterval(f.intervalMadHours)}`}</Text>
        <Text>{`Gap variance: ${analysis?.intervalVarianceHoursSquared != null ? `${formatNumber(analysis.intervalVarianceHoursSquared)} hours²` : 'Not established'}`}</Text>
        <Text>{`Most frequent day: ${f.dominantDayOfWeek !== null ? dayName(f.dominantDayOfWeek) : 'No dominant day'} (UTC)`}</Text>
        <Text>{`Regularity score: ${formatConfidence(f.regularityScore)}`}</Text>
        <Text>{`Confidence: ${formatConfidence(r.confidence)} · heuristic, not a probability`}</Text>
        <Text>{`First interaction: ${formatDate(r.firstSeenAtMillis)}`}</Text>
        <Text>{`Last interaction: ${formatDate(r.lastSeenAtMillis)}`}</Text>
        <Text>{`Gap at evaluation: ${recency(r)}`}</Text>
      </View>

      <Separator />
      <View style={styles.intro}>
        <Text variant="heading" accessibilityRole="header">
          Supporting observations
        </Text>
        <Text variant="muted">{`${entry.observations.length} local records · newest first. Each purchase below links to its source.`}</Text>
      </View>
    </View>
  );
}

function Evidence({ entry, event }: { entry: IntelligenceEntry; event: MerchantEvent }) {
  return (
    <View style={styles.evidence}>
      <Text variant="eyebrow">{formatDate(event.occurredAtMillis)}</Text>
      <Text variant="heading">{`Purchase · ${formatAmount(event.amountMinor, event.currency)}`}</Text>
      {entry.observations
        .filter((o) => event.observationIds.includes(o.candidate.id))
        .map(({ candidate }) => (
          <View key={candidate.id} style={styles.source}>
            <Text>{candidate.normalized.merchant_descriptor ?? entry.merchant.displayName}</Text>
            <Text variant="muted">{`Source: ${candidate.source.toLowerCase()} · ${candidate.sourcePackage ?? 'No source app'}`}</Text>
            <Text variant="muted">{`Observation: ${candidate.id}`}</Text>
            <Text variant="muted">{`Extraction confidence: ${formatConfidence(candidate.confidence)}`}</Text>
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
      <View style={[styles.content, styles.sections, { backgroundColor: theme.background, flex: 1 }]}>
        <Badge variant="outline">Unavailable</Badge>
        <Text variant="title">Relationship unavailable</Text>
        <Text variant="muted">
          {error ?? 'Its supporting evidence may have been removed. Return to your memory to see current relationships.'}
        </Text>
      </View>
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
  sections: { gap: spacing[6], paddingBottom: spacing[4] },
  intro: { gap: spacing[2] },
  evidence: { gap: spacing[2], paddingVertical: spacing[3] },
  source: { gap: spacing[1] },
});
