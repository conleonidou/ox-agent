import { FlashList } from '@shopify/flash-list';
import { StyleSheet, View } from 'react-native';

import { sortPlaces } from '@/components/place-list';
import { PlaceRow } from '@/components/place-row';
import { useLifeGraph } from '@/state/life-graph';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, radius, spacing, useTheme } from '@/ui';

/**
 * All places: the full list behind home's "All places" row, in the same rows and the same order
 * (learned routines first, then the latest purchase first), as one grouped card. The list is
 * virtualized, so each row carries its share of the card: the surface, and the corners at either end.
 */
export default function AllPlaces() {
  const theme = useTheme();
  const { entries, error } = useLifeGraph();
  const places = sortPlaces(entries);
  return (
    <FlashList
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={styles.content}
      data={places}
      keyExtractor={(entry) => entry.merchant.id}
      ListEmptyComponent={
        <Empty>
          <EmptyHeader>
            <EmptyMedia label="OX" />
            <EmptyTitle>No places yet</EmptyTitle>
            <EmptyDescription>{error ?? 'Places appear after a few purchases.'}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      }
      renderItem={({ item, index }) => (
        <View style={[{ backgroundColor: theme.card }, index === 0 && styles.first, index === places.length - 1 && styles.last]}>
          <PlaceRow entry={item} separator={index > 0} from="places" />
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8] },
  first: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
  last: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
});
