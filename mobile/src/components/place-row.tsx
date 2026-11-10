import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { learningOf, placeLabel, placeLine } from '@/components/place-list';
import { PlaceMark, kindWord, placeTitle } from '@/components/place-mark';
import type { IntelligenceEntry } from '@/core/model';
import { useLifeGraph } from '@/state/life-graph';
import { Button, Chevron, PressableScale, ProgressRing, Separator, Text, spacing, useTheme } from '@/ui';

const RING = 48;
const MARK = 36;
/** Where a row's text starts: separators are inset to it, as in iOS Settings and Contacts. */
const TEXT_INSET = spacing[4] + RING + spacing[3];

/**
 * From the first accessibility text size up, a row stacks: the ring, pin and chevron on one line and
 * the text beneath them at the row's full width, so words aren't broken into a narrow column.
 */
const STACK_FROM_FONT_SCALE = 1.6;
const useStacked = () => useWindowDimensions().fontScale >= STACK_FROM_FONT_SCALE;

/** The hairline between two rows of a grouped list, from the text to the card's trailing edge. */
function RowSeparator() {
  const stacked = useStacked();
  return (
    <View style={stacked ? styles.stackedInset : styles.separator}>
      <Separator />
    </View>
  );
}

/**
 * A place as one row of the grouped Places list: its symbol or letter inside the learning ring, its
 * name, one line (the last purchase in words, or the routine once learned), a small pin when it is on
 * the map above, and a chevron since the row opens the place (HIG Lists and tables: "for drill-down,
 * use a disclosure indicator"). The ring, symbol and pin are said in words in the accessibility label.
 * The row grows with the text size; a long name wraps to two lines, then truncates at its tail, and
 * at the accessibility sizes it wraps in full under the ring (see `useStacked`).
 * The only extra action is Subscribe, a compact capsule under the row, where a partner offer applies.
 */
export function PlaceRow({ entry, separator, from }: { entry: IntelligenceEntry; separator: boolean; from?: 'places' }) {
  const theme = useTheme();
  const router = useRouter();
  const { subscriptions, leadMatch, memoryParams, understandingOf, placePins, mapDecision } = useLifeGraph();
  const stacked = useStacked();
  const offer = leadMatch(entry);
  const subscribed = subscriptions.some((c) => c.merchantId === entry.merchant.id);
  const understanding = understandingOf[entry.merchant.id] ?? null;
  const title = placeTitle(understanding, entry.merchant.displayName);
  // The pin means "on the map above", so it shows only while home may show the map.
  const onMap = mapDecision.kind === 'ALLOW' ? placePins.has(entry.merchant.id) : null;
  const line = subscribed ? `${placeLine(entry)} · subscribed` : placeLine(entry);
  const ring = (
    <ProgressRing value={learningOf(entry).fraction} size={RING}>
      <PlaceMark understanding={understanding} cardName={entry.merchant.displayName} size={MARK} />
    </ProgressRing>
  );
  const text = (
    <View style={stacked ? styles.stackedText : styles.text}>
      <Text variant="heading" numberOfLines={stacked ? undefined : 2}>
        {title}
      </Text>
      <Text variant="muted">{line}</Text>
    </View>
  );
  const trailing = (
    <>
      {onMap === true ? <SymbolView name="mappin" size={17} weight="medium" type="monochrome" tintColor={theme.ring} /> : null}
      <Chevron />
    </>
  );
  return (
    <View>
      {separator ? <RowSeparator /> : null}
      <PressableScale
        style={stacked ? styles.stackedRow : styles.row}
        accessibilityRole="button"
        accessibilityLabel={placeLabel(entry, { title, kind: kindWord(understanding), onMap, subscribed })}
        accessibilityHint="Opens this place"
        // `from` names the full list, so the place's back button reads "Places" rather than "Home".
        onPress={() => router.push({ pathname: '/relationship/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams, ...(from === undefined ? {} : { from }) } })}>
        {stacked ? (
          <>
            <View style={styles.stackedTop}>
              {ring}
              <View style={styles.text} />
              {trailing}
            </View>
            {text}
          </>
        ) : (
          <>
            {ring}
            {text}
            {trailing}
          </>
        )}
      </PressableScale>
      {offer !== null && !subscribed ? (
        <View style={[styles.offer, stacked && styles.stackedInset]}>
          <Button
            size="sm"
            onPress={() => router.push({ pathname: '/lead/[merchantId]', params: { merchantId: entry.merchant.id, ...memoryParams } })}
            accessibilityHint="Review the exact text first; nothing is sent">
            {`Subscribe to ${offer.partner.displayName}`}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The list's last row on home once it holds more places than it shows: "All places", how many there
 * are, and a chevron to the full list.
 */
export function AllPlacesRow({ count }: { count: number }) {
  const theme = useTheme();
  const router = useRouter();
  const { memoryParams } = useLifeGraph();
  const stacked = useStacked();
  return (
    <View>
      <RowSeparator />
      <PressableScale
        style={[styles.row, styles.all, stacked && styles.stackedInset]}
        accessibilityRole="button"
        accessibilityLabel={`All places, ${count}`}
        accessibilityHint="Opens the full list of places"
        onPress={() => router.push({ pathname: '/places', params: memoryParams })}>
        <Text style={styles.text}>All places</Text>
        <Text style={[styles.count, { color: theme.mutedForeground }]}>{count}</Text>
        <Chevron />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  // At least 60pt tall, so the ring has room and the target clears 44pt (HIG Accessibility).
  row: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
  text: { flex: 1, gap: 2 },
  separator: { paddingLeft: TEXT_INSET },
  offer: { flexDirection: 'row', paddingLeft: TEXT_INSET, paddingRight: spacing[4], paddingBottom: spacing[3] },
  all: { minHeight: 52, paddingLeft: TEXT_INSET },
  count: { fontVariant: ['tabular-nums'] },
  stackedRow: { gap: spacing[2], paddingHorizontal: spacing[4], paddingVertical: spacing[3] },
  stackedTop: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  stackedText: { gap: 2 },
  stackedInset: { paddingLeft: spacing[4] },
});
