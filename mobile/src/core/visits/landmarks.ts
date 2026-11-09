import { nameUuid } from '../ids';
import type { ObservationCandidate } from '../model';
import { distanceM, type Position } from './anchor';

/**
 * Key places (docs/key-places-design.md, sections 4.3, 5 and 6). Landmarks near each place's anchor,
 * as Apple Maps returned them, link a place to a university, airport, stadium or convention centre by
 * fixed distances; several linked places, or one with many purchases, make a key place. "Near",
 * never "inside": a landmark is one point, not an outline. Pure and computed when read from live
 * observations, so deleting a purchase, a visit, a lookup or an answer changes the result at once
 * (guardrail 8). No model is involved (guardrail 2). Only the person's answer is a fact about them.
 */

export type LandmarkCategory = 'university' | 'airport' | 'stadium' | 'conventionCenter';
export type Landmark = Readonly<{ name: string; category: LandmarkCategory; latE4: number; lonE4: number }>;
export type KeyPlaceAnswer = 'YES' | 'NO' | 'NOT_NOW';
export type KeyPlace = Readonly<{
  /** Stable: nameUuid(`key-place:${name}:${category}:${latE4}:${lonE4}`). */
  id: string;
  landmark: Landmark;
  places: readonly Readonly<{ merchantId: string; name: string }>[];
  purchases: number;
  lastPurchaseMillis: number;
  /** null = unanswered (or Not now and not due again). */
  answer: 'YES' | 'NO' | null;
  /** Unanswered and due to be asked now. */
  ask: boolean;
  observationIds: readonly string[];
}>;

export const LANDMARK_CATEGORIES: readonly LandmarkCategory[] = ['university', 'airport', 'stadium', 'conventionCenter'];

export const KEY_PLACE_POLICY = {
  // A place links to a landmark only within this distance of the landmark's point.
  linkRadiusM: { university: 800, airport: 1_500, stadium: 300, conventionCenter: 300 },
  // The nearest landmark wins only if the next is at least this much farther away.
  linkDominance: 1.5,
  // Landmarks of one category this close together are one site (a campus's departments).
  siteRadiusM: { university: 300, airport: 1_500, stadium: 150, conventionCenter: 150 },
  minPlaces: 2, // a key place has at least 2 linked places...
  minPurchases: 6, // ...or one linked place with at least 6 purchases
} as const;

type Policy = typeof KEY_PLACE_POLICY;

export const MAX_LANDMARKS = 10;
const MAX_NAME = 120;
/** Beyond the 1,500 m search radius plus slack, a result is not near the anchor. */
const MAX_DISTANCE_M = 2_000;

const isCategory = (v: unknown): v is LandmarkCategory => typeof v === 'string' && (LANDMARK_CATEGORIES as readonly string[]).includes(v);
const isE4 = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= max;
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sameLandmark = (a: Landmark, b: Landmark) => a.name === b.name && a.category === b.category && a.latE4 === b.latE4 && a.lonE4 === b.lonE4;

/**
 * What the native module returned for one anchor cell, checked before anything is stored: names
 * trimmed and bounded, only the four categories, E4 integers, near the cell, no duplicates, nearest
 * first, at most 10. Null when the shape is wrong at all.
 */
export function validateLandmarks(raw: unknown, cell: Position): Landmark[] | null {
  if (!Array.isArray(raw)) return null;
  const out: Landmark[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) return null;
    const { name, category, latE4, lonE4 } = item as Record<string, unknown>;
    if (typeof name !== 'string' || typeof category !== 'string' || typeof latE4 !== 'number' || typeof lonE4 !== 'number') return null;
    const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
    if (trimmed.length === 0 || !isCategory(category) || !isE4(latE4, 900_000) || !isE4(lonE4, 1_800_000)) continue;
    const landmark: Landmark = { name: trimmed, category, latE4, lonE4 };
    if (distanceM(cell, landmark) > MAX_DISTANCE_M || out.some((l) => sameLandmark(l, landmark))) continue;
    out.push(landmark);
  }
  return out
    .sort((a, b) => distanceM(cell, a) - distanceM(cell, b) || compare(a.name, b.name) || compare(a.category, b.category))
    .slice(0, MAX_LANDMARKS);
}

