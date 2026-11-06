import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ActionSheetIOS, Alert as NativeAlert, ScrollView, StyleSheet, View } from 'react-native';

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
        <CardTitle>Approximate location</CardTitle>
        <CardDescription>{`Where you paid with Apple Pay on ${visitWhen(pin.visitArrival)}. A second paid visit confirms it.`}</CardDescription>
      </CardHeader>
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
  const { leadMatch, subscriptions, memoryParams } = useLifeGraph();
  const r = entry.relationship;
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
      <DetailHeader glyph={initial(entry.merchant.displayName)} title={entry.merchant.displayName}>
        {sample ? `Fictional example · ${stateHeadline(r.state)}` : stateHeadline(r.state)}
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

      <ApproximateLocation merchantId={entry.merchant.id} />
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
      `Purchases at ${name}, now and later, go to ${into.merchant.displayName}. This can’t be undone.`,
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
      <CardContent style={styles.rows}>
        <Text variant="muted">For a shop named two ways.</Text>
        <View style={styles.inline}>
          <Button size="sm" variant="secondary" onPress={choose} accessibilityHint="Choose the place this is another name for">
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
