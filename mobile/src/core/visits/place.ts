import { distanceM, matchPurchases, placeAnchor, type PlaceAnchor, type PlacedVisit, type PlacePurchase } from './anchor';
import type { UserPin } from './user-pin';
import { DEFAULT_VISIT_POLICY } from './visit';

/**
 * The visits at each place with an anchor (docs/visits-design.md, section 7.4). A visit near two
 * anchors counts for neither, since a shopping centre can't tell them apart. Counts only: these
 * never change routines, missed purchases or merchant resolution.
 *
 * A pin the person placed is the place's anchor (docs/places-map-design.md, decision G7): every
 * function here takes the pins in force, by merchant ID, and uses each instead of what OX worked
 * out from paid visits.
 */

export type PlaceVisit = Readonly<{ id: string; arrival: number; departure: number; paid: boolean }>;

export type PlaceVisits = Readonly<{
  merchantId: string;
  /** Newest first. */
  visits: readonly PlaceVisit[];
  seen30d: number;
  paid30d: number;
  lastVisitMillis: number | null;
  /** Every visit and purchase the anchor and the list were computed from. */
  observationIds: readonly string[];
}>;

type Policy = typeof DEFAULT_VISIT_POLICY;

/** The pins the person placed that are in force, by merchant ID (`userPinsInForce`). */
export type UserPins = ReadonlyMap<string, UserPin>;

const NO_USER_PINS: UserPins = new Map();

const DAY = 86_400_000;

/**
 * Every place's anchor or why it has none, for the places that have Apple Pay purchases or a pin
 * the person placed. That pin is the anchor as it stands, resting on its own record alone.
 */
export function placeAnchors(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  policy: Policy = DEFAULT_VISIT_POLICY,
  userPins: UserPins = NO_USER_PINS,
): PlaceAnchor[] {
  const matches = matchPurchases(visits, purchases, policy);
  const merchants = [...new Set([...purchases.map((p) => p.merchantId), ...userPins.keys()])].sort();
  return merchants.map((m) => {
    const own = userPins.get(m);
    if (own === undefined) return placeAnchor(m, purchases, matches, policy);
    return { kind: 'anchor', merchantId: m, latE4: own.latE4, lonE4: own.lonE4, observationIds: [own.observationId] };
  });
}

/** The visits at every place that has an anchor, by merchant ID. */
export function visitsByPlace(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  now: number,
  policy: Policy = DEFAULT_VISIT_POLICY,
  userPins: UserPins = NO_USER_PINS,
): ReadonlyMap<string, PlaceVisits> {
  const matches = matchPurchases(visits, purchases, policy);
  const anchors = placeAnchors(visits, purchases, policy, userPins).flatMap((a) => (a.kind === 'anchor' ? [a] : []));
  const since = now - 30 * DAY;
  const result = new Map<string, PlaceVisits>();
  for (const anchor of anchors) {
    const others = anchors.filter((a) => a !== anchor);
    const paidVisits = new Set(purchases.filter((p) => p.merchantId === anchor.merchantId).flatMap((p) => matches.get(p.id)?.id ?? []));
    const paidPurchases = purchases.filter((p) => p.merchantId === anchor.merchantId && matches.has(p.id)).map((p) => p.id);
    const here = visits
      .filter((v) => distanceM(v, anchor) <= policy.placeRadiusM && others.every((o) => distanceM(v, o) > policy.placeRadiusM))
      .sort((a, b) => b.arrival - a.arrival || (a.id < b.id ? -1 : 1))
      .map((v) => ({ id: v.id, arrival: v.arrival, departure: v.departure, paid: paidVisits.has(v.id) }));
    const recent = here.filter((v) => v.arrival >= since);
    result.set(anchor.merchantId, {
      merchantId: anchor.merchantId,
      visits: here,
      seen30d: recent.length,
      paid30d: recent.filter((v) => v.paid).length,
      lastVisitMillis: here[0]?.arrival ?? null,
      observationIds: [...new Set([...anchor.observationIds, ...here.map((v) => v.id), ...paidPurchases])].sort(),
    });
  }
  return result;
}

/**
 * Where the home map pins a place (docs/places-map-design.md, section 3). A place the person
 * pinned themselves is pinned there, exactly (decision G7), whatever OX worked out. Otherwise an
 * anchored place is pinned at its anchor. A place with exactly one visit during its Apple Pay
 * purchases is pinned at that visit, marked approximate (owner decision G6). A place whose
 * purchases match visits that disagree (scattered or ambiguous) is not pinned (guardrail 7).
 */
