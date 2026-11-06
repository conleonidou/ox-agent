/**
 * The deterministic check before OX asks Apple Maps which landmarks are near a place's anchor
 * (docs/key-places-design.md, section 4.4). It mirrors place-lookup.ts and sits beside the RFC
 * Privacy Gate, whose golden fixtures are frozen: a typed request, default deny, and every decision
 * audited. Only one rounded position and the fixed radius may leave; nothing else is accepted.
 */

export const LANDMARK_LOOKUP_POLICY = {
  radiusM: 1_500,
  maxPerDay: 10,
  minSpacingMs: 10_000,
  /** A cell looked up this recently reuses that answer. */
  cacheDays: 90,
  /** Failed lookups per cell, one per daily check, before it is left without landmarks. */
  maxAttempts: 3,
} as const;

export type LandmarkLookupRequest = Readonly<{
  purpose: 'LANDMARK_LOOKUP';
  destination: 'APPLE_MAPS';
  payload: 'PLACE_ANCHOR';
  /** The anchor, in degrees × 10⁴ (about 10 m). */
  latE4: number;
  lonE4: number;
  radiusM: number;
}>;

/** What the check needs to know besides the request; read fresh before every request. */
export type LandmarkLookupContext = Readonly<{
  personal: boolean;
  /** Visit recording is on. */
  recording: boolean;
  /** The person's "Find key places" switch. */
  keyPlacesOn: boolean;
  /** Allowed landmark lookups in the last 24 hours, from the audit log. */
  requestsToday: number;
  lastRequestAt: number | null;
  now: number;
}>;

export const LANDMARK_LOOKUP_REASONS = [
  'ALLOWED',
  'INVALID_REQUEST',
  'NOT_PERSONAL',
  'RECORDING_OFF',
  'KEY_PLACES_OFF',
  'RADIUS_NOT_FIXED',
  'DAILY_LIMIT',
  'TOO_SOON',
] as const;
export type LandmarkLookupReason = (typeof LANDMARK_LOOKUP_REASONS)[number];

export type LandmarkLookupDecision = Readonly<{ kind: 'ALLOW' | 'DENY'; reason: LandmarkLookupReason }>;

const KEYS = ['purpose', 'destination', 'payload', 'latE4', 'lonE4', 'radiusM'];

/** Checks run in a fixed order; the first failure is the reason. */
export function evaluateLandmarkLookup(request: unknown, context: LandmarkLookupContext): LandmarkLookupDecision {
  if (!isRequest(request)) return deny('INVALID_REQUEST');
  if (!context.personal) return deny('NOT_PERSONAL');
  if (!context.recording) return deny('RECORDING_OFF');
  if (!context.keyPlacesOn) return deny('KEY_PLACES_OFF');
  if (request.radiusM !== LANDMARK_LOOKUP_POLICY.radiusM) return deny('RADIUS_NOT_FIXED');
  if (context.requestsToday >= LANDMARK_LOOKUP_POLICY.maxPerDay) return deny('DAILY_LIMIT');
  if (context.lastRequestAt !== null && context.now - context.lastRequestAt < LANDMARK_LOOKUP_POLICY.minSpacingMs) {
    return deny('TOO_SOON');
  }
  return { kind: 'ALLOW', reason: 'ALLOWED' };
}

const isE4 = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= max;

/** Exactly the typed fields, with a rounded position; any extra field could carry more than allowed. */
function isRequest(r: unknown): r is LandmarkLookupRequest {
  if (typeof r !== 'object' || r === null) return false;
  const o = r as Record<string, unknown>;
  return (
    Object.keys(o).length === KEYS.length &&
    KEYS.every((k) => k in o) &&
    o.purpose === 'LANDMARK_LOOKUP' &&
    o.destination === 'APPLE_MAPS' &&
    o.payload === 'PLACE_ANCHOR' &&
    isE4(o.latE4, 900_000) &&
    isE4(o.lonE4, 1_800_000) &&
    typeof o.radiusM === 'number' &&
    Number.isInteger(o.radiusM)
  );
}

const deny = (reason: LandmarkLookupReason): LandmarkLookupDecision => ({ kind: 'DENY', reason });
