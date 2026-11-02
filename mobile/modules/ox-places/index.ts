import { requireNativeModule } from 'expo';

/** One shop near a visit, as Apple Maps returned it; validated by validateCandidates before use. */
export type NearbyShop = Readonly<{ name: string; category: string; distanceM: number }>;

type OxPlacesModule = {
  /** The "Name nearby shops" switch; on unless turned off. */
  enabled(): boolean;
  setEnabled(on: boolean): void;
  /**
   * Asks Apple Maps for shops within `radiusM` of one position. Rejects unless `decision` is the
   * place-lookup check's ALLOW, and when Apple Maps does not answer.
   */
  nearbyShops(decision: { kind: string; reason: string }, lat: number, lon: number, radiusM: number): Promise<NearbyShop[]>;
};

export default requireNativeModule<OxPlacesModule>('OxPlaces');
