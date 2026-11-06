import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import type { IntelligenceEntry } from '@/core/model';
import { PlacesMapView, type MapPin } from '@/platform/places';
import { useLifeGraph } from '@/state/life-graph';
import { radius, useTheme } from '@/ui';

/**
 * The places with a known position, as pins on an Apple map (docs/places-map-design.md, section 3).
 * A pin opens its place. Shown only when the map-display check allowed it; the native view refuses
 * to draw or fetch anything otherwise.
 */
export function PlacesMap({ entries }: { entries: readonly IntelligenceEntry[] }) {
  const theme = useTheme();
  const router = useRouter();
  const { mapDecision, placePins, memoryParams } = useLifeGraph();
  const pins: MapPin[] = entries.flatMap((entry) => {
    const at = placePins.get(entry.merchant.id);
    return at === undefined ? [] : [{ id: entry.merchant.id, title: entry.merchant.displayName, latE4: at.latE4, lonE4: at.lonE4, approximate: at.approximate }];
  });
  return (
    <PlacesMapView
      style={[styles.map, { backgroundColor: theme.card }]}
      decision={mapDecision}
      pins={pins}
      cornerRadius={radius.card}
      accessibilityLabel={`Map of ${pins.length} ${pins.length === 1 ? 'place' : 'places'}`}
      onPinPress={({ nativeEvent }) => router.push({ pathname: '/relationship/[merchantId]', params: { merchantId: nativeEvent.id, ...memoryParams } })}
    />
  );
}

const styles = StyleSheet.create({
  // A card like the others: large continuous corners, no stroke.
  map: { height: 320, borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
});
