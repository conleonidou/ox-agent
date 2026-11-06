import { requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

/** One shop near a visit, as Apple Maps returned it; validated by validateCandidates before use. */
export type NearbyShop = Readonly<{ name: string; category: string; distanceM: number }>;

type OxPlacesModule = {
  /** The "Name nearby shops" switch; on unless turned off. */
  enabled(): boolean;
  setEnabled(on: boolean): void;
  /** The "Show the map" switch; on unless turned off (docs/places-map-design.md, section 5). */
  mapEnabled(): boolean;
  setMapEnabled(on: boolean): void;
  /**
   * Asks Apple Maps for shops within `radiusM` of one position. Rejects unless `decision` is the
   * place-lookup check's ALLOW, and when Apple Maps does not answer.
   */
  nearbyShops(decision: { kind: string; reason: string }, lat: number, lon: number, radiusM: number): Promise<NearbyShop[]>;
};

export default requireNativeModule<OxPlacesModule>('OxPlaces');

/** A place pinned on the home map: its merchant ID, name and position in degrees × 10⁴. */
export type MapPin = Readonly<{ id: string; title: string; latE4: number; lonE4: number; approximate: boolean }>;

export type PlacesMapProps = ViewProps & {
  /** The map-display check's decision; anything but ALLOW draws and fetches nothing. */
  decision: { kind: string; reason: string };
  pins: readonly MapPin[];
  /** The card's corner radius; the native view keeps the Apple logo and Legal link clear of it. */
  cornerRadius?: number;
  onPinPress: (event: { nativeEvent: { id: string } }) => void;
};

/** The home map (docs/places-map-design.md, section 3). */
export const PlacesMapView = requireNativeView<PlacesMapProps>('OxPlaces');
