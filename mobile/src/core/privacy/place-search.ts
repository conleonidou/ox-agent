/**
 * The deterministic check before OX sends Apple Maps the words the person typed in the Move pin
 * picker's search bar (docs/places-map-design.md, decision G8). It mirrors landmark-lookup.ts and
 * sits beside the RFC Privacy Gate, whose golden fixtures are frozen: a typed request, default
 * deny, and every decision audited. Only the typed words and the coarse area the map shows may
 * leave; nothing else is accepted, and the audit never holds the words.
 */

export const PLACE_SEARCH_POLICY = {
  /** The typed words, after trimming, in UTF-16 units. */
  maxQueryLength: 80,
  maxPerDay: 30,
  minSpacingMs: 2_000,
  /**
   * The only widths of area a search may name, in metres. The smallest still covers the picker's
   * closest view once its centre is rounded to 2 decimals (about 1.1 km).
   */
  spansM: [5_000, 20_000, 100_000, 400_000],
  maxResults: 8,
} as const;

export type PlaceSearchRequest = Readonly<{
  purpose: 'PLACE_SEARCH';
  destination: 'APPLE_MAPS';
  payload: 'TYPED_QUERY_AND_MAP_REGION';
  /** What the person typed, trimmed. Never built or filled in by OX. */
  query: string;
  /** The middle of the area the map shows, in degrees × 10² (about 1.1 km). */
  latE2: number;
  lonE2: number;
  /** One of PLACE_SEARCH_POLICY.spansM. */
  spanM: number;
}>;

/** What the check needs to know besides the request; read fresh before every request. */
export type PlaceSearchContext = Readonly<{
  personal: boolean;
  /** The person's "Show the map" switch. */
  mapOn: boolean;
  /** The map-display check allows the map the search bar sits on. */
  mapShown: boolean;
  /** Allowed searches in the last 24 hours, from the audit log. */
  requestsToday: number;
  lastRequestAt: number | null;
  now: number;
}>;

export const PLACE_SEARCH_REASONS = [
  'ALLOWED',
  'INVALID_REQUEST',
  'NOT_PERSONAL',
  'MAP_OFF',
  'MAP_NOT_SHOWN',
  'EMPTY_QUERY',
  'QUERY_TOO_LONG',
  'DAILY_LIMIT',
  'TOO_SOON',
  'AUDIT_UNAVAILABLE',
] as const;
export type PlaceSearchReason = (typeof PLACE_SEARCH_REASONS)[number];

export type PlaceSearchDecision = Readonly<{ kind: 'ALLOW' | 'DENY'; reason: PlaceSearchReason }>;

/** The area the map shows, as the pin picker reports it: its centre in degrees × 10⁴ and width in metres. */
export type MapArea = Readonly<{ latE4: number; lonE4: number; spanM: number }>;

/** The typed words as they may be sent: trimmed, with each run of white space as one space. */
export const searchQuery = (typed: string): string => typed.trim().replace(/\s+/g, ' ');

/**
 * The typed request for one search: the words trimmed, the map's centre rounded to 2 decimals and
 * its width widened to the next allowed step (the widest when the map shows more). Null when the
 * area isn't a real one.
 */
export function placeSearchRequest(typed: string, area: MapArea): PlaceSearchRequest | null {
  const { latE4, lonE4, spanM } = area;
  if (![latE4, lonE4, spanM].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (Math.abs(latE4) > 900_000 || Math.abs(lonE4) > 1_800_000 || spanM <= 0) return null;
  const steps = PLACE_SEARCH_POLICY.spansM;
  return {
    purpose: 'PLACE_SEARCH',
    destination: 'APPLE_MAPS',
    payload: 'TYPED_QUERY_AND_MAP_REGION',
    query: searchQuery(typed),
    // "+ 0" so a centre just south or west of zero is 0, never -0.
    latE2: Math.round(latE4 / 100) + 0,
    lonE2: Math.round(lonE4 / 100) + 0,
    spanM: steps.find((step) => step >= spanM) ?? steps[steps.length - 1]!,
  };
}

const KEYS = ['purpose', 'destination', 'payload', 'query', 'latE2', 'lonE2', 'spanM'];

/** Checks run in a fixed order; the first failure is the reason. */
export function evaluatePlaceSearch(request: unknown, context: PlaceSearchContext): PlaceSearchDecision {
  if (!isRequest(request)) return deny('INVALID_REQUEST');
  if (!context.personal) return deny('NOT_PERSONAL');
  if (!context.mapOn) return deny('MAP_OFF');
  if (!context.mapShown) return deny('MAP_NOT_SHOWN');
  if (request.query.length === 0) return deny('EMPTY_QUERY');
  if (request.query.length > PLACE_SEARCH_POLICY.maxQueryLength) return deny('QUERY_TOO_LONG');
  if (context.requestsToday >= PLACE_SEARCH_POLICY.maxPerDay) return deny('DAILY_LIMIT');
  if (context.lastRequestAt !== null && context.now - context.lastRequestAt < PLACE_SEARCH_POLICY.minSpacingMs) {
    return deny('TOO_SOON');
  }
  return { kind: 'ALLOW', reason: 'ALLOWED' };
}

const isInt = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= max;

/**
 * Exactly the typed fields: the words already trimmed (so nothing rides along as white space), a
 * rounded centre and an allowed width; any extra field could carry more than allowed.
 */
function isRequest(r: unknown): r is PlaceSearchRequest {
  if (typeof r !== 'object' || r === null) return false;
  const o = r as Record<string, unknown>;
  return (
    Object.keys(o).length === KEYS.length &&
    KEYS.every((k) => k in o) &&
    o.purpose === 'PLACE_SEARCH' &&
    o.destination === 'APPLE_MAPS' &&
    o.payload === 'TYPED_QUERY_AND_MAP_REGION' &&
    typeof o.query === 'string' &&
    o.query === searchQuery(o.query) &&
    isInt(o.latE2, 9_000) &&
    isInt(o.lonE2, 18_000) &&
    typeof o.spanM === 'number' &&
    (PLACE_SEARCH_POLICY.spansM as readonly number[]).includes(o.spanM)
  );
}

const deny = (reason: PlaceSearchReason): PlaceSearchDecision => ({ kind: 'DENY', reason });
