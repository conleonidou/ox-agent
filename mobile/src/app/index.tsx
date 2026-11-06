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
import {
  Button,
  Card,
  CardContent,
  CardFooter,
  Chevron,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Footnote,
  GlassSurface,
  LinkRow,
  Monogram,
  PressableScale,
  SectionHeader,
  Separator,
  Text,
  initial,
  radius,
  spacing,
  useTheme,
} from '@/ui';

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
 * A place is a white row card: its letter, name, one line and a chevron, since it opens the place
 * (HIG Lists and tables: a disclosure indicator for drill-down). Details, evidence and corrections
 * live on the place itself. The only extra action is Subscribe, a compact capsule, where a partner
 * offer applies.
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
      style={[styles.card, { backgroundColor: theme.card }]}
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
        <Chevron />
      </View>
      {offer !== null && !subscribed ? (
        <Button
          size="sm"
          style={styles.start}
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
      {mode === 'sample' ? <Footnote>Coffee Lab is fictional; your own memory is untouched.</Footnote> : null}

      <Briefing />

      <SetupCard />

      {mode === 'personal' ? <NewPlacesCard /> : null}
      <UnreadPurchasesCard />

      {error !== null ? (
        <Card>
          <CardContent>
            <Text>{error}</Text>
          </CardContent>
          <CardFooter>
            <Button size="sm" variant="secondary" onPress={retry}>
              Try again
            </Button>
          </CardFooter>
        </Card>
      ) : nothingYet && mode === 'personal' ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia label="OX" />
            <EmptyTitle>No places yet</EmptyTitle>
            <EmptyDescription>Your places appear here after a few purchases. To see what OX does with them first, explore the fictional example.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onPress={() => router.push('/example')}>Explore a fictional example</Button>
          </EmptyContent>
        </Empty>
      ) : entries.length > 0 ? (
        <SectionHeader title="Places" />
      ) : null}

      {error === null && mapped.length > 0 ? <PlacesMap entries={mapped} /> : null}

      {error === null && mapped.length > 0 && listed.length > 0 ? (
        <SectionHeader title="Not on the map yet" description="OX pins a place once you’ve paid there with Apple Pay during a recorded visit." />
      ) : null}
    </View>
  );
}

/** The ways OX learns and the example, as a grouped list of rows that each open a sheet or screen. */
function Footer() {
  const router = useRouter();
  const { mode, entries } = useLifeGraph();
  if (mode !== 'personal' || entries.length === 0) return null;
  const rows = [
    { title: 'Apple Pay recording', route: '/wallet-setup' as const },
    { title: 'Visit recording', route: '/visit-setup' as const },
    { title: 'Fictional example', route: '/example' as const },
  ];
  return (
    <Card style={styles.footer}>
      <CardContent style={styles.rows}>
        {rows.map((row, i) => (
          <View key={row.title}>
            {i > 0 ? <Separator /> : null}
            <LinkRow title={row.title} onPress={() => router.push(row.route)} />
          </View>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * Always at the bottom of home, floating over the places: one tap opens the conversation with the
 * keyboard up. A Liquid Glass capsule where iOS has it, so the content scrolls visibly beneath (HIG
 * Materials: Liquid Glass for controls floating above content).
 */
function AskBar() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { memoryParams } = useLifeGraph();
  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: Math.max(insets.bottom, spacing[3]) }]}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Ask OX"
        accessibilityHint="Opens the conversation"
        onPress={() => router.push({ pathname: '/chat', params: { focus: '1', ...memoryParams } })}>
        <GlassSurface interactive style={styles.ask}>
          <Monogram label="OX" size={32} filled />
          <Text variant="muted" style={styles.askText} numberOfLines={1}>
            Ask OX about a place
          </Text>
          <View style={[styles.send, { backgroundColor: theme.primary }]}>
            <Text style={[styles.arrow, { color: theme.primaryForeground }]}>↑</Text>
          </View>
        </GlassSurface>
      </PressableScale>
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
        contentContainerStyle={{ paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: ASK_HEIGHT + insets.bottom + spacing[8] }}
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
  header: { gap: spacing[5], paddingBottom: spacing[3] },
  start: { alignSelf: 'flex-start' },
  card: { borderRadius: radius.card, borderCurve: 'continuous', padding: spacing[4], gap: spacing[3] },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  cardText: { flex: 1, gap: 2 },
  gap: { height: spacing[3] },
  footer: { marginTop: spacing[6], paddingVertical: spacing[1] },
  rows: { gap: 0 },
  dock: { position: 'absolute', left: spacing[5], right: spacing[5] },
  ask: {
    minHeight: ASK_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    borderRadius: ASK_HEIGHT / 2,
    paddingLeft: spacing[3],
    paddingRight: spacing[2],
  },
  askText: { flex: 1, fontSize: 17 },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  arrow: { fontSize: 20, lineHeight: 22, fontWeight: '700' },
});
