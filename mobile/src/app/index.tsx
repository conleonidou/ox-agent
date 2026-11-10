import { FlashList } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Briefing } from '@/components/briefing';
import { NewPlacesCard, UnreadPurchasesCard } from '@/components/memory-progress';
import { OxOrb, ORB_SIZE } from '@/components/ox-orb';
import { PlaceMark, kindWord, placeTitle } from '@/components/place-mark';
import { PlacesMap } from '@/components/places-map';
import { SetupCard } from '@/components/setup-card';
import { LEAD_MIN_PURCHASES_365D } from '@/core/leads';
import type { IntelligenceEntry } from '@/core/model';
import { formatInterval, stateHeadline } from '@/core/presentation';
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
  LinkRow,
  PressableScale,
  SectionHeader,
  Separator,
  Text,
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
  return rhythm === null ? stateHeadline(r.state) : `${stateHeadline(r.state)} · ${rhythm}`;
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
  const { subscriptions, leadMatch, memoryParams, understandingOf, mapGaps, mapDecision } = useLifeGraph();
  const offer = leadMatch(entry);
  // Why it isn't on the map yet (W12), unless the person turned the map off.
  const gap = mapDecision.reason === 'MAP_OFF' ? null : (mapGaps.get(entry.merchant.id)?.line ?? null);
  const subscribed = subscriptions.some((c) => c.merchantId === entry.merchant.id);
  const understanding = understandingOf[entry.merchant.id] ?? null;
  const title = placeTitle(understanding, entry.merchant.displayName);
  // The kind leads the line, quietly: "Petrol station · Learning · 1 of about 3 purchases".
  const line = [kindWord(understanding), placeLine(entry), subscribed ? 'subscribed' : null].filter((part) => part !== null).join(' · ');
  return (
    <PressableScale
      style={[styles.card, { backgroundColor: theme.card }]}
      accessibilityRole="button"
      accessibilityLabel={gap === null ? `${title}. ${line}` : `${title}. ${line}. ${gap}`}
      accessibilityHint="Opens this place"
      onPress={() => router.push({ pathname: '/relationship/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams } })}>
      <View style={styles.cardTop}>
        <PlaceMark understanding={understanding} cardName={entry.merchant.displayName} />
        <View style={styles.cardText}>
          <Text variant="heading" numberOfLines={1}>
            {title}
          </Text>
          <Text variant="muted" numberOfLines={2}>
            {line}
          </Text>
          {gap !== null ? <Text variant="footnote">{gap}</Text> : null}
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
            <EmptyDescription>Places appear after a few purchases.</EmptyDescription>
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
        <SectionHeader title="Not on the map yet" description="Pinned after an Apple Pay purchase during a visit." />
      ) : null}
    </View>
  );
}

/**
 * The ways OX learns and the example, as a grouped list of rows that each open a sheet or screen,
 * and How OX works, which opens the welcome's first three pages again (W3; HIG Onboarding: "keep it
 * easy to find in help, account, or settings").
 */
function Footer() {
  const router = useRouter();
  const { mode, entries } = useLifeGraph();
  if (mode !== 'personal') return null;
  const rows: { title: string; open: () => void }[] = [
    ...(entries.length > 0
      ? [
          { title: 'Apple Pay recording', open: () => router.push('/wallet-setup') },
          { title: 'Visit recording', open: () => router.push('/visit-setup') },
          { title: 'Fictional example', open: () => router.push('/example') },
        ]
      : []),
    { title: 'How OX works', open: () => router.push({ pathname: '/welcome', params: { tour: '1' } }) },
  ];
  return (
    <Card style={styles.footer}>
      <CardContent style={styles.rows}>
        {rows.map((row, i) => (
          <View key={row.title}>
            {i > 0 ? <Separator /> : null}
            <LinkRow title={row.title} onPress={row.open} />
          </View>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * OX itself, as one round control floating at the bottom of home, thumb-reachable above the home
 * indicator: a tap opens the conversation, with the keyboard up unless OX is waiting for a reply.
 * Its dot says OX has a question; the chat shows the question at the bottom.
 */
function AskOrb() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { memoryParams, openQuestions } = useLifeGraph();
  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: Math.max(insets.bottom, spacing[3]) }]}>
      <OxOrb
        questions={openQuestions.length}
        onPress={() => router.push({ pathname: '/chat', params: { ...(openQuestions.length > 0 ? {} : { focus: '1' }), ...memoryParams } })}
      />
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
        contentContainerStyle={{ paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: ORB_SIZE + insets.bottom + spacing[8] }}
        data={listed}
        keyExtractor={(entry) => entry.merchant.id}
        ListHeaderComponent={Header}
        ListFooterComponent={Footer}
        ItemSeparatorComponent={Gap}
        renderItem={({ item }) => <PlaceCard entry={item} />}
      />
      <AskOrb />
    </>
  );
}

/**
 * Personal home. On an empty memory that never saw the welcome, the welcome covers it once per
 * launch (docs/welcome-setup-design.md, 7.1); Set Up OX or Skip sets the flag, so it never returns.
 */
export default function Home() {
  const router = useRouter();
  const { mode, welcome } = useLifeGraph();
  const shown = useRef(false);
  useEffect(() => {
    if (mode !== 'personal' || !welcome || shown.current) return;
    shown.current = true;
    router.push('/welcome');
  }, [mode, welcome, router]);
  return <Places />;
}

function Gap() {
  return <View style={styles.gap} />;
}

const styles = StyleSheet.create({
  header: { gap: spacing[5], paddingBottom: spacing[3] },
  start: { alignSelf: 'flex-start' },
  card: { borderRadius: radius.card, borderCurve: 'continuous', padding: spacing[4], gap: spacing[3] },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  cardText: { flex: 1, gap: 2 },
  gap: { height: spacing[3] },
  footer: { marginTop: spacing[6], paddingVertical: spacing[1] },
  rows: { gap: 0 },
  // Centred, as Siri sits: one target for either thumb.
  dock: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
});
