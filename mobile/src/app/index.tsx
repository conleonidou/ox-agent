import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Briefing } from '@/components/briefing';
import { NewPlacesCard, UnreadPurchasesCard } from '@/components/memory-progress';
import { OxOrb, ORB_SIZE } from '@/components/ox-orb';
import { HOME_PLACES, sortPlaces } from '@/components/place-list';
import { AllPlacesRow, PlaceRow } from '@/components/place-row';
import { PlacesMap } from '@/components/places-map';
import { SetupCard } from '@/components/setup-card';
import { useLifeGraph } from '@/state/life-graph';
import {
  Button,
  Card,
  CardContent,
  CardFooter,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Footnote,
  LinkRow,
  SectionHeader,
  Text,
  spacing,
} from '@/ui';

/**
 * Places: the map of the ones OX can place, when the map may show (docs/places-map-design.md,
 * section 3), over one grouped list of every place, pinned or not (owner, 10 November 2026: the split
 * by map state was OX's own bookkeeping). The list is one card of rows with separators inset to the
 * text, as iOS Settings groups rows; home shows the first five, then "All places" with the count.
 */
function PlacesSection() {
  const { entries, mapDecision, placePins } = useLifeGraph();
  const places = sortPlaces(entries);
  const mapped = mapDecision.kind === 'ALLOW' ? places.filter((e) => placePins.has(e.merchant.id)) : [];
  const shown = places.slice(0, HOME_PLACES);
  return (
    <View style={styles.places}>
      <SectionHeader title="Places" />
      {mapped.length > 0 ? <PlacesMap entries={mapped} /> : null}
      <Card style={styles.list}>
        {shown.map((entry, i) => (
          <PlaceRow key={entry.merchant.id} entry={entry} separator={i > 0} />
        ))}
        {places.length > shown.length ? <AllPlacesRow count={places.length} /> : null}
      </Card>
    </View>
  );
}

/**
 * Home: what OX says now over what it knows, anything that needs a yes or no, then the places.
 * Asking OX is always one tap away at the bottom.
 */
function Header() {
  const router = useRouter();
  const { mode, entries, progress, error, retry } = useLifeGraph();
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
        <PlacesSection />
      ) : null}
    </View>
  );
}

/**
 * How OX works, alone at the end of home: it opens the welcome's first three pages again (W3; HIG
 * Onboarding: "keep it easy to find in help, account, or settings"). The recording sheets and the
 * example are in the bar's More menu (owner, 10 November 2026: the list here was clutter).
 */
function Footer() {
  const router = useRouter();
  const { mode } = useLifeGraph();
  if (mode !== 'personal') return null;
  return (
    <Card style={styles.footer}>
      <CardContent style={styles.rows}>
        <LinkRow title="How OX works" onPress={() => router.push({ pathname: '/welcome', params: { tour: '1' } })} />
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
  return (
    // The scroll view is the screen's first view, so the native large title collapses as it scrolls
    // instead of staying put while the cards slide under it.
    <>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: ORB_SIZE + insets.bottom + spacing[8] }}>
        <Header />
        <Footer />
      </ScrollView>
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

const styles = StyleSheet.create({
  header: { gap: spacing[5] },
  places: { gap: spacing[3] },
  // The rows bring their own padding; the card only groups and clips them.
  list: { paddingVertical: 0, gap: 0, overflow: 'hidden' },
  footer: { marginTop: spacing[6], paddingVertical: spacing[1] },
  rows: { gap: 0 },
  // Centred, as Siri sits: one target for either thumb.
  dock: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
});
