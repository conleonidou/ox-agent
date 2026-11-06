/**
 * The deterministic check before OX shows the home map (docs/places-map-design.md, section 4).
 * Showing an Apple map makes iOS fetch map tiles for the area on screen, so Apple can see roughly
 * which area is viewed. Like the place lookup it sits beside the RFC Privacy Gate, whose enums are
 * frozen by the Kotlin golden fixtures: a typed request, default deny, every decision audited. The
 * pins are drawn on the iPhone; nothing about them is sent.
 */

export type MapDisplayRequest = Readonly<{ purpose: 'MAP_DISPLAY'; destination: 'APPLE_MAPS'; payload: 'MAP_REGION' }>;

export const MAP_DISPLAY_REQUEST: MapDisplayRequest = { purpose: 'MAP_DISPLAY', destination: 'APPLE_MAPS', payload: 'MAP_REGION' };

export type MapDisplayContext = Readonly<{
  personal: boolean;
  /** The person's "Show the map" switch. */
  mapOn: boolean;
  /** Places with a known position; without one there is nothing to show and nothing is fetched. */
  pins: number;
}>;

export const MAP_DISPLAY_REASONS = ['ALLOWED', 'INVALID_REQUEST', 'NOT_PERSONAL', 'MAP_OFF', 'NO_PINS', 'AUDIT_UNAVAILABLE'] as const;
export type MapDisplayReason = (typeof MAP_DISPLAY_REASONS)[number];

export type MapDisplayDecision = Readonly<{ kind: 'ALLOW' | 'DENY'; reason: MapDisplayReason }>;

const KEYS = ['purpose', 'destination', 'payload'];

/** Checks run in a fixed order; the first failure is the reason. */
export function evaluateMapDisplay(request: unknown, context: MapDisplayContext): MapDisplayDecision {
  if (!isRequest(request)) return deny('INVALID_REQUEST');
  if (!context.personal) return deny('NOT_PERSONAL');
  if (!context.mapOn) return deny('MAP_OFF');
  if (context.pins <= 0) return deny('NO_PINS');
  return { kind: 'ALLOW', reason: 'ALLOWED' };
}

/** Exactly the typed fields; any extra field could carry more than allowed. */
function isRequest(r: unknown): r is MapDisplayRequest {
  if (typeof r !== 'object' || r === null) return false;
  const o = r as Record<string, unknown>;
  return (
    Object.keys(o).length === KEYS.length &&
    o.purpose === 'MAP_DISPLAY' &&
    o.destination === 'APPLE_MAPS' &&
    o.payload === 'MAP_REGION'
  );
}

const deny = (reason: MapDisplayReason): MapDisplayDecision => ({ kind: 'DENY', reason });