export type PlacePin = Readonly<{
  merchantId: string;
  latE4: number;
  lonE4: number;
  /** Who placed it: the person, by moving the pin, or OX, from paid visits. */
  source: 'person' | 'ox';
  /** Always false for a pin the person placed. */
  approximate: boolean;
  /** For an approximate pin, when the visit began; null otherwise. */
  visitArrival: number | null;
  /** For a pin the person placed, when they set it; null for OX's. */
  setAtMillis: number | null;
  /**
   * What the pin rests on, so whatever is derived from it can follow deletion: OX's visits and
   * purchases, or the one record of the person's pin.
   */
  observationIds: readonly string[];
}>;

export function placePins(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  policy: Policy = DEFAULT_VISIT_POLICY,
  userPins: UserPins = NO_USER_PINS,
): ReadonlyMap<string, PlacePin> {
  const matches = matchPurchases(visits, purchases, policy);
  const pins = new Map<string, PlacePin>();
  for (const anchor of placeAnchors(visits, purchases, policy, userPins)) {
    const id = anchor.merchantId;
    const own = userPins.get(id);
    if (anchor.kind === 'anchor') {
      pins.set(id, {
        merchantId: id,
        latE4: anchor.latE4,
        lonE4: anchor.lonE4,
        source: own === undefined ? 'ox' : 'person',
        approximate: false,
        visitArrival: null,
        setAtMillis: own?.setAtMillis ?? null,
        observationIds: anchor.observationIds,
      });
      continue;
    }
    if (anchor.reason !== 'NOT_ENOUGH_PURCHASES') continue;
    const seen = new Map(purchases.filter((p) => p.merchantId === id).flatMap((p) => (matches.has(p.id) ? [[matches.get(p.id)!.id, matches.get(p.id)!]] : [])));
    if (seen.size !== 1) continue;
    const [visit] = [...seen.values()];
    const purchaseIds = purchases.filter((p) => p.merchantId === id && matches.has(p.id)).map((p) => p.id);
    pins.set(id, {
      merchantId: id,
      latE4: visit!.latE4,
      lonE4: visit!.lonE4,
      source: 'ox',
      approximate: true,
      visitArrival: visit!.arrival,
      setAtMillis: null,
      observationIds: [visit!.id, ...purchaseIds].sort(),
    });
  }
  return pins;
}

/**
 * Where the pin picker opens (decision G7): centred on the place's pin when it has one (the
 * person's, OX's anchor, or its one paid visit), otherwise on the middle of the person's other
 * pins, wide enough to show them. Null when no place is pinned at all: OX then has no position to
 * open the map on, and never uses the iPhone's own.
 */
export type PinPickerStart = Readonly<{
  latE4: number;
  lonE4: number;
  /** The width and height of the area to show, in metres. */
  spanM: number;
  /** `pin`: this place's own pin. `places`: the middle of the other places' pins. */
  from: 'pin' | 'places';
}>;

/** The area shown around one pin, and the least and most shown around several. */
export const PIN_PICKER_SPAN_M = { pin: 500, min: 1_000, max: 100_000 } as const;

export function pinPickerStart(merchantId: string, pins: ReadonlyMap<string, PlacePin>): PinPickerStart | null {
  const own = pins.get(merchantId);
  if (own !== undefined) return { latE4: own.latE4, lonE4: own.lonE4, spanM: PIN_PICKER_SPAN_M.pin, from: 'pin' };
  const others = [...pins.values()];
  if (others.length === 0) return null;
  const lats = others.map((p) => p.latE4);
  const lons = others.map((p) => p.lonE4);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  const latE4 = Math.floor((south + north) / 2);
  const lonE4 = Math.floor((west + east) / 2);
  const extent = Math.max(distanceM({ latE4: south, lonE4 }, { latE4: north, lonE4 }), distanceM({ latE4, lonE4: west }, { latE4, lonE4: east }));
  // A fifth more than the pins span, so the outermost ones aren't on the edge.
  const spanM = Math.round(Math.min(PIN_PICKER_SPAN_M.max, Math.max(PIN_PICKER_SPAN_M.min, extent * 1.2)));
  return { latE4, lonE4, spanM, from: 'places' };
}

/**
 * The visits the daily check deletes (section 8): older than 30 days, near no anchor, and made
 * during no purchase. Any live purchase counts here, bank messages included, so a visit that might
 * still matter is kept.
 */
export function unmatchedVisits(
  visits: readonly PlacedVisit[],
  anchors: readonly PlaceAnchor[],
  purchaseTimes: readonly number[],
  now: number,
  policy: Policy = DEFAULT_VISIT_POLICY,
): string[] {
  const cutoff = now - policy.unmatchedRetentionDays * DAY;
  const placed = anchors.flatMap((a) => (a.kind === 'anchor' ? [a] : []));
  return visits
    .filter(
      (v) =>
        v.arrival < cutoff &&
        placed.every((a) => distanceM(v, a) > policy.placeRadiusM) &&
        purchaseTimes.every((t) => t < v.arrival - policy.purchaseBeforeArrivalMs || t > v.departure + policy.purchaseAfterDepartureMs),
    )
    .map((v) => v.id)
    .sort();
}
