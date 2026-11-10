import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert as NativeAlert, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';

import { kindSymbol, kindWord, placeTitle } from '@/components/place-mark';
import { localDay, visitStay, visitWhen } from '@/components/visit-time';
import type { IntelligenceEntry, MerchantEvent } from '@/core/model';
import {
  analysisOf,
  explanationSummary,
  formatAmount,
  formatConfidence,
  formatInterval,
  markLine,
  moreSureLine,
  stateHeadline,
} from '@/core/presentation';
import { useLifeGraph } from '@/state/life-graph';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  DetailHeader,
  Disclosure,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Footnote,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  PressableScale,
  SectionHeader,
  Separator,
  Stat,
  StatRow,
  Text,
  initial,
  haptic,
  radius,
  spacing,
  useTheme,
} from '@/ui';

const DAY = 86_400_000;
const NO_PROOF = 'A missing record doesn’t prove no purchase.';
/** How many visits a place lists (docs/visits-design.md, section 5.2). */
const PLACE_VISITS = 10;

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/**
 * "Seen here 6 times in 30 days · 4 with Apple Pay". Counts only; a visit without a purchase is
 * "no purchase recorded", never proof that nothing was bought (docs/visits-design.md 5.4).
 */
function seenLine(seen: number, paid: number): string {
  if (seen === 0) return 'Not seen here in 30 days';
  const payment = paid === 0 ? 'no purchase recorded' : paid === seen ? 'paid with Apple Pay each time' : `${paid} with Apple Pay`;
  return `Seen here ${times(seen)} in 30 days · ${payment}`;
}

/**
 * Where the place is on the map, in a title and one short line, for every state: the person's own
 * pin, OX's pin (approximate while it rests on one paid visit; docs/places-map-design.md, G6) or none,
 * with the one line saying why (docs/welcome-setup-design.md, 6.1, W12). **Move pin** opens the pin
 * picker (decision G7) while the map may show and there is a position to open it on. **Use OX's
 * pin** drops the person's pin at once: it is undone by moving the pin again (HIG Alerts: avoid
 * alerts for common, undoable actions). It asks first only when this is the last pin on the map,
 * since without any pin the picker can't open again.
 */
function LocationCard({ merchantId }: { merchantId: string }) {
  const router = useRouter();
  const { placePins, mapGaps, mapDecision, pinPickerStart, clearPlacePin, memoryParams } = useLifeGraph();
  const pin = placePins.get(merchantId);
  const gap = mapGaps.get(merchantId);
  const mapOff = mapDecision.reason === 'MAP_OFF';
  const canMove = mapDecision.kind === 'ALLOW' && pinPickerStart(merchantId) !== null;
  if (pin === undefined && (mapOff || (gap === undefined && !canMove))) return null;
  const mine = pin?.source === 'person';
  const title = pin === undefined ? 'Not on the map yet' : mapOff ? 'Location' : 'On the map';
  const line = pin === undefined ? (gap?.line ?? null) : mine ? 'Set by you' : pin.approximate ? 'Approximate · One paid visit' : 'Placed by OX';
  const useOxPin = () => {
    haptic.remove();
    clearPlacePin(merchantId);
  };
  const confirmLastPin = () =>
    NativeAlert.alert('Use OX’s pin?', 'If OX has none, the map will be empty.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Use OX’s Pin', onPress: useOxPin },
    ]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {line !== null ? <CardDescription>{line}</CardDescription> : null}
      </CardHeader>
      {canMove || mine ? (
        <CardFooter>
          {canMove ? (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => router.push({ pathname: '/move-pin/[merchantId]', params: { merchantId, ...memoryParams } })}
              accessibilityHint="Opens a map to place the pin">
              {pin === undefined ? 'Add pin' : 'Move pin'}
            </Button>
          ) : null}
          {mine ? (
            <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)}>
              <Button size="sm" variant="secondary" onPress={placePins.size === 1 ? confirmLastPin : useOxPin} accessibilityHint="Removes the pin you set">
                Use OX’s pin
              </Button>
            </Animated.View>
          ) : null}
        </CardFooter>
      ) : null}
    </Card>
  );
}

/**
 * "Near University of Cyprus", quietly under the place's name: a fact about the place, never about the
 * person (docs/key-places-design.md, section 6.1). When the landmark is one of the person's key
 * places, the line opens it; otherwise it is plain text.
 */
