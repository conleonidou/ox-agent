import { matchPurchases, placeAnchor, type PlacedVisit, type PlacePurchase } from './anchor';
import type { RejectedReason, RejectedStop } from './rejected';
import { DEFAULT_VISIT_POLICY } from './visit';

/**
 * Why a place isn't on the map yet, in one line (docs/welcome-setup-design.md, section 6.1,
 * decision W12). The first row of the table that the records show applies. Each line says only what
 * the records show (guardrail 7): when it can't be known whether recording was on, no line claims
 * it was off, and when nothing applies there is no line at all.
 */

export type MapGapReason = 'RECORDING_OFF' | RejectedReason | 'NO_STOP' | 'NO_STOP_SEEN' | 'SCATTERED';

export type MapGap = Readonly<{ merchantId: string; reason: MapGapReason; line: string }>;

export const MAP_GAP_LINES: Readonly<Record<MapGapReason, string>> = {
  RECORDING_OFF: 'Visit recording was off when you paid here.',
  TOO_SHORT: 'This stop was too short to record.',
  INACCURATE: "iOS couldn't place this stop closely enough.",
  NO_STOP: 'No stop was recorded when you paid here. iOS records one only when you stay a few minutes.',
  NO_STOP_SEEN: 'No stop was recorded when you paid here.',
  SCATTERED: 'Your stops when paying here are too far apart to pin.',
};

/**
 * When visit recording was on. `periods` are the on-periods, oldest first; `from` is null for a
 * period whose start isn't known (recording was on before OX kept its start) and `to` is null while
 * it is still on. Before `knownSince` (when OX began keeping this history), or with it null, a time
 * outside every period is unknown rather than off.
 */
export type RecordingHistory = Readonly<{
  knownSince: number | null;
  periods: readonly Readonly<{ from: number | null; to: number | null }>[];
}>;

export type RecordingAt = 'on' | 'off' | 'unknown';

export function recordingAt(history: RecordingHistory, t: number): RecordingAt {
  const within = (p: RecordingHistory['periods'][number]) => (p.to === null || t <= p.to) && (p.from === null || p.from <= t);
  const inside = history.periods.filter(within);
  if (inside.some((p) => p.from !== null)) return 'on';
  if (inside.length > 0) return 'unknown';
  if (history.knownSince === null || t < history.knownSince) return 'unknown';
  return 'off';
}

type Policy = typeof DEFAULT_VISIT_POLICY;

/** A rejected stop "during" a purchase: the same window a visit has (docs/visits-design.md, 7.2). */
const during = (stop: RejectedStop, t: number, policy: Policy) =>
  stop.arrival - policy.purchaseBeforeArrivalMs <= t && t <= stop.departure + policy.purchaseAfterDepartureMs;

/**
 * The line for one place, or null when it is pinned (anchored, or its one paid visit; see
 * `placePins`), is one of `placed` (the places the person pinned themselves, which are on the map
 * whatever their visits show; docs/places-map-design.md, G7), has no live Apple Pay purchase (bank messages are never matched to visits, D5), or
 * no row applies.
 *
 * Rows, in order: recording was off at every purchase here; a rejected stop during a purchase here
 * was too short, or too rough; recording was on at a purchase here and no stop, stored or rejected,
 * was reported during any of them; the paid visits here disagree (`SCATTERED` or `AMBIGUOUS`, which
 * includes two single visits far apart); no stop matched any purchase here and it isn't known whether
 * recording was on (`NO_STOP_SEEN`, the bare fact without the reason).
 */
export function mapGap(
  merchantId: string,
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  rejected: readonly RejectedStop[],
  recording: RecordingHistory,
  policy: Policy = DEFAULT_VISIT_POLICY,
  placed: ReadonlySet<string> = new Set(),
): MapGap | null {
  if (placed.has(merchantId)) return null;
  return gapOf(merchantId, purchases, matchPurchases(visits, purchases, policy), rejected, recording, policy);
}

function gapOf(
  merchantId: string,
  purchases: readonly PlacePurchase[],
  matches: ReadonlyMap<string, PlacedVisit>,
  rejected: readonly RejectedStop[],
  recording: RecordingHistory,
  policy: Policy,
): MapGap | null {
  const here = purchases.filter((p) => p.merchantId === merchantId);
  if (here.length === 0) return null;
  const anchor = placeAnchor(merchantId, purchases, matches, policy);
  if (anchor.kind === 'anchor') return null;
  const paidVisits = new Set(here.flatMap((p) => matches.get(p.id)?.id ?? []));
  // One paid visit and no more: pinned approximately (decision G6).
  if (anchor.reason === 'NOT_ENOUGH_PURCHASES' && paidVisits.size === 1) return null;

  const gap = (reason: MapGapReason): MapGap => ({ merchantId, reason, line: MAP_GAP_LINES[reason] });
  const stopsAt = (p: PlacePurchase) => rejected.filter((r) => during(r, p.occurredAtMillis, policy));
  // A stop iOS reported during a purchase, stored or rejected, proves recording was on then.
  const states = here.map((p) => (matches.has(p.id) || stopsAt(p).length > 0 ? 'on' : recordingAt(recording, p.occurredAtMillis)));
  if (states.every((s) => s === 'off')) return gap('RECORDING_OFF');
  const stops = here.flatMap(stopsAt);
  if (stops.some((s) => s.reason === 'TOO_SHORT')) return gap('TOO_SHORT');
  if (stops.some((s) => s.reason === 'INACCURATE')) return gap('INACCURATE');
  if (paidVisits.size === 0 && states.some((s) => s === 'on')) return gap('NO_STOP');
  if (anchor.reason === 'SCATTERED' || anchor.reason === 'AMBIGUOUS') return gap('SCATTERED');
  // Whether recording was on isn't known (purchases from before OX kept that history): the records
  // still show that no stop matched, so say that and nothing about why (owner's iPhone, 10 November 2026).
  if (paidVisits.size === 0) return gap('NO_STOP_SEEN');
  return null;
}

/** The line for every place with Apple Pay purchases that isn't on the map, by merchant ID. */
export function mapGaps(
  visits: readonly PlacedVisit[],
  purchases: readonly PlacePurchase[],
  rejected: readonly RejectedStop[],
  recording: RecordingHistory,
  policy: Policy = DEFAULT_VISIT_POLICY,
  placed: ReadonlySet<string> = new Set(),
): ReadonlyMap<string, MapGap> {
  const matches = matchPurchases(visits, purchases, policy);
  const out = new Map<string, MapGap>();
  for (const merchantId of [...new Set(purchases.map((p) => p.merchantId))].sort()) {
    if (placed.has(merchantId)) continue;
    const gap = gapOf(merchantId, purchases, matches, rejected, recording, policy);
    if (gap !== null) out.set(merchantId, gap);
  }
  return out;
}