/** A lookup's outcome for one anchor cell: the landmarks found (maybe none), or a failed attempt. */
export type LandmarksResult = Readonly<{ kind: 'found'; landmarks: readonly Landmark[] }> | Readonly<{ kind: 'failed'; attempt: number }>;

export const cellKey = (cell: Position) => `${cell.latE4}:${cell.lonE4}`;

/**
 * The PLACE_LANDMARKS observation for an anchor cell, looked up at `lookedUpAt`. It names its cell,
 * so the daily check can delete it when no live anchor uses the cell (guardrail 8). Each lookup and
 * each failed attempt has its own ID, so a cell deleted and later anchored again can be looked up anew.
 */
export function landmarksObservation(cell: Position, result: LandmarksResult, lookedUpAt: number): ObservationCandidate {
  const key = cellKey(cell);
  const common = { type: 'PLACE_LANDMARKS', cell: key, lat_e4: String(cell.latE4), lon_e4: String(cell.lonE4) };
  return {
    id: nameUuid(result.kind === 'found' ? `place-landmarks:${key}:${lookedUpAt}` : `place-landmarks:${key}:failed:${result.attempt}:${lookedUpAt}`),
    source: 'PLACE_LANDMARKS',
    occurredAtMillis: lookedUpAt,
    sourcePackage: null,
    normalized:
      result.kind === 'found' ? { ...common, status: 'FOUND', landmarks: JSON.stringify(result.landmarks) } : { ...common, status: 'FAILED' },
    confidence: 0.5,
    sensitivity: 'SENSITIVE',
  };
}

/** Reads stored landmarks back; anything malformed counts as none. */
export function parseLandmarks(json: string | undefined, cell: Position): Landmark[] {
  if (json === undefined) return [];
  try {
    return validateLandmarks(JSON.parse(json), cell) ?? [];
  } catch {
    return [];
  }
}

export type LandmarkLink =
  | Readonly<{ kind: 'linked'; landmark: Landmark; distanceM: number }>
  | Readonly<{ kind: 'unknown'; reason: 'NONE_NEAR' | 'AMBIGUOUS' }>;

/**
 * Words a landmark's name must contain to count for its category, in English or Greek. Apple Maps
 * also files shops, offices and addresses under these categories ("nailscy" as a university); a
 * name that doesn't say what it is stays out rather than being guessed (guardrail 7).
 */
const NAME_WORDS: Readonly<Record<LandmarkCategory, readonly string[]>> = {
  university: ['university', 'universit', 'college', 'institute', 'academy', 'faculty', 'department', 'school', 'campus', 'πανεπιστ', 'σχολ', 'κολλ', 'ακαδημ', 'ινστιτ', 'τμήμα'],
  airport: ['airport', 'αεροδρ', 'αερολιμ'],
  stadium: ['stadium', 'arena', 'sport', 'γήπεδο', 'στάδιο', 'αθλητ'],
  conventionCenter: ['convention', 'conference', 'congress', 'expo', 'exhibition', 'συνεδρ', 'εκθεσ'],
};

const fold = (name: string) => name.toLocaleLowerCase('el').normalize('NFD').replace(/\p{M}/gu, '');
const saysWhatItIs = (l: Landmark) => NAME_WORDS[l.category].some((w) => fold(l.name).includes(fold(w)));
const words = (name: string) => name.split(/[\s,;:()\-–/]+/).filter((w) => w.length > 0);

/**
 * The name a site goes by: the longest run of words that at least two of its landmarks share and
 * that says what it is ("University of Cyprus" from "MBA Program, University of Cyprus" and
 * "University of Cyprus Department of Physics"); otherwise the nearest landmark's own name.
 */
