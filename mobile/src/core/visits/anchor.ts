import { DEFAULT_VISIT_POLICY } from './visit';

/**
 * Where a place is (docs/visits-design.md, sections 7.1–7.3). A place gets an anchor only after two
 * Apple Pay purchases there were made during visits close together; anything scattered or split
 * stays unknown (guardrail 7). Computed from live observations every time it is read, so deleting a
 * purchase or a visit moves or removes the anchor at once (guardrail 8). No model is involved.
 */

export type Position = Readonly<{ latE4: number; lonE4: number }>;

/** A stored visit, as the anchor and place rules use it. */
export type PlacedVisit = Readonly<{ id: string; arrival: number; departure: number; latE4: number; lonE4: number }>;

/** A live purchase observation and the place it was resolved to. */
export type PlacePurchase = Readonly<{ id: string; merchantId: string; occurredAtMillis: number }>;

export type AnchorUnknownReason = 'NOT_ENOUGH_PURCHASES' | 'SCATTERED' | 'AMBIGUOUS';

export type PlaceAnchor =
  | Readonly<{ kind: 'anchor'; merchantId: string; latE4: number; lonE4: number; observationIds: readonly string[] }>
  | Readonly<{ kind: 'unknown'; merchantId: string; reason: AnchorUnknownReason }>;

type Policy = typeof DEFAULT_VISIT_POLICY;

const EARTH_RADIUS_M = 6_371_000;
const RAD = Math.PI / 180;

/** Equirectangular distance in metres between two E4 positions (section 7.1). */
export function distanceM(a: Position, b: Position): number {
  const phi1 = (a.latE4 / 1e4) * RAD;
  const phi2 = (b.latE4 / 1e4) * RAD;
  const x = ((b.lonE4 - a.lonE4) / 1e4) * RAD * Math.cos((phi1 + phi2) / 2);
  const y = phi2 - phi1;
  return EARTH_RADIUS_M * Math.sqrt(x * x + y * y);
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The visit a purchase was made during (section 7.2): from 2 minutes before arrival to 10 minutes
 * after departure. Of several, the latest that began by the purchase; else the earliest. Ties go
 * to the lower observation ID.
 */
export function matchVisit(purchase: PlacePurchase, visits: readonly PlacedVisit[], policy: Policy = DEFAULT_VISIT_POLICY): PlacedVisit | null {
  const t = purchase.occurredAtMillis;
  const during = visits.filter((v) => v.arrival - policy.purchaseBeforeArrivalMs <= t && t <= v.departure + policy.purchaseAfterDepartureMs);
  const begun = during.filter((v) => v.arrival <= t);
  const pool = begun.length > 0 ? begun : during;
  const best = begun.length > 0 ? Math.max(...pool.map((v) => v.arrival)) : Math.min(...pool.map((v) => v.arrival));
  return pool.filter((v) => v.arrival === best).sort(byId)[0] ?? null;
}

/** Each purchase's visit, by purchase ID; purchases made during no visit are absent. */
export function matchPurchases(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  policy: Policy = DEFAULT_VISIT_POLICY,
): ReadonlyMap<string, PlacedVisit> {
  const matches = new Map<string, PlacedVisit>();
  for (const p of purchases) {
    const v = matchVisit(p, visits, policy);
    if (v !== null) matches.set(p.id, v);
  }
  return matches;
}

/** Floor of the median, so an even count rounds down to an integer. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.floor((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** The anchor of one place from the visits its purchases matched (section 7.3). */
export function placeAnchor(
  merchantId: string,
  purchases: readonly PlacePurchase[],
  matches: ReadonlyMap<string, PlacedVisit>,
  policy: Policy = DEFAULT_VISIT_POLICY,
): PlaceAnchor {
  // One position per visit: two purchases in one visit count once.
  const visits = new Map<string, { visit: PlacedVisit; purchaseIds: string[] }>();
  for (const p of purchases) {
    if (p.merchantId !== merchantId) continue;
    const v = matches.get(p.id);
    if (v === undefined) continue;
    const seen = visits.get(v.id) ?? { visit: v, purchaseIds: [] };
    seen.purchaseIds.push(p.id);
    visits.set(v.id, seen);
  }
  if (visits.size < policy.anchorMinPurchases) return { kind: 'unknown', merchantId, reason: 'NOT_ENOUGH_PURCHASES' };

  let remaining = [...visits.values()].sort((a, b) => byId(a.visit, b.visit));
  const clusters: (typeof remaining)[] = [];
  while (remaining.length > 0) {
    const neighbours = (c: (typeof remaining)[number]) => remaining.filter((o) => distanceM(c.visit, o.visit) <= policy.anchorRadiusM);
    // Most neighbours first; `remaining` is in ID order, so the first maximum is the lower ID.
    const centre = remaining.reduce((best, c) => (neighbours(c).length > neighbours(best).length ? c : best));
    const cluster = neighbours(centre);
    clusters.push(cluster);
    remaining = remaining.filter((o) => !cluster.includes(o));
  }
  clusters.sort((a, b) => b.length - a.length);
  const [largest, second] = clusters;
  if (largest!.length < policy.anchorMinPurchases) return { kind: 'unknown', merchantId, reason: 'SCATTERED' };
  if (second !== undefined && second.length > largest!.length / policy.anchorDominance) return { kind: 'unknown', merchantId, reason: 'AMBIGUOUS' };
  return {
    kind: 'anchor',
    merchantId,
    latE4: median(largest!.map((c) => c.visit.latE4)),
    lonE4: median(largest!.map((c) => c.visit.lonE4)),
    observationIds: largest!.flatMap((c) => [c.visit.id, ...c.purchaseIds]).sort(),
  };
}