function NearLine({ merchantId }: { merchantId: string }) {
  const router = useRouter();
  const { landmarkOf, keyPlaces, memoryParams } = useLifeGraph();
  const landmark = landmarkOf[merchantId];
  if (landmark === undefined) return null;
  const keyPlace = keyPlaces.find((k) => k.places.some((p) => p.merchantId === merchantId));
  const line = keyPlace?.answer === 'YES' ? `Near ${landmark.name}, a place you spend time` : `Near ${landmark.name}`;
  if (keyPlace === undefined) {
    return (
      <Text variant="muted" style={styles.near}>
        {line}
      </Text>
    );
  }
  return (
    <PressableScale
      style={styles.nearLink}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={line}
      accessibilityHint={`Opens ${landmark.name}`}
      onPress={() => router.push({ pathname: '/key-place/[id]', params: { id: keyPlace.id, ...memoryParams } })}>
      <Text variant="muted" style={styles.nearText}>
        {line}
      </Text>
      <Text variant="muted" style={styles.nearChevron} importantForAccessibility="no" accessibilityElementsHidden>
        ›
      </Text>
    </PressableScale>
  );
}

/**
 * While OX's question about this place waits in the chat, one quiet line under the header opens it,
 * as on a key place: the question itself is asked only in the chat.
 */
function AskedInChat({ merchantId }: { merchantId: string }) {
  const router = useRouter();
  const { openQuestions, memoryParams } = useLifeGraph();
  if (!openQuestions.some((q) => q.about === 'place' && q.merchantId === merchantId)) return null;
  return (
    <PressableScale
      style={styles.nearLink}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="OX asked about this in the chat"
      accessibilityHint="Opens the conversation"
      onPress={() => router.push({ pathname: '/chat', params: memoryParams })}>
      <Text variant="muted" style={styles.nearText}>
        OX asked about this in the chat
      </Text>
      <Text variant="muted" style={styles.nearChevron} importantForAccessibility="no" accessibilityElementsHidden>
        ›
      </Text>
    </PressableScale>
  );
}

/**
 * What the person told OX about this place can be undone here, and only once there is an answer
 * (docs/place-kinds-design.md, section 4): **Use the card name** drops the name they gave, **Forget
 * this** deletes the kind and the name. Both are instant and quiet; OX can ask again later.
 */
function Described({ entry }: { entry: IntelligenceEntry }) {
  const { understandingOf, useCardName: keepCardName, forgetPlaceDescription } = useLifeGraph();
  const u = understandingOf[entry.merchant.id];
  if (u === undefined) return null;
  const named = u.knownAs !== null;
  const answered = named || (u.kind !== null && !u.probably);
  if (!answered) return null;
  return (
    <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} style={styles.actions}>
      {named ? (
        <Button
          size="sm"
          variant="secondary"
          onPress={() => {
            haptic.select();
            keepCardName(entry.merchant.id);
          }}
          accessibilityHint={`Calls this place ${entry.merchant.displayName} again`}>
          Use the card name
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        onPress={() => {
          haptic.remove();
          forgetPlaceDescription(entry.merchant.id);
        }}
        accessibilityHint="Deletes what you told OX about this place">
        Forget this
      </Button>
    </Animated.View>
  );
}

/** Shown only once OX knows where the place is: two Apple Pay purchases made during visits there. */
function Visits({ merchantId }: { merchantId: string }) {
  const router = useRouter();
  const { visitsFor, deleteVisit } = useLifeGraph();
  const place = visitsFor(merchantId);
  if (place === null || place.visits.length === 0) return null;
  const confirmNotMe = (id: string) =>
    NativeAlert.alert('Remove this visit?', 'The counts for this place are recalculated. This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        onPress: () => {
          haptic.remove();
          deleteVisit(id);
        },
      },
    ]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Visits</CardTitle>
        <CardDescription>{seenLine(place.seen30d, place.paid30d)}</CardDescription>
      </CardHeader>
      <CardContent>
        {place.visits.slice(0, PLACE_VISITS).map((v, i) => (
          <View key={v.id}>
            {i > 0 ? <Separator /> : null}
            <Item>
              <ItemContent>
                <ItemTitle>{`${visitWhen(v.arrival)} · ${visitStay(v)}`}</ItemTitle>
                <ItemDescription>{v.paid ? 'Paid with Apple Pay' : 'No purchase recorded'}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button size="sm" variant="secondary" onPress={() => confirmNotMe(v.id)} accessibilityLabel={`Not me: visit on ${visitWhen(v.arrival)}`}>
                  Not me
                </Button>
              </ItemActions>
            </Item>
          </View>
        ))}
      </CardContent>
      <CardFooter>
        <Button size="sm" variant="secondary" onPress={() => router.push('/visit-setup')}>
          Visit recording
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * A place, read top to bottom: what OX concluded (a headline card with its numbers),
 * the partner offer if any, why it thinks so in one line, and the purchases behind it (each
 * removable). The full reasoning and statistics are behind Details.
 */