function siteName(members: readonly Landmark[], category: LandmarkCategory): string {
  let best = '';
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      const a = words(members[i]!.name);
      const b = words(members[j]!.name);
      for (let x = 0; x < a.length; x++) {
        for (let y = 0; y < b.length; y++) {
          let n = 0;
          while (x + n < a.length && y + n < b.length && fold(a[x + n]!) === fold(b[y + n]!)) n++;
          const run = a.slice(x, x + n).join(' ');
          const fits = NAME_WORDS[category].some((w) => fold(run).includes(fold(w)));
          if (n >= 2 && fits && (run.length > best.length || (run.length === best.length && compare(run, best) < 0))) best = run;
        }
      }
    }
  }
  return best.length > 0 ? best : members[0]!.name;
}

/**
 * Section 5.2: the landmarks whose names say what they are, gathered into sites (same category,
 * within its site radius of the site's nearest landmark), each at its nearest landmark's point and
 * under its shared name. Then: the sites within their category's link radius; none is no link; a
 * second one closer than 1.5 × the nearest's distance is AMBIGUOUS (a café between a campus and a
 * stadium); otherwise the nearest. A place without a position is never passed here (guardrail 7).
 */
export function linkPlace(anchor: Position, landmarks: readonly Landmark[], policy: Policy = KEY_PLACE_POLICY): LandmarkLink {
  const near = landmarks
    .filter((l, i) => landmarks.findIndex((o) => sameLandmark(o, l)) === i)
    .filter(saysWhatItIs)
    .map((landmark) => ({ landmark, distanceM: distanceM(anchor, landmark) }))
    .filter((c) => c.distanceM <= policy.linkRadiusM[c.landmark.category])
    .sort((a, b) => a.distanceM - b.distanceM || compare(a.landmark.name, b.landmark.name));
  const sites: { landmark: Landmark; distanceM: number }[] = [];
  let remaining = near;
  while (remaining.length > 0) {
    const head = remaining[0]!;
    const radius = policy.siteRadiusM[head.landmark.category];
    const members = remaining.filter((c) => c.landmark.category === head.landmark.category && distanceM(head.landmark, c.landmark) <= radius);
    const name = siteName(
      members.map((c) => c.landmark),
      head.landmark.category,
    );
    sites.push({ landmark: { ...head.landmark, name }, distanceM: head.distanceM });
    remaining = remaining.filter((c) => !members.includes(c));
  }
  const [nearest, second] = sites;
  if (nearest === undefined) return { kind: 'unknown', reason: 'NONE_NEAR' };
  if (second !== undefined && second.distanceM < policy.linkDominance * nearest.distanceM) return { kind: 'unknown', reason: 'AMBIGUOUS' };
  return { kind: 'linked', landmark: nearest.landmark, distanceM: Math.round(nearest.distanceM) };
}

/**
 * A key place's ID: its site's name and category, and its point on a 0.01° grid (about 1 km), so
 * places near different departments of one campus share it, and an answer outlives small shifts.
 */
export const keyPlaceId = (l: Landmark) => nameUuid(`key-place:${l.name}:${l.category}:${Math.round(l.latE4 / 100)}:${Math.round(l.lonE4 / 100)}`);

/** A place with an anchor and the landmarks stored for its cell. */
export type AnchoredPlace = Readonly<{
  merchantId: string;
  latE4: number;
  lonE4: number;
  landmarks: readonly Landmark[];
  /** The anchor's visits and purchases, and the PLACE_LANDMARKS observation. */
  observationIds: readonly string[];
}>;

/** What the person sees of a place: its name and live purchases. */
export type PlaceSummary = Readonly<{ merchantId: string; name: string; purchases: number; lastPurchaseMillis: number; observationIds: readonly string[] }>;

/** A stored answer, read back from a KEY_PLACE_* observation. */
export type StoredKeyPlaceAnswer = Readonly<{
  observationId: string;
  keyPlaceId: string;
  landmark: Landmark;
  answer: KeyPlaceAnswer;
  answeredAtMillis: number;
  /** For Not now: the newest purchase at a linked place when it was dismissed. */
  untilMillis: number | null;
}>;

