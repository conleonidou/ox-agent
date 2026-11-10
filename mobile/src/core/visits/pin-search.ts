/**
 * One answer to the person's own search in the Move pin picker (docs/places-map-design.md, decision
 * G8): what Apple Maps calls the point, its address line, and the point in degrees × 10⁴. Shown
 * once so the person can move the map there; never stored.
 */
export type PinSearchResult = Readonly<{ title: string; subtitle: string; latE4: number; lonE4: number }>;

const MAX_RESULTS = 8;
const MAX_TITLE = 120;
const MAX_SUBTITLE = 160;

const line = (text: string, max: number) => text.trim().replace(/\s+/g, ' ').slice(0, max);
const isE4 = (v: number, max: number) => Number.isInteger(v) && Math.abs(v) <= max;
const same = (a: PinSearchResult, b: PinSearchResult) => a.title === b.title && a.subtitle === b.subtitle && a.latE4 === b.latE4 && a.lonE4 === b.lonE4;

/**
 * What the native module returned, checked before it is shown: titles and address lines trimmed and
 * bounded, E4 integers on Earth, no duplicates, in Apple Maps' order, at most 8. Null when the
 * shape is wrong at all.
 */
export function validatePinSearchResults(raw: unknown): PinSearchResult[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PinSearchResult[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return null;
    const { title, subtitle, latE4, lonE4 } = item as Record<string, unknown>;
    if (typeof title !== 'string' || typeof subtitle !== 'string' || typeof latE4 !== 'number' || typeof lonE4 !== 'number') return null;
    const result: PinSearchResult = { title: line(title, MAX_TITLE), subtitle: line(subtitle, MAX_SUBTITLE), latE4, lonE4 };
    if (result.title.length === 0 || !isE4(latE4, 900_000) || !isE4(lonE4, 1_800_000) || out.some((r) => same(r, result))) continue;
    out.push(result);
  }
  return out.slice(0, MAX_RESULTS);
}
