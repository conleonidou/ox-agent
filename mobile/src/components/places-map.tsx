import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import type { IntelligenceEntry } from '@/core/model';
import type { KeyPlace, PlacePin } from '@/core/visits';
import { PlacesMapView, type MapPin, type MapRing } from '@/platform/places';
import { useLifeGraph } from '@/state/life-graph';
import { radius, useTheme } from '@/ui';

/** Metres per E4 unit (10⁻⁴ degree) of latitude. */
const M_PER_E4 = 11.132;

/** Metres between two E4 points, flat-earth: exact enough over the few hundred metres a ring spans. */
function metresBetween(a: { latE4: number; lonE4: number }, b: { latE4: number; lonE4: number }): number {
  const midLat = ((a.latE4 + b.latE4) / 2) * 1e-4 * (Math.PI / 180);
  return Math.hypot((a.latE4 - b.latE4) * M_PER_E4, (a.lonE4 - b.lonE4) * M_PER_E4 * Math.cos(midLat));
}

/** A ring's room around its farthest pin, and the least it draws so a lone pin still sits inside. */
const RING_MARGIN_M = 80;
const RING_MIN_M = 150;

/**
 * Key places as soft rings around their landmarks, each just large enough to hold the pins of its
 * places (docs/key-places-design.md, section 6.1). Drawn while OX is asking about one and after a Yes;
 * never after a No.
 */
export function ringsFor(keyPlaces: readonly KeyPlace[], placePins: ReadonlyMap<string, PlacePin>): MapRing[] {
  return keyPlaces
    .filter((k) => k.answer === 'YES' || (k.answer === null && k.ask))
    .map((k) => {
      const reach = k.places.reduce((far, p) => {
        const pin = placePins.get(p.merchantId);
        return pin === undefined ? far : Math.max(far, metresBetween(k.landmark, pin));
      }, 0);
      return {
        id: k.id,
        latE4: k.landmark.latE4,
        lonE4: k.landmark.lonE4,
        radiusM: Math.round(Math.max(RING_MIN_M, reach + RING_MARGIN_M)),
        label: k.landmark.name,
      };
    });
}

/**
 * The places with a known position, as pins on an Apple map (docs/places-map-design.md, section 3),
 * with key places as rings around theirs. A pin opens its place, a ring's label its key place. Shown
 * only when the map-display check allowed it; the native view refuses to draw or fetch anything
 * otherwise.
 */
export function PlacesMap({ entries }: { entries: readonly IntelligenceEntry[] }) {
  const theme = useTheme();
  const router = useRouter();
  const { mapDecision, placePins, keyPlaces, memoryParams } = useLifeGraph();
  const pins: MapPin[] = entries.flatMap((entry) => {
    const at = placePins.get(entry.merchant.id);
    return at === undefined ? [] : [{ id: entry.merchant.id, title: entry.merchant.displayName, latE4: at.latE4, lonE4: at.lonE4, approximate: at.approximate }];
  });
  const rings = ringsFor(keyPlaces, placePins);
  const near = rings.length > 0 ? `, near ${rings.map((r) => r.label).join(' and ')}` : '';
  return (
    <PlacesMapView
      style={[styles.map, { backgroundColor: theme.card }]}
      decision={mapDecision}
      pins={pins}
      rings={rings}
      cornerRadius={radius.card}
      accessibilityLabel={`Map of ${pins.length} ${pins.length === 1 ? 'place' : 'places'}${near}`}
      onPinPress={({ nativeEvent }) => router.push({ pathname: '/relationship/[merchantId]', params: { merchantId: nativeEvent.id, ...memoryParams } })}
      onRingPress={({ nativeEvent }) => router.push({ pathname: '/key-place/[id]', params: { id: nativeEvent.id, ...memoryParams } })}
    />
  );
}

const styles = StyleSheet.create({
  // A card like the others: large continuous corners, no stroke.
  map: { height: 320, borderRadius: radius.card, borderCurve: 'continuous', overflow: 'hidden' },
});
