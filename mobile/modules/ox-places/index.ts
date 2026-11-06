import { requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

/** One shop near a visit, as Apple Maps returned it; validated by validateCandidates before use. */
export type NearbyShop = Readonly<{ name: string; category: string; distanceM: number }>;

/** One landmark near an anchor, as Apple Maps returned it; validated by validateLandmarks before use. */
export type NearbyLandmark = Readonly<{ name: string; category: string; latE4: number; lonE4: number }>;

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
  /** The "Find key places" switch; off until the person turns it on (docs/key-places-design.md, section 8). */
  landmarksEnabled(): boolean;
  setLandmarksEnabled(on: boolean): void;
  /**
   * Asks Apple Maps for universities, airports, stadiums and convention centres within 1,500 m of one
   * anchor (degrees × 10⁴). Rejects unless `decision` is the landmark-lookup check's ALLOW and the
   * switch is on, and when Apple Maps does not answer. At most 5, nearest first.
   */
  nearbyLandmarks(decision: { kind: string; reason: string }, latE4: number, lonE4: number): Promise<NearbyLandmark[]>;
};

export default requireNativeModule<OxPlacesModule>('OxPlaces');

/**
 * A key place drawn on the home map as a subtle ring with its name (docs/places-map-design.md,
 * section 3, key places decision of 6 November 2026): its KeyPlace ID, centre in degrees × 10⁴,
 * radius in metres and label. Drawn on the device; no request is made for it.
 */
export type MapRing = Readonly<{ id: string; latE4: number; lonE4: number; radiusM: number; label: string }>;

/** A place pinned on the home map: its merchant ID, name and position in degrees × 10⁴. */
export type MapPin = Readonly<{ id: string; title: string; latE4: number; lonE4: number; approximate: boolean }>;

export type PlacesMapProps = ViewProps & {
  /** The map-display check's decision; anything but ALLOW draws and fetches nothing. */
  decision: { kind: string; reason: string };
  pins: readonly MapPin[];
  /** The card's corner radius; the native view keeps the Apple logo and Legal link clear of it. */
  cornerRadius?: number;
  onPinPress: (event: { nativeEvent: { id: string } }) => void;
  /** Key places drawn as rings; none when absent. */
  rings?: readonly MapRing[];
  /** A ring's label was tapped: its KeyPlace ID. */
  onRingPress?: (event: { nativeEvent: { id: string } }) => void;
};

/** The home map (docs/places-map-design.md, section 3). */
export const PlacesMapView = requireNativeView<PlacesMapProps>('OxPlaces');
