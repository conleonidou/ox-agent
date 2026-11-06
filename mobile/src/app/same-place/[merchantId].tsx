import { FlashList } from '@shopify/flash-list';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert as NativeAlert, StyleSheet, View } from 'react-native';

import type { IntelligenceEntry } from '@/core/model';
import { useLifeGraph } from '@/state/life-graph';
import {
  Elevated,
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Monogram,
  PressableScale,
  Separator,
  Text,
  haptic,
  initial,
  radius,
  spacing,
  useTheme,
} from '@/ui';

/**
 * "Same place as…": the person says this place is another one under a different name (a bank or
 * Apple Pay often names one shop two ways). A searchable list of the other places replaces the
 * action sheet, which would scroll with many places (HIG Action sheets: "Avoid letting an action
 * sheet scroll."). Only the person decides this; OX never merges by itself. After the confirmation,
 * this place's purchases and names move to the chosen one, and the chosen place opens. Not offered
 * in the fictional example.
 */
export default function SamePlaceSheet() {
  return (
    <Elevated>
      <SamePlacePicker />
    </Elevated>
  );
}

function SamePlacePicker() {
  const theme = useTheme();
  const router = useRouter();
  const { merchantId } = useLocalSearchParams<{ merchantId: string }>();
  const { entries, mergePlace, memoryParams, mode } = useLifeGraph();
  const [query, setQuery] = useState('');
  const entry = entries.find((e) => e.merchant.id === merchantId);
  const needle = query.trim().toLocaleLowerCase();
  const others = entries
    .filter((e) => e.merchant.id !== merchantId)
    .filter((e) => needle === '' || e.merchant.displayName.toLocaleLowerCase().includes(needle))
    .sort((a, b) => a.merchant.displayName.localeCompare(b.merchant.displayName));

  const search = (
    <Stack.Screen
      options={{
        headerSearchBarOptions: {
          placeholder: 'Search places',
          hideWhenScrolling: false,
          onChangeText: (e) => setQuery(e.nativeEvent.text),
          onCancelButtonPress: () => setQuery(''),
        },
      }}
    />
  );

  if (entry === undefined || mode === 'sample') {
    return (
      <View style={[styles.fill, { backgroundColor: theme.background }]}>
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Not available</EmptyTitle>
            <EmptyDescription>{mode === 'sample' ? 'Places can’t be joined in the fictional example.' : 'This place is no longer in your memory.'}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </View>
    );
  }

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
            // Close this sheet, then show the kept place where the merged one was.
            router.dismiss();
            router.replace({ pathname: '/relationship/[merchantId]', params: { merchantId: into.merchant.id, ...memoryParams } });
          },
        },
      ],
    );

  return (
    <>
      {search}
      <FlashList
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: theme.background }}
        contentContainerStyle={styles.content}
        data={others}
        keyExtractor={(e) => e.merchant.id}
        ListHeaderComponent={<Text variant="muted" style={styles.lead}>{`${name} is the same place as…`}</Text>}
        ListEmptyComponent={<Text variant="muted" style={styles.lead}>{needle === '' ? 'No other places yet.' : 'No places match.'}</Text>}
        renderItem={({ item, index }) => (
          <View style={[{ backgroundColor: theme.card }, index === 0 && styles.first, index === others.length - 1 && styles.last]}>
            {index > 0 ? <Separator /> : null}
            <PressableScale
              style={styles.row}
              accessibilityRole="button"
              accessibilityLabel={item.merchant.displayName}
              accessibilityHint={`Joins ${name} into this place, after you confirm`}
              onPress={() => confirm(item)}>
              <Monogram label={initial(item.merchant.displayName)} />
              <Text variant="heading" numberOfLines={1} style={styles.name}>
                {item.merchant.displayName}
              </Text>
            </PressableScale>
          </View>
        )}
      />
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: spacing[5], paddingTop: spacing[2], paddingBottom: spacing[8] },
  lead: { paddingHorizontal: spacing[1], paddingBottom: spacing[3] },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[4], paddingVertical: spacing[2] },
  name: { flex: 1 },
  first: { borderTopLeftRadius: radius.card, borderTopRightRadius: radius.card, borderCurve: 'continuous', paddingTop: spacing[1] },
  last: { borderBottomLeftRadius: radius.card, borderBottomRightRadius: radius.card, borderCurve: 'continuous', paddingBottom: spacing[1] },
});
