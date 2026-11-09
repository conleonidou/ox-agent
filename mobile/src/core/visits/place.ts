import { distanceM, matchPurchases, placeAnchor, type PlaceAnchor, type PlacedVisit, type PlacePurchase } from './anchor';
import { DEFAULT_VISIT_POLICY } from './visit';

/**
 * The visits at each place with an anchor (docs/visits-design.md, section 7.4). A visit near two
 * anchors counts for neither, since a shopping centre can't tell them apart. Counts only: these
 * never change routines, missed purchases or merchant resolution.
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

const DAY = 86_400_000;

/** Every place's anchor or why it has none, for the places that have purchases. */
export function placeAnchors(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  policy: Policy = DEFAULT_VISIT_POLICY,
): PlaceAnchor[] {
  const matches = matchPurchases(visits, purchases, policy);
  const merchants = [...new Set(purchases.map((p) => p.merchantId))].sort();
  return merchants.map((m) => placeAnchor(m, purchases, matches, policy));
}

/** The visits at every place that has an anchor, by merchant ID. */
export function visitsByPlace(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  now: number,
  policy: Policy = DEFAULT_VISIT_POLICY,
): ReadonlyMap<string, PlaceVisits> {
  const matches = matchPurchases(visits, purchases, policy);
  const anchors = placeAnchors(visits, purchases, policy).flatMap((a) => (a.kind === 'anchor' ? [a] : []));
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
 * Where the home map pins a place (docs/places-map-design.md, section 3). An anchored place is
 * pinned at its anchor. A place with exactly one visit during its Apple Pay purchases is pinned at
 * that visit, marked approximate (owner decision G6). A place whose purchases match visits that
 * disagree (scattered or ambiguous) is not pinned (guardrail 7).
 */
export type PlacePin = Readonly<{
  merchantId: string;
  latE4: number;
  lonE4: number;
  approximate: boolean;
  /** For an approximate pin, when the visit began; null for an anchor. */
  visitArrival: number | null;
  /** The visits and purchases the pin rests on, so whatever is derived from it can follow deletion. */
  observationIds: readonly string[];
}>;

export function placePins(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  policy: Policy = DEFAULT_VISIT_POLICY,
): ReadonlyMap<string, PlacePin> {
  const matches = matchPurchases(visits, purchases, policy);
  const pins = new Map<string, PlacePin>();
  for (const anchor of placeAnchors(visits, purchases, policy)) {
    const id = anchor.merchantId;
    if (anchor.kind === 'anchor') {
      pins.set(id, { merchantId: id, latE4: anchor.latE4, lonE4: anchor.lonE4, approximate: false, visitArrival: null, observationIds: anchor.observationIds });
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
      approximate: true,
      visitArrival: visit!.arrival,
      observationIds: [visit!.id, ...purchaseIds].sort(),
    });
  }
  return pins;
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
