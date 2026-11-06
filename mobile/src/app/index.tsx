import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Briefing } from '@/components/briefing';
import { NewPlacesCard, UnreadPurchasesCard } from '@/components/memory-progress';
import { PlacesMap } from '@/components/places-map';
import { SetupCard } from '@/components/setup-card';
import { LEAD_MIN_PURCHASES_365D } from '@/core/leads';
import type { IntelligenceEntry } from '@/core/model';
import { formatInterval, stateSentence } from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Monogram, PressableScale, Separator, Text, initial, radius, spacing, useTheme } from '@/ui';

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
 * A place is a stroked card: its letter, name and one line. Details,
 * evidence and corrections live on the place itself. The only extra action is Subscribe, where a
 * partner offer applies.
 */
function PlaceCard({ entry }: { entry: IntelligenceEntry }) {
  const theme = useTheme();
  const router = useRouter();
  const { subscriptions, leadMatch, memoryParams } = useLifeGraph();
  const offer = leadMatch(entry);
  const subscribed = subscriptions.some((c) => c.merchantId === entry.merchant.id);
  const line = subscribed ? `${placeLine(entry)} · subscribed` : placeLine(entry);
  return (
    <PressableScale
      style={[styles.card, { borderColor: theme.ring, backgroundColor: theme.card }]}
      accessibilityRole="button"
      accessibilityLabel={`${entry.merchant.displayName}. ${line}`}
      accessibilityHint="Opens this place"
      onPress={() => router.push({ pathname: '/relationship/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams } })}>
      <View style={styles.cardTop}>
        <Monogram label={initial(entry.merchant.displayName)} />
        <View style={styles.cardText}>
          <Text variant="heading" numberOfLines={1}>
            {entry.merchant.displayName}
          </Text>
          <Text variant="muted" numberOfLines={2}>
            {line}
          </Text>
        </View>
        <Text variant="heading" style={{ color: theme.mutedForeground }} accessibilityElementsHidden importantForAccessibility="no">
          ›
        </Text>
      </View>
      {offer !== null && !subscribed ? (
        <Button
          size="sm"
          onPress={() => router.push({ pathname: '/lead/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams } })}
          accessibilityHint="Review the exact text first; nothing is sent">
          {`Subscribe to ${offer.partner.displayName}`}
        </Button>
      ) : null}
    </PressableScale>
  );
}

/**
 * The places, routines first, split by where they show: on the map when the map may show and OX
 * knows where the place is, otherwise in the list (docs/places-map-design.md, section 3).
 */
function usePlaces(): { mapped: IntelligenceEntry[]; listed: IntelligenceEntry[] } {
  const { entries, mapDecision, placePins } = useLifeGraph();
  const sorted = [...entries].sort(
    (a, b) => Number(a.relationship.relationshipType !== 'REGULAR') - Number(b.relationship.relationshipType !== 'REGULAR'),
  );
  if (mapDecision.kind !== 'ALLOW') return { mapped: [], listed: sorted };
  const mapped = sorted.filter((e) => placePins.has(e.merchant.id));
  return { mapped, listed: sorted.filter((e) => !mapped.includes(e)) };
}

/**
 * Home: what OX says now over what it knows, anything that needs a yes or no, then the places: the
 * map of the ones OX can place, and a list of the rest. Asking OX is always one tap away at the bottom.
 */
function Header() {
  const router = useRouter();
  const { mode, entries, progress, error, retry } = useLifeGraph();
  const { mapped, listed } = usePlaces();
  const nothingYet = entries.length === 0 && (progress === null || progress.purchases === 0);
  return (
    <View style={styles.header}>
      {mode === 'sample' ? <Text variant="muted">Coffee Lab is fictional; your own memory is untouched.</Text> : null}

      <Briefing />

      <SetupCard />

      {mode === 'personal' ? <NewPlacesCard /> : null}
      <UnreadPurchasesCard />

      {error !== null ? (
        <View style={styles.message}>
          <Text>{error}</Text>
          <Button size="sm" variant="outline" onPress={retry} style={styles.start}>
            Try again
          </Button>
        </View>
      ) : nothingYet && mode === 'personal' ? (
        <View style={styles.message}>
          <Text variant="muted">Your places appear here after a few purchases. To see what OX does with them first:</Text>
          <Button variant="outline" onPress={() => router.push('/example')}>
            Explore a fictional example
          </Button>
        </View>
      ) : entries.length > 0 ? (
        <Text variant="title" accessibilityRole="header">
          Places
        </Text>
      ) : null}

      {error === null && mapped.length > 0 ? <PlacesMap entries={mapped} /> : null}

      {error === null && mapped.length > 0 && listed.length > 0 ? (
        <View style={styles.message}>
          <Text variant="heading" accessibilityRole="header">
            Not on the map yet
          </Text>
          <Text variant="muted">OX pins a place once you’ve paid there with Apple Pay during a recorded visit.</Text>
        </View>
      ) : null}
    </View>
  );
}

function Footer() {
  const router = useRouter();
  const { mode, entries } = useLifeGraph();
  if (mode !== 'personal' || entries.length === 0) return null;
  return (
    <View style={styles.footer}>
      <Button size="sm" variant="outline" onPress={() => router.push('/wallet-setup')}>
        Apple Pay recording
      </Button>
      <Button size="sm" variant="outline" onPress={() => router.push('/visit-setup')}>
        Visit recording
      </Button>
      <Button size="sm" variant="outline" onPress={() => router.push('/example')}>
        Fictional example
      </Button>
    </View>
  );
}

/** Always at the bottom of home: one tap opens the conversation with the keyboard up. */
function AskBar() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { memoryParams } = useLifeGraph();
  return (
    <View pointerEvents="box-none" style={[styles.dock, { backgroundColor: theme.background }]}>
      <Separator />
      <View pointerEvents="box-none" style={[styles.dockInner, { paddingBottom: Math.max(insets.bottom, spacing[3]) }]}>
        <PressableScale
          style={[styles.ask, { borderColor: theme.ring, backgroundColor: theme.card, shadowColor: theme.foreground }]}
          accessibilityRole="button"
          accessibilityLabel="Ask OX"
          accessibilityHint="Opens the conversation"
          onPress={() => router.push({ pathname: '/chat', params: { focus: '1', ...memoryParams } })}>
          <Monogram label="OX" size={32} />
          <Text variant="muted" style={styles.askText}>
            Ask OX about a place
          </Text>
          <View style={[styles.send, { backgroundColor: theme.primary }]}>
            <Text style={[styles.arrow, { color: theme.primaryForeground }]}>↑</Text>
          </View>
        </PressableScale>
      </View>
    </View>
  );
}

/** The places screen for whichever memory encloses it: home (personal) or the fictional example. */
export function Places() {
  const insets = useSafeAreaInsets();
  const { listed } = usePlaces();
  return (
    // The list is the screen's first view, so the native large title collapses as it scrolls instead
    // of staying put while the cards slide under it.
    <>
      <FlashList
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: spacing[5], paddingBottom: ASK_HEIGHT + insets.bottom + spacing[6] }}
        data={listed}
        keyExtractor={(entry) => entry.merchant.id}
        ListHeaderComponent={Header}
        ListFooterComponent={Footer}
        ItemSeparatorComponent={Gap}
        renderItem={({ item }) => <PlaceCard entry={item} />}
      />
      <AskBar />
    </>
  );
}

export default function Home() {
  return <Places />;
}

function Gap() {
  return <View style={styles.gap} />;
}

const ASK_HEIGHT = 56;
const styles = StyleSheet.create({
  header: { gap: spacing[6], paddingBottom: spacing[4] },
  message: { gap: spacing[3] },
  start: { alignSelf: 'flex-start' },
  card: { borderWidth: 1, borderRadius: radius['2xl'], padding: spacing[4], gap: spacing[3] },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  cardText: { flex: 1, gap: 2 },
  gap: { height: spacing[3] },
  footer: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[3], paddingTop: spacing[6] },
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  dockInner: { paddingHorizontal: spacing[4], paddingTop: spacing[3] },
  ask: {
    minHeight: ASK_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    borderWidth: 1,
    borderRadius: ASK_HEIGHT / 2,
    paddingLeft: spacing[3],
    paddingRight: spacing[2],
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  askText: { flex: 1, fontSize: 17 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  arrow: { fontSize: 20, lineHeight: 22, fontWeight: '700' },
});
