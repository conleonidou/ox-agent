import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Briefing } from '@/components/briefing';
import { NewPlacesCard } from '@/components/memory-progress';
import { LEAD_MIN_PURCHASES_365D } from '@/core/leads';
import type { IntelligenceEntry } from '@/core/model';
import { formatInterval, stateSentence } from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import { Button, PressableScale, Separator, Text, spacing, useTheme } from '@/ui';

/** One line per place: the conclusion in everyday words, and its rhythm once one is learned. */
function placeLine(entry: IntelligenceEntry): string {
  const r = entry.relationship;
  if (r.relationshipType !== 'REGULAR') {
    return `Learning · ${Math.min(entry.events.length, LEAD_MIN_PURCHASES_365D)} of about ${LEAD_MIN_PURCHASES_365D} purchases`;
  }
  const rhythm = r.features.medianIntervalHours === null ? null : `about every ${formatInterval(r.features.medianIntervalHours)}`;
  return rhythm === null ? stateSentence(r.state) : `${stateSentence(r.state)} · ${rhythm}`;
}

/**
 * A place is a name and one line. Details, evidence and corrections live on the place itself, one
 * tap away. The only extra action on a row is Subscribe, where a partner offer applies.
 */
function PlaceRow({ entry }: { entry: IntelligenceEntry }) {
  const router = useRouter();
  const { subscriptions, leadMatch } = useLifeGraph();
  const offer = leadMatch(entry);
  const subscribed = subscriptions.some((c) => c.merchantId === entry.merchant.id);
  const line = subscribed ? `${placeLine(entry)} · subscribed` : placeLine(entry);
  return (
    <View style={styles.row}>
      <View style={styles.rowFill}>
        <PressableScale
          style={styles.rowMain}
          accessibilityRole="button"
          accessibilityLabel={`${entry.merchant.displayName}. ${line}`}
          accessibilityHint="Opens this place"
          onPress={() => router.push(`/relationship/${encodeURIComponent(entry.merchant.id)}`)}>
          <Text variant="heading">{entry.merchant.displayName}</Text>
          <Text variant="muted" numberOfLines={2}>
            {line}
          </Text>
        </PressableScale>
      </View>
      {offer !== null && !subscribed ? (
        <Button
          size="sm"
          onPress={() => router.push(`/lead/${encodeURIComponent(entry.merchant.id)}`)}
          accessibilityHint="Review the exact text first; nothing is sent">
          Subscribe
        </Button>
      ) : (
        <Text variant="muted" accessibilityElementsHidden importantForAccessibility="no">
          ›
        </Text>
      )}
    </View>
  );
}

/**
 * Home, kept deliberately quiet: what the agent says now, anything that needs a yes or no, then one
 * plain list of places (routines first, then places still being learned).
 */
function Header() {
  const router = useRouter();
  const { mode, entries, progress, error, exploreSample, showPersonal, retry } = useLifeGraph();
  const nothingYet = entries.length === 0 && (progress === null || progress.purchases === 0);
  return (
    <View style={styles.header}>
      {mode === 'sample' ? (
        <View style={styles.sampleBar}>
          <Text variant="muted">Fictional example</Text>
          <Button size="sm" variant="ghost" onPress={showPersonal}>
            Back to my memory
          </Button>
        </View>
      ) : null}

      <Briefing />

      {mode === 'personal' ? <NewPlacesCard /> : null}

      {error !== null ? (
        <View style={styles.message}>
          <Text>{error}</Text>
          <Button size="sm" variant="outline" onPress={retry} style={styles.start}>
            Try again
          </Button>
        </View>
      ) : nothingYet && mode === 'personal' ? (
        <View style={styles.message}>
          <Text variant="heading">Start with Apple Pay</Text>
          <Text variant="muted">Your places appear here after a few purchases. Nothing leaves this iPhone.</Text>
          <Button onPress={() => router.push('/wallet-setup')}>Set up Apple Pay recording</Button>
          <Button variant="ghost" onPress={exploreSample} style={styles.start}>
            Or explore a fictional example
          </Button>
        </View>
      ) : entries.length > 0 ? (
        <Text variant="title" accessibilityRole="header">
          Places
        </Text>
      ) : null}
    </View>
  );
}

function Footer() {
  const router = useRouter();
  const { mode, entries, exploreSample } = useLifeGraph();
  if (mode !== 'personal' || entries.length === 0) return null;
  return (
    <View style={styles.footer}>
      <Button size="sm" variant="ghost" onPress={() => router.push('/wallet-setup')}>
        Apple Pay recording
      </Button>
      <Button size="sm" variant="ghost" onPress={exploreSample}>
        Fictional example
      </Button>
    </View>
  );
}

export default function Home() {
  const theme = useTheme();
  const { entries } = useLifeGraph();
  const places = [...entries].sort(
    (a, b) => Number(a.relationship.relationshipType !== 'REGULAR') - Number(b.relationship.relationshipType !== 'REGULAR'),
  );
  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={styles.content}
      data={places}
      keyExtractor={(entry) => entry.merchant.id}
      ListHeaderComponent={Header}
      ListFooterComponent={Footer}
      ItemSeparatorComponent={Separator}
      renderItem={({ item }) => <PlaceRow entry={item} />}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing[5] },
  header: { gap: spacing[6], paddingBottom: spacing[2] },
  sampleBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  message: { gap: spacing[3] },
  start: { alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[4] },
  rowFill: { flex: 1 },
  rowMain: { gap: spacing[1] },
  footer: { flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing[6] },
});
