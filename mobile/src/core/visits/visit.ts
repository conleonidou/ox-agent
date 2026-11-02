import { nameUuid } from '../ids';
import { requireInstant, type ObservationCandidate } from '../model';

/**
 * Validator for completed visits reported by iOS (docs/visits-design.md, section 6.3, amended by
 * docs/place-lookup-design.md, section 3). The full-precision position must agree with its rounded
 * E4 form, which keeps the visit's ID and anchors stable; anything unusual stays unresolved and is not
 * stored (guardrail 7).
 */

export type VisitInput = Readonly<{
  arrival: number;
  departure: number;
  /** Latitude × 10^4 as an integer. */
  latE4: number;
  /** Longitude × 10^4 as an integer. */
  lonE4: number;
  /** Full-precision degrees; absent for visits iOS delivered before full precision was stored. */
  lat?: number;
  lon?: number;
  accuracyM: number;
  receivedAt: number;
}>;

export type Visit = Readonly<{
  arrival: number;
  departure: number;
  latE4: number;
  lonE4: number;
  /** Null for a visit stored rounded only. */
  lat: number | null;
  lon: number | null;
  accuracyM: number;
}>;

export type VisitReason = 'INVALID_TIME' | 'IN_PROGRESS' | 'TOO_SHORT' | 'TOO_LONG' | 'INVALID_POSITION' | 'INACCURATE';

export type VisitResult = Readonly<{ kind: 'visit'; value: Visit }> | Readonly<{ kind: 'unresolved'; reason: VisitReason }>;

export const DEFAULT_VISIT_POLICY = {
  minMinutes: 3,
  maxHours: 16,
  maxAccuracyM: 100,
  /** Apple Pay at the door, just before iOS marks arrival (docs/visits-design.md, section 7). */
  purchaseBeforeArrivalMs: 2 * 60_000,
  /** iOS detects departure late. */
  purchaseAfterDepartureMs: 10 * 60_000,
  anchorRadiusM: 100,
  anchorMinPurchases: 2,
  /** The largest cluster must be at least twice the next. */
  anchorDominance: 2,
  placeRadiusM: 100,
  /** Visits near no place and matching no purchase are deleted after this. */
  unmatchedRetentionDays: 30,
  /** Visits older than this are deleted by the daily check. */
  retentionDays: 365,
} as const;

const MINUTE = 60_000;
/** Date.distantFuture (year 4001) in epoch milliseconds: iOS's marker for a visit still in progress. */
const DISTANT_FUTURE = 64_092_211_200_000;
/** A departure may be reported a little after it is received; a later one is not plausible. */
const CLOCK_SLACK = 5 * MINUTE;
/** Observation confidence for a validated visit; no engine reads it. */
export const VISIT_CONFIDENCE = 0.9;

export function validateVisit(input: VisitInput, policy = DEFAULT_VISIT_POLICY): VisitResult {
  const { arrival, departure, latE4, lonE4, accuracyM, receivedAt } = input;
  const lat = input.lat ?? null;
  const lon = input.lon ?? null;
  if (departure >= DISTANT_FUTURE) return unresolved('IN_PROGRESS');
  try {
    [arrival, departure, receivedAt].forEach(requireInstant);
  } catch {
    return unresolved('INVALID_TIME');
  }
  if (arrival >= departure || departure > receivedAt + CLOCK_SLACK) return unresolved('INVALID_TIME');
  if (departure - arrival < policy.minMinutes * MINUTE) return unresolved('TOO_SHORT');
  if (departure - arrival > policy.maxHours * 60 * MINUTE) return unresolved('TOO_LONG');
  if (
    !Number.isInteger(latE4) ||
    !Number.isInteger(lonE4) ||
    Math.abs(latE4) > 900_000 ||
    Math.abs(lonE4) > 1_800_000 ||
    (latE4 === 0 && lonE4 === 0) ||
    (lat === null) !== (lon === null) ||
    (lat !== null && !agrees(lat, latE4, 90)) ||
    (lon !== null && !agrees(lon, lonE4, 180))
  ) {
    return unresolved('INVALID_POSITION');
  }
  if (!Number.isInteger(accuracyM) || accuracyM <= 0 || accuracyM > policy.maxAccuracyM) return unresolved('INACCURATE');
  return { kind: 'visit', value: { arrival, departure, latE4, lonE4, lat, lon, accuracyM } };
}

/** The Life Graph observation for a validated visit; the ID makes re-delivery idempotent. */
export function visitObservation(visit: Visit): ObservationCandidate {
  const { arrival, departure, latE4, lonE4, lat, lon, accuracyM } = visit;
  return {
    id: nameUuid(`visit:${arrival}:${departure}:${latE4}:${lonE4}`),
    source: 'VISIT',
    occurredAtMillis: arrival,
    sourcePackage: null,
    normalized: {
      type: 'VISIT',
      arrival: String(arrival),
      departure: String(departure),
      lat_e4: String(latE4),
      lon_e4: String(lonE4),
      accuracy_m: String(accuracyM),
      ...(lat === null || lon === null ? {} : { lat: String(lat), lon: String(lon) }),
    },
    confidence: VISIT_CONFIDENCE,
    sensitivity: 'SENSITIVE',
  };
}

/**
 * `degrees` is finite, within ±`limit`, and rounds to `e4`. Swift rounds halves away from zero and
 * JavaScript towards +∞, so an exact half may land on either neighbour.
 */
function agrees(degrees: number, e4: number, limit: number): boolean {
  return Number.isFinite(degrees) && Math.abs(degrees) <= limit && Math.abs(degrees * 10_000 - e4) <= 0.5 + 1e-6;
}

const unresolved = (reason: VisitReason): VisitResult => ({ kind: 'unresolved', reason });
