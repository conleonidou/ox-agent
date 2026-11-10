/**
 * The pin picker's moves for VoiceOver (docs/places-map-design.md, decision G7): dragging the map
 * has accessibility actions that move it a step north, south, east or west, and the map's value
 * says how far the pin now is from where it started. Positions are degrees × 10⁴, as the picker
 * reports them.
 */

export type PinPoint = Readonly<{ latE4: number; lonE4: number }>;
export type PinDirection = 'north' | 'south' | 'east' | 'west';

/** Metres per E4 unit (10⁻⁴ degree) of latitude. */
const M_PER_E4 = 11.132;

/** How much shorter a degree of longitude is at this latitude; never zero, so the poles don't divide by it. */
const lonScale = (latE4: number) => Math.max(0.01, Math.cos(latE4 * 1e-4 * (Math.PI / 180)));

/** The point `metres` from `from` in one direction, at least one E4 unit away. */
export function shifted(from: PinPoint, direction: PinDirection, metres: number): PinPoint {
  const lat = Math.max(1, Math.round(metres / M_PER_E4));
  const lon = Math.max(1, Math.round(metres / (M_PER_E4 * lonScale(from.latE4))));
  if (direction === 'north') return { latE4: from.latE4 + lat, lonE4: from.lonE4 };
  if (direction === 'south') return { latE4: from.latE4 - lat, lonE4: from.lonE4 };
  if (direction === 'east') return { latE4: from.latE4, lonE4: from.lonE4 + lon };
  return { latE4: from.latE4, lonE4: from.lonE4 - lon };
}

/** "40 m", "1.2 km": to the nearest 10 m, the precision a position is stored at. */
function distance(metres: number): string {
  const rounded = Math.round(metres / 10) * 10;
  return rounded >= 1000 ? `${(rounded / 1000).toFixed(1)} km` : `${rounded} m`;
}

/** "40 m north, 20 m east of where it started", or "Where it started". */
export function offsetWords(from: PinPoint, to: PinPoint): string {
  const north = (to.latE4 - from.latE4) * M_PER_E4;
  const east = (to.lonE4 - from.lonE4) * M_PER_E4 * lonScale(from.latE4);
  const parts = [
    Math.abs(north) >= 5 ? `${distance(Math.abs(north))} ${north > 0 ? 'north' : 'south'}` : null,
    Math.abs(east) >= 5 ? `${distance(Math.abs(east))} ${east > 0 ? 'east' : 'west'}` : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? 'Where it started' : `${parts.join(', ')} of where it started`;
}

/** What one search of the pin picker gave, as `searchForPin` resolves it (decision G8). */
type SearchOutcome = Readonly<{ results: readonly unknown[] }> | Readonly<{ denied: string }> | Readonly<{ failed: true }>;

export const NO_RESULTS = 'No results';
export const SEARCH_FAILED = 'Couldn’t search. Try again.';
export const SEARCH_LIMIT = 'Search limit reached for today.';

/**
 * The one short line for a search's outcome: "3 results" (spoken by VoiceOver only, since the list
 * itself shows them), "No results", the daily limit, or that it couldn't search, which is also the
 * line for every other refusal.
 */
export function searchWords(outcome: SearchOutcome): string {
  if ('results' in outcome) {
    const n = outcome.results.length;
    return n === 0 ? NO_RESULTS : n === 1 ? '1 result' : `${n} results`;
  }
  return 'denied' in outcome && outcome.denied === 'DAILY_LIMIT' ? SEARCH_LIMIT : SEARCH_FAILED;
}
