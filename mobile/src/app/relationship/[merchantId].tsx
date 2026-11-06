import { FlashList } from '@shopify/flash-list';
import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActionSheetIOS, Alert as NativeAlert, ScrollView, StyleSheet, View } from 'react-native';

import { visitStay, visitWhen } from '@/components/visit-time';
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
  stateLabel,
  stateSentence,
  typeLabel,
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
/** How many visits a place lists (docs/visits-design.md, section 5.2). */
const PLACE_VISITS = 10;

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);

/**
 * "Seen here 6 times in the last 30 days · paid with Apple Pay on 4". Counts only; a visit without
 * a purchase is "no purchase recorded", never proof that nothing was bought.
 */
function seenLine(seen: number, paid: number): string {
  if (seen === 0) return 'Not seen here in the last 30 days';
  const payment = paid === 0 ? 'no Apple Pay purchase recorded' : paid === seen ? 'paid with Apple Pay each time' : `paid with Apple Pay on ${paid}`;
  return `Seen here ${times(seen)} in the last 30 days · ${payment}`;
}

/**
 * Shown while the place's map pin is approximate: placed at the one visit during which it was paid
 * for with Apple Pay (docs/places-map-design.md, decision G6). Gone once a second visit confirms it.
 */
function ApproximateLocation({ merchantId }: { merchantId: string }) {
  const { placePins } = useLifeGraph();
  const pin = placePins.get(merchantId);
  if (pin === undefined || !pin.approximate || pin.visitArrival === null) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Location</CardTitle>
        <CardDescription>Approximate</CardDescription>
      </CardHeader>
      <CardContent>
        <CardDescription>
          {`Pinned on the map where you were on ${visitWhen(pin.visitArrival)}, when you paid here with Apple Pay. OX confirms the location after a second visit like it.`}
        </CardDescription>
      </CardContent>
    </Card>
  );
}

/** Shown only once OX knows where the place is: two Apple Pay purchases made during visits there. */
function Visits({ merchantId }: { merchantId: string }) {
  const router = useRouter();
  const { visitsFor, deleteVisit } = useLifeGraph();
  const place = visitsFor(merchantId);
  if (place === null || place.visits.length === 0) return null;
  const confirmNotMe = (id: string) =>
    NativeAlert.alert('Remove this visit?', 'It is deleted from your memory, and the counts for this place are recalculated. This cannot be undone.', [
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
 * the partner offer if any, why it thinks so, and the purchases behind it (each removable).
 * Statistics are behind "Show details".
 */
function Summary({ entry, sample }: { entry: IntelligenceEntry; sample: boolean }) {
  const router = useRouter();
  const { leadMatch, subscriptions, memoryParams } = useLifeGraph();
  const [details, setDetails] = useState(false);
  const r = entry.relationship;
  const f = r.features;
  const explainable = { merchantId: entry.merchant.id, relationship: r, events: entry.events };
  const analysis = analysisOf(explainable);
  const negative = entry.negativeEvent;
  const offer = leadMatch(entry);
  const subscribed = offer !== null && subscriptions.some((c) => c.merchantId === entry.merchant.id && c.recipientId === offer.partner.id);
  const interval = analysis?.expectedIntervalHours ?? null;
  const since = Math.max(0, Math.floor((r.updatedAtMillis - r.lastSeenAtMillis) / DAY));
  return (
    <View style={styles.sections}>
      <DetailHeader glyph={initial(entry.merchant.displayName)} caption={sample ? 'Fictional example' : typeLabel(r.relationshipType)} title={entry.merchant.displayName}>
        {stateSentence(r.state)}
      </DetailHeader>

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
            <CardDescription>{subscribed ? 'On this iPhone only. Nothing has been sent.' : 'You review the exact text first. Nothing is sent.'}</CardDescription>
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
          <Text>{explanation(explainable)}</Text>
          {negative !== null ? <Text>{`A purchase expected around ${formatDate(negative.expectedAtMillis)} was not observed.`}</Text> : null}
          <Footnote>A missing record doesn’t prove you made no purchase.</Footnote>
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
        </CardContent>
        <CardFooter>
          <Button size="sm" variant="secondary" onPress={() => setDetails((d) => !d)} accessibilityState={{ expanded: details }}>
            {details ? 'Hide details' : 'Show details'}
          </Button>
        </CardFooter>
      </Card>

      <ApproximateLocation merchantId={entry.merchant.id} />
      <Visits merchantId={entry.merchant.id} />

      <SectionHeader title="Purchases" description="Remove any that isn’t yours and OX recalculates." />
    </View>
  );
}

/**
 * "Same place as…": the person says this place is another one under a different name (a bank or
 * Apple Pay often names one shop two ways). Only the person decides this; OX never merges by itself.
 * This place's purchases and names move to the chosen one, and this page goes away.
 */
function SamePlace({ entry }: { entry: IntelligenceEntry }) {
  const router = useRouter();
  const { entries, mergePlace, memoryParams } = useLifeGraph();
  const others = entries
    .filter((e) => e.merchant.id !== entry.merchant.id)
    .sort((a, b) => a.merchant.displayName.localeCompare(b.merchant.displayName));
  if (others.length === 0) return null;
  const name = entry.merchant.displayName;
  const confirm = (into: IntelligenceEntry) =>
    NativeAlert.alert(
      `Is this ${into.merchant.displayName}?`,
      `The purchases at ${name} move to ${into.merchant.displayName}, and OX recalculates it. Later purchases under either name go there too. This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Same place',
          onPress: () => {
            haptic.commit();
            mergePlace(entry.merchant.id, into.merchant.id);
            router.replace({ pathname: '/relationship/[merchantId]', params: { merchantId: into.merchant.id, ...memoryParams } });
          },
        },
      ],
    );
  const choose = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: `${name} is the same place as…`,
        options: [...others.map((e) => e.merchant.displayName), 'Cancel'],
        cancelButtonIndex: others.length,
      },
      (index) => {
        const into = others[index];
        if (into !== undefined) confirm(into);
      },
    );
  return (
    <Card style={styles.footer}>
      <CardHeader>
        <CardTitle>Another name for a place?</CardTitle>
        <CardDescription>Apple Pay or your bank can name one shop in two ways. Join them so OX learns one routine.</CardDescription>
      </CardHeader>
      <CardFooter>
        <Button size="sm" variant="secondary" onPress={choose}>
          Same place as…
        </Button>
      </CardFooter>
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
            <EmptyTitle>This routine is no longer in your memory</EmptyTitle>
            <EmptyDescription>
              {error ?? 'Its supporting purchases may have been removed. Go back to see what OX knows now.'}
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
  offerText: { flex: 1, gap: spacing[1] },
  details: { gap: spacing[1] },
  footer: { marginTop: spacing[5] },
  purchase: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingVertical: spacing[3] },
  group: { paddingHorizontal: spacing[5] },
  groupFirst: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, borderCurve: 'continuous', paddingTop: spacing[2] },
  groupLast: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card, borderCurve: 'continuous', paddingBottom: spacing[2] },
});