export type KeyPlacesResult = Readonly<{
  keyPlaces: readonly KeyPlace[];
  /** merchantId -> linked landmark, for every linked place (the "Near …" line). */
  landmarkOf: Readonly<Record<string, Landmark>>;
}>;

/**
 * Section 5.3 and 6.2: groups linked places by landmark; a group is a key place with at least 2
 * places, or one place with at least 6 purchases. The latest Yes or No is its answer; No is never
 * asked again; Not now is asked again only after a purchase at a linked place newer than the
 * dismissal (like PLACE_HIDDEN). A confirmed key place whose places all lost their links stays,
 * with no places, until the person deletes the answer.
 */
export function keyPlaces(
  anchored: readonly AnchoredPlace[],
  summaries: readonly PlaceSummary[],
  answers: readonly StoredKeyPlaceAnswer[],
  policy: Policy = KEY_PLACE_POLICY,
): KeyPlacesResult {
  const byMerchant = new Map(summaries.map((s) => [s.merchantId, s]));
  const landmarkOf: Record<string, Landmark> = {};
  const groups = new Map<string, { landmark: Landmark; places: { summary: PlaceSummary; observationIds: readonly string[] }[] }>();
  for (const place of [...anchored].sort((a, b) => compare(a.merchantId, b.merchantId))) {
    const summary = byMerchant.get(place.merchantId);
    if (summary === undefined) continue;
    const link = linkPlace(place, place.landmarks, policy);
    if (link.kind !== 'linked') continue;
    // Places near one site (each perhaps nearest a different department) join one key place.
    const l = link.landmark;
    const joined = [...groups].find(
      ([, g]) => g.landmark.name === l.name && g.landmark.category === l.category && distanceM(g.landmark, l) <= policy.linkRadiusM[l.category],
    );
    const [id, group] = joined ?? [keyPlaceId(l), { landmark: l, places: [] }];
    landmarkOf[place.merchantId] = group.landmark;
    group.places.push({ summary, observationIds: place.observationIds });
    groups.set(id, group);
  }

  const answersFor = (id: string) => answers.filter((a) => a.keyPlaceId === id);
  const latest = (list: readonly StoredKeyPlaceAnswer[]) =>
    [...list].sort((a, b) => b.answeredAtMillis - a.answeredAtMillis || compare(a.observationId, b.observationId))[0];

  const result: KeyPlace[] = [];
  for (const [id, { landmark, places }] of groups) {
    const purchases = places.reduce((n, p) => n + p.summary.purchases, 0);
    const lastPurchaseMillis = Math.max(...places.map((p) => p.summary.lastPurchaseMillis));
    const own = answersFor(id);
    const decided = latest(own.filter((a) => a.answer !== 'NOT_NOW'));
    const answer = decided === undefined ? null : decided.answer === 'YES' ? 'YES' : 'NO';
    const qualifies = places.length >= policy.minPlaces || places.some((p) => p.summary.purchases >= policy.minPurchases);
    if (!qualifies && answer !== 'YES') continue;
    const hiddenUntil = Math.max(Number.NEGATIVE_INFINITY, ...own.flatMap((a) => (a.answer === 'NOT_NOW' ? [a.untilMillis ?? Number.POSITIVE_INFINITY] : [])));
    result.push({
      id,
      landmark,
      places: places.map((p) => ({ merchantId: p.summary.merchantId, name: p.summary.name })),
      purchases,
      lastPurchaseMillis,
      answer,
      ask: answer === null && lastPurchaseMillis > hiddenUntil,
      observationIds: [...new Set([...places.flatMap((p) => [...p.observationIds, ...p.summary.observationIds]), ...own.map((a) => a.observationId)])].sort(),
    });
  }
  // A confirmed key place whose places are gone: the confirmation stays, with no places (section 6.2).
  const orphans = new Map<string, StoredKeyPlaceAnswer[]>();
  for (const a of answers) if (!groups.has(a.keyPlaceId)) orphans.set(a.keyPlaceId, [...(orphans.get(a.keyPlaceId) ?? []), a]);
  for (const [id, own] of orphans) {
    const decided = latest(own.filter((a) => a.answer !== 'NOT_NOW'));
    if (decided?.answer !== 'YES') continue;
    result.push({
      id,
      landmark: decided.landmark,
      places: [],
      purchases: 0,
      lastPurchaseMillis: 0,
      answer: 'YES',
      ask: false,
      observationIds: own.map((a) => a.observationId).sort(),
    });
  }
  result.sort((a, b) => b.purchases - a.purchases || compare(a.landmark.name, b.landmark.name) || compare(a.id, b.id));
  return { keyPlaces: result, landmarkOf };
}

