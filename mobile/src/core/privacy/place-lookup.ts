/**
 * The deterministic check before OX asks Apple Maps which shops are near a visit
 * (docs/place-lookup-design.md, section 4.5). It sits beside the RFC Privacy Gate, whose enums are
 * frozen by the Kotlin golden fixtures, and follows the same rules: a typed request, default deny,
 * and every decision audited. Only one position and a radius may leave; nothing else is accepted.
 */

export const PLACE_LOOKUP_POLICY = {
  minRadiusM: 30,
  maxRadiusM: 150,
  maxPerDay: 50,
  minSpacingMs: 10_000,
  /** A position whose E4 cell was looked up this recently reuses that answer. */
  cacheDays: 30,
  /** Failed lookups per visit, one per daily check, before it is left without candidates. */
  maxAttempts: 3,
} as const;

export type PlaceLookupRequest = Readonly<{
  purpose: 'PLACE_LOOKUP';
  destination: 'APPLE_MAPS';
  payload: 'VISIT_POSITION';
  lat: number;
  lon: number;
  radiusM: number;
}>;

/** What the check needs to know besides the request; read fresh before every request. */
export type PlaceLookupContext = Readonly<{
  personal: boolean;
  /** Visit recording is on. */
  recording: boolean;
  /** The person's "Name nearby shops" switch. */
  lookupsOn: boolean;
  /** Allowed lookups in the last 24 hours, from the audit log. */
  requestsToday: number;
  lastRequestAt: number | null;
  now: number;
}>;

export const PLACE_LOOKUP_REASONS = [
  'ALLOWED',
  'INVALID_REQUEST',
  'NOT_PERSONAL',
  'RECORDING_OFF',
  'LOOKUPS_OFF',
  'RADIUS_OUT_OF_RANGE',
  'DAILY_LIMIT',
  'TOO_SOON',
] as const;
export type PlaceLookupReason = (typeof PLACE_LOOKUP_REASONS)[number];

export type PlaceLookupDecision = Readonly<{ kind: 'ALLOW' | 'DENY'; reason: PlaceLookupReason }>;

/** The search radius for a visit: its accuracy, at least 30 m; null when too rough to name a shop. */
export function lookupRadius(accuracyM: number): number | null {
  if (!Number.isFinite(accuracyM) || accuracyM <= 0 || accuracyM > PLACE_LOOKUP_POLICY.maxRadiusM) return null;
  return Math.max(PLACE_LOOKUP_POLICY.minRadiusM, Math.ceil(accuracyM));
}

const KEYS = ['purpose', 'destination', 'payload', 'lat', 'lon', 'radiusM'];

/** Checks run in a fixed order; the first failure is the reason. */
export function evaluatePlaceLookup(request: unknown, context: PlaceLookupContext): PlaceLookupDecision {
  if (!isRequest(request)) return deny('INVALID_REQUEST');
  if (!context.personal) return deny('NOT_PERSONAL');
  if (!context.recording) return deny('RECORDING_OFF');
  if (!context.lookupsOn) return deny('LOOKUPS_OFF');
  if (request.radiusM < PLACE_LOOKUP_POLICY.minRadiusM || request.radiusM > PLACE_LOOKUP_POLICY.maxRadiusM) {
    return deny('RADIUS_OUT_OF_RANGE');
  }
  if (context.requestsToday >= PLACE_LOOKUP_POLICY.maxPerDay) return deny('DAILY_LIMIT');
  if (context.lastRequestAt !== null && context.now - context.lastRequestAt < PLACE_LOOKUP_POLICY.minSpacingMs) {
    return deny('TOO_SOON');
  }
  return { kind: 'ALLOW', reason: 'ALLOWED' };
}

/** Exactly the typed fields, with a real position; any extra field could carry more than allowed. */
function isRequest(r: unknown): r is PlaceLookupRequest {
  if (typeof r !== 'object' || r === null) return false;
  const o = r as Record<string, unknown>;
  return (
    Object.keys(o).length === KEYS.length &&
    KEYS.every((k) => k in o) &&
    o.purpose === 'PLACE_LOOKUP' &&
    o.destination === 'APPLE_MAPS' &&
    o.payload === 'VISIT_POSITION' &&
    typeof o.lat === 'number' &&
    typeof o.lon === 'number' &&
    Number.isFinite(o.lat) &&
    Number.isFinite(o.lon) &&
    Math.abs(o.lat) <= 90 &&
    Math.abs(o.lon) <= 180 &&
    typeof o.radiusM === 'number' &&
    Number.isInteger(o.radiusM)
  );
}

const deny = (reason: PlaceLookupReason): PlaceLookupDecision => ({ kind: 'DENY', reason });
