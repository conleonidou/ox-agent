import { nameUuid } from '../ids';
import type { ObservationCandidate } from '../model';

/**
 * Shops near a visit, as Apple Maps returned them (docs/place-lookup-design.md, sections 4.4 and 5).
 * They are candidates only: a visit is never shown as "at" one of them until a purchase confirms it
 * (phase L-3), and they never change routines or merchant resolution.
 */

export type PlaceCandidate = Readonly<{ name: string; category: string; distanceM: number }>;

export const MAX_CANDIDATES = 5;
const MAX_NAME = 120;
const MAX_CATEGORY = 64;
/** Beyond the largest search radius plus slack, a result is not near the visit. */
const MAX_DISTANCE_M = 500;

/**
 * What the native module returned, checked before anything is stored: names trimmed and bounded,
 * whole-metre distances, nearest first, at most 5. Null when the shape is wrong at all.
 */
export function validateCandidates(raw: unknown): PlaceCandidate[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PlaceCandidate[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return null;
    const { name, category, distanceM } = item as Record<string, unknown>;
    if (typeof name !== 'string' || typeof category !== 'string' || typeof distanceM !== 'number') return null;
    const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
    if (trimmed.length === 0 || category.length > MAX_CATEGORY) continue;
    if (!Number.isFinite(distanceM) || distanceM < 0 || distanceM > MAX_DISTANCE_M) continue;
    out.push({ name: trimmed, category, distanceM: Math.round(distanceM) });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, MAX_CANDIDATES);
}

/** A lookup's outcome for one visit: the candidates found (maybe none), or a failed attempt. */
export type PlacesResult = Readonly<{ kind: 'found'; candidates: readonly PlaceCandidate[] }> | Readonly<{ kind: 'failed'; attempt: number }>;

export type VisitRef = Readonly<{ id: string; arrival: number; latE4: number; lonE4: number }>;

/**
 * The VISIT_PLACES observation for a visit. It names its visit, so deleting the visit deletes it
 * (guardrail 8), and carries the visit's E4 cell for the 30-day reuse. A found result has one fixed
 * ID per visit; each failed attempt its own.
 */
export function placesObservation(visit: VisitRef, result: PlacesResult): ObservationCandidate {
  const common = { type: 'VISIT_PLACES', visit_id: visit.id, lat_e4: String(visit.latE4), lon_e4: String(visit.lonE4) };
  return {
    id: nameUuid(result.kind === 'found' ? `visit-places:${visit.id}` : `visit-places:${visit.id}:failed:${result.attempt}`),
    source: 'VISIT_PLACES',
    occurredAtMillis: visit.arrival,
    sourcePackage: null,
    normalized:
      result.kind === 'found'
        ? { ...common, status: 'FOUND', candidates: JSON.stringify(result.candidates) }
        : { ...common, status: 'FAILED' },
    confidence: 0.5,
    sensitivity: 'SENSITIVE',
  };
}

/** Reads stored candidates back; anything malformed counts as none. */
export function parseCandidates(json: string | undefined): PlaceCandidate[] {
  if (json === undefined) return [];
  try {
    return validateCandidates(JSON.parse(json)) ?? [];
  } catch {
    return [];
  }
}

/** "Near Alphamega, Starbucks · about 20 m", or null without candidates. Never "at". */
export function nearLine(candidates: readonly PlaceCandidate[]): string | null {
  const [nearest, second] = candidates;
  if (nearest === undefined) return null;
  return `Near ${[nearest, second].flatMap((c) => (c === undefined ? [] : [c.name])).join(', ')} · about ${nearest.distanceM} m`;
}
