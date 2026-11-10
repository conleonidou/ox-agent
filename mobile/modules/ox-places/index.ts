import { requireNativeModule, requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

/** One shop near a visit, as Apple Maps returned it; validated by validateCandidates before use. */
export type NearbyShop = Readonly<{ name: string; category: string; distanceM: number }>;

/** One landmark near an anchor, as Apple Maps returned it; validated by validateLandmarks before use. */
export type NearbyLandmark = Readonly<{ name: string; category: string; latE4: number; lonE4: number }>;

/**
 * One answer to the person's own search in the Move pin picker, as Apple Maps returned it;
 * validated by validatePinSearchResults before use.
 */
export type PlaceSearchResult = Readonly<{ title: string; subtitle: string; latE4: number; lonE4: number }>;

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
  /**
   * Sends Apple Maps the words the person typed in the Move pin picker and the coarse area its map
   * shows: the centre in degrees × 10² and one of four fixed widths in metres
   * (docs/places-map-design.md, decision G8). Rejects unless `decision` is the place-search check's
   * ALLOW and "Show the map" is on, when Apple Maps does not answer, and when a newer search
   * replaces this one. At most 8, in Apple Maps' order; nothing is kept natively.
   */
  searchPlaces(decision: { kind: string; reason: string }, query: string, latE2: number, lonE2: number, spanM: number): Promise<PlaceSearchResult[]>;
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

/**
 * Where the pin picker opens, or moves to: its centre in degrees × 10⁴ and the width of the area
 * shown, in metres (`pinPickerStart` in mobile/src/core/visits/place.ts). Raise `seq` to move the
 * map to the same values again, as when the person picks the same search result twice.
 */
export type PinPickerStart = Readonly<{ latE4: number; lonE4: number; spanM: number; seq?: number }>;

export type PinPickerProps = ViewProps & {
  /** The map-display check's decision, the home map's own; anything but ALLOW draws and fetches nothing. */
  decision: { kind: string; reason: string };
  /**
   * Where the map opens. The map is centred on it once, and again only when its values change, so
   * re-rendering with the same start never moves the map back under the person's finger. Moving to
   * a search result is a new start: the result's point, a width, and a raised `seq`.
   */
  start: PinPickerStart;
  /** The card's corner radius; the native view keeps the Apple logo and Legal link clear of it. */
  cornerRadius?: number;
  /**
   * The map came to rest: the point under the fixed centre marker, in degrees × 10⁴ (already
   * rounded to 4 decimals), and `spanM`, the width of the area the map shows in whole metres (the
   * area a search is of). Sent once when the map opens, with the start, and after every move.
   */
  onCentreChange: (event: { nativeEvent: { latE4: number; lonE4: number; spanM: number } }) => void;
};

/**
 * The pin picker (docs/places-map-design.md, decision G7): an Apple map the person moves under a
 * fixed centre marker. Map tiles only, behind the same check and "Show the map" switch as the home
 * map; it shows no pins, no user location and no points of interest, and searches nothing itself
 * (the person's typed search, decision G8, is `searchPlaces`, behind its own check).
 */
export const PinPickerView = requireNativeView<PinPickerProps>('OxPlaces', 'OxPlacesPinPickerView');
