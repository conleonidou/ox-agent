/**
 * Key places (docs/key-places-design.md, sections 5 and 6). Landmarks near each place's anchor, as
 * Apple Maps returned them, link a place to a university, airport, stadium or convention centre by
 * fixed distances; several linked places, or one with many purchases, make a key place. Pure and
 * computed when read from live observations, so deleting a purchase, a visit, a lookup or an answer
 * changes the result at once (guardrail 8). No model is involved (guardrail 2).
 */

export type LandmarkCategory = 'university' | 'airport' | 'stadium' | 'conventionCenter';
export type Landmark = Readonly<{ name: string; category: LandmarkCategory; latE4: number; lonE4: number }>;
export type KeyPlaceAnswer = 'YES' | 'NO' | 'NOT_NOW';
export type KeyPlace = Readonly<{
  /** Stable: nameUuid(`key-place:${name}:${category}:${latE4}:${lonE4}`). */
  id: string;
  landmark: Landmark;
  places: readonly Readonly<{ merchantId: string; name: string }>[];
  purchases: number;
  lastPurchaseMillis: number;
  /** null = unanswered (or Not now and not due again). */
  answer: 'YES' | 'NO' | null;
  /** Unanswered and due to be asked now. */
  ask: boolean;
  observationIds: readonly string[];
}>;