const SOURCE: Record<KeyPlaceAnswer, 'KEY_PLACE_CONFIRMED' | 'KEY_PLACE_DECLINED' | 'KEY_PLACE_HIDDEN'> = {
  YES: 'KEY_PLACE_CONFIRMED',
  NO: 'KEY_PLACE_DECLINED',
  NOT_NOW: 'KEY_PLACE_HIDDEN',
};
const ANSWER_OF: Readonly<Record<string, KeyPlaceAnswer>> = { KEY_PLACE_CONFIRMED: 'YES', KEY_PLACE_DECLINED: 'NO', KEY_PLACE_HIDDEN: 'NOT_NOW' };
export const KEY_PLACE_SOURCES = Object.values(SOURCE);

/**
 * The observation for the person's answer about a key place at `now`. It carries the landmark, so
 * a confirmation outlives the places that made the key place; Not now also carries the newest
 * purchase at a linked place, after which OX may ask again. `sequence` (how many answers the store
 * ever held) keeps IDs unique when the clock is fixed, as in the fictional example.
 */
export function answerObservation(
  place: KeyPlace,
  answer: KeyPlaceAnswer,
  now: number,
  sequence = 0,
  /** For Not now: ask again only after a purchase newer than this; the newest linked purchase by default. */
  untilMillis: number = place.lastPurchaseMillis,
): ObservationCandidate {
  const { landmark } = place;
  const until: Record<string, string> = answer === 'NOT_NOW' ? { until: String(untilMillis) } : {};
  return {
    id: nameUuid(`key-place-answer:${place.id}:${answer}:${now}:${sequence}`),
    source: SOURCE[answer],
    occurredAtMillis: now,
    sourcePackage: null,
    normalized: {
      type: SOURCE[answer],
      key_place_id: place.id,
      name: landmark.name,
      category: landmark.category,
      lat_e4: String(landmark.latE4),
      lon_e4: String(landmark.lonE4),
      ...until,
    },
    confidence: 1,
    sensitivity: 'SENSITIVE',
  };
}

/** Reads an answer back; null when malformed, so it counts as no answer. */
export function parseAnswer(observationId: string, sourceType: string, answeredAtMillis: number, p: Readonly<Record<string, string>>): StoredKeyPlaceAnswer | null {
  const answer = ANSWER_OF[sourceType];
  const latE4 = Number(p.lat_e4);
  const lonE4 = Number(p.lon_e4);
  const name = p.name ?? '';
  if (answer === undefined || name.length === 0 || !isCategory(p.category) || !isE4(latE4, 900_000) || !isE4(lonE4, 1_800_000)) return null;
  const landmark: Landmark = { name, category: p.category, latE4, lonE4 };
  // The ID is recomputed, so an answer always belongs to the landmark it names.
  if (p.key_place_id !== keyPlaceId(landmark)) return null;
  const until = p.until === undefined ? null : Number(p.until);
  return {
    observationId,
    keyPlaceId: p.key_place_id,
    landmark,
    answer,
    answeredAtMillis,
    untilMillis: until !== null && Number.isFinite(until) ? until : null,
  };
}