function Summary({ entry, sample }: { entry: IntelligenceEntry; sample: boolean }) {
  const router = useRouter();
  const { leadMatch, subscriptions, memoryParams, understandingOf } = useLifeGraph();
  const r = entry.relationship;
  const understanding = understandingOf[entry.merchant.id] ?? null;
  const title = placeTitle(understanding, entry.merchant.displayName);
  const kind = kindWord(understanding);
  const standing = sample ? `Fictional example · ${stateHeadline(r.state)}` : stateHeadline(r.state);
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const analysis = analysisOf(explainable);
  const negative = entry.negativeEvent;
  const offer = leadMatch(entry);
  const subscribed = offer !== null && subscriptions.some((c) => c.merchantId === entry.merchant.id && c.recipientId === offer.partner.id);
  const interval = analysis?.expectedIntervalHours ?? null;
  const since = Math.max(0, Math.floor((r.updatedAtMillis - r.lastSeenAtMillis) / DAY));
  // The caveat sits in view whenever the conclusion rests on a purchase not being seen (guardrail 7).
  const mark = markLine(explainable);
  const sure = moreSureLine(explainable);
  const facts = detailFacts(r);
  const absence = negative !== null || r.state === 'AT_RISK' || r.state === 'LAPSED' || r.state === 'DORMANT';
  return (
    <View style={styles.sections}>
      <View style={styles.title}>
        <DetailHeader glyph={initial(title)} symbol={kindSymbol(understanding)} title={title}>
          {kind === null ? standing : `${kind} · ${standing}`}
        </DetailHeader>
        {understanding?.knownAs != null ? (
          <Text variant="muted" style={styles.card}>{`${entry.merchant.displayName} on your card`}</Text>
        ) : null}
        <NearLine merchantId={entry.merchant.id} />
        <AskedInChat merchantId={entry.merchant.id} />
        <Described entry={entry} />
      </View>

      <Card>
        <CardContent>
          <StatRow>
            <Stat value={interval === null ? '—' : formatInterval(interval)} label="Usual gap" />
            <Stat value={since === 0 ? 'Today' : since === 1 ? '1 day' : `${since} days`} label="Since last" />
            <Stat value={formatConfidence(r.confidence)} label="Confident" />
          </StatRow>
        </CardContent>
      </Card>

      {offer !== null ? (
        <Card>
          <CardHeader>
            <CardTitle>{subscribed ? 'Subscribed to offers' : `Offers from ${offer.partner.displayName}`}</CardTitle>
            <CardDescription>{subscribed ? 'Saved on this iPhone. Nothing sent.' : 'You review the exact text. Nothing is sent.'}</CardDescription>
          </CardHeader>
          <CardFooter>
            <Button
              variant={subscribed ? 'secondary' : 'default'}
              onPress={() => router.push({ pathname: '/lead/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams } })}>
              {subscribed ? 'Review subscription' : 'Subscribe'}
            </Button>
          </CardFooter>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Why OX thinks so</CardTitle>
        </CardHeader>
        <CardContent>
          <Text>{explanationSummary(explainable)}</Text>
          {negative !== null ? <Text>{`Expected around ${localDay(negative.expectedAtMillis)}, none recorded.`}</Text> : null}
          {absence ? <Footnote>{NO_PROOF}</Footnote> : null}
          <Disclosure label="Dates and counts">
            <View>
              {facts.map((fact, i) => (
                <View key={fact.label}>
                  {i > 0 ? <Separator /> : null}
                  <Fact label={fact.label} value={fact.value} />
                </View>
              ))}
            </View>
            {mark !== null ? <Text variant="muted">{mark}</Text> : null}
            {sure !== null ? <Text variant="muted">{sure}</Text> : null}
            {absence ? null : <Text variant="muted">{NO_PROOF}</Text>}
          </Disclosure>
        </CardContent>
      </Card>

      <LocationCard merchantId={entry.merchant.id} />
      <Visits merchantId={entry.merchant.id} />

      <SectionHeader title="Purchases" />
    </View>
  );
}

/**
 * Details as labelled rows, label left and value right as in iOS Settings, in the iPhone's time
 * zone. Only facts that exist, and none already on screen: the stat card has the usual gap and the
 * days since the last purchase. The purchases below are the evidence itself.
 */
function detailFacts(r: IntelligenceEntry['relationship']): { label: string; value: string }[] {
  const f = r.features;
  const first = localDay(r.firstSeenAtMillis);
  const last = localDay(r.lastSeenAtMillis);
  const facts = [{ label: 'First purchase', value: first }];
  if (last !== first) facts.push({ label: 'Last purchase', value: last });
  facts.push({ label: 'Last 30 days', value: purchaseCount(f.eventCount30d) });
  if (f.eventCount365d !== f.eventCount30d) facts.push({ label: 'Last 12 months', value: purchaseCount(f.eventCount365d) });
  return facts;
}

const purchaseCount = (n: number) => (n === 1 ? '1 purchase' : `${n} purchases`);

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text variant="muted">{value}</Text>
    </View>
  );
}

/**
 * "Same place as…" opens a searchable list of the other places (app/same-place/[merchantId].tsx),
 * where the person picks the one this is another name for. Only the person decides this.
 */
function SamePlace({ entry }: { entry: IntelligenceEntry }) {
  const router = useRouter();
  const { entries, memoryParams } = useLifeGraph();
  if (!entries.some((e) => e.merchant.id !== entry.merchant.id)) return null;
  return (
    <Card style={styles.footer}>
      <CardContent style={styles.rows}>
        <Text variant="muted">For a shop named two ways.</Text>
        <View style={styles.inline}>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => router.push({ pathname: '/same-place/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams } })}
            accessibilityHint="Opens a list of your other places to choose from">
            Same place as…
          </Button>
        </View>
      </CardContent>
    </Card>
  );
}

/** The purchases form one grouped list: the first row rounds the top, the last the bottom. */
function Evidence({ entry, event, first, last }: { entry: IntelligenceEntry; event: MerchantEvent; first: boolean; last: boolean }) {
  const theme = useTheme();
  const { deletePurchase } = useLifeGraph();
  const sources = entry.observations.filter((o) => event.observationIds.includes(o.candidate.id));
  const confirmRemoval = (observationId: string) =>
    NativeAlert.alert(
      'Remove this purchase?',
      'Everything derived from it is recalculated. This can’t be undone.',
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
    <View style={[styles.group, { backgroundColor: theme.card }, first && styles.groupFirst, last && styles.groupLast]}>
      {!first ? <Separator /> : null}
      {sources.map(({ candidate }, i) => (
        <View key={candidate.id}>
          {i > 0 ? <Separator /> : null}
          <View style={styles.purchase}>
            <View style={styles.offerText}>
              <Text variant="heading">{formatAmount(event.amountMinor, event.currency)}</Text>
              <Text variant="muted">{`${visitWhen(event.occurredAtMillis)} · ${candidate.source === 'WALLET_SHORTCUT' ? 'Apple Pay' : candidate.source.toLowerCase().replace(/_/g, ' ')}`}</Text>
            </View>
            <Button
              size="sm"
              variant="secondary"
              onPress={() => confirmRemoval(candidate.id)}
              accessibilityLabel={`Not my purchase: ${formatAmount(event.amountMinor, event.currency)} on ${visitWhen(event.occurredAtMillis)}`}>
              Not mine
            </Button>
          </View>
        </View>
      ))}
    </View>
  );
}

export default function RelationshipDetail() {
  const theme = useTheme();
  const router = useRouter();
  const { merchantId } = useLocalSearchParams<{ merchantId: string }>();
  const { entries, mode, error } = useLifeGraph();
  const entry = entries.find((e) => e.merchant.id === merchantId);

  if (entry === undefined) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" style={{ backgroundColor: theme.background }} contentContainerStyle={styles.content}>
        <Empty>
          <EmptyHeader>
            <EmptyMedia label="OX" />
            <EmptyTitle>No longer in your memory</EmptyTitle>
            <EmptyDescription>
              {error ?? 'Its purchases may have been removed.'}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="secondary" onPress={() => router.back()}>
              Go back
            </Button>
          </EmptyContent>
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
      ListFooterComponent={mode === 'sample' ? null : <SamePlace entry={entry} />}
      renderItem={({ item, index }) => <Evidence entry={entry} event={item} first={index === 0} last={index === events.length - 1} />}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8] },
  sections: { gap: spacing[5], paddingBottom: spacing[3] },
  // The near line sits close under the header's own line; its 44 pt row overlaps the header's gap.
  title: { gap: 0, alignItems: 'center' },
  near: { textAlign: 'center', marginTop: spacing[1] },
  // The card name under a name the person gave; room below for the near line's 44 pt row to overlap.
  card: { textAlign: 'center', marginTop: spacing[1], marginBottom: spacing[2] },
  nearText: { textAlign: 'center', flexShrink: 1 },
  // A 44 pt row around the one line, centred under the name.
  nearLink: { minHeight: 44, marginTop: -spacing[2], flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[1], paddingHorizontal: spacing[3] },
  nearChevron: { fontSize: 18, lineHeight: 20 },
  // Two compact capsules, centred under the header, wrapping if the text is enlarged.
  actions: { marginTop: spacing[3], flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing[2] },
  offerText: { flex: 1, gap: spacing[1] },
  rows: { gap: spacing[3] },
  inline: { flexDirection: 'row' },
  fact: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[3] },
  factLabel: { flexShrink: 1 },
  footer: { marginTop: spacing[5] },
  purchase: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  group: { paddingHorizontal: spacing[5] },
  groupFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, borderCurve: 'continuous', paddingTop: spacing[2] },
  groupLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card, borderCurve: 'continuous', paddingBottom: spacing[2] },
});
