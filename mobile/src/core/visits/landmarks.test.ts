import { distanceM } from './anchor';
import {
  answerObservation,
  KEY_PLACE_POLICY,
  keyPlaceId,
  keyPlaces,
  landmarksObservation,
  linkPlace,
  parseAnswer,
  parseLandmarks,
  validateLandmarks,
  type AnchoredPlace,
  type KeyPlace,
  type Landmark,
  type PlaceSummary,
  type StoredKeyPlaceAnswer,
} from './landmarks';

// One E4 step of latitude is about 11.1 m.
const UNI: Landmark = { name: 'Ledra Hill University', category: 'university', latE4: 351_450, lonE4: 333_800 };
const STADIUM: Landmark = { name: 'Riverside Stadium', category: 'stadium', latE4: 351_450, lonE4: 333_850 };
const AIRPORT: Landmark = { name: 'Harbour Airport', category: 'airport', latE4: 351_000, lonE4: 333_800 };
const at = (dLatE4: number, from: Landmark = UNI) => ({ latE4: from.latE4 + dLatE4, lonE4: from.lonE4 });

describe('validating landmarks', () => {
  const cell = at(100);
  it('keeps the four categories, trims names, drops duplicates and far results, nearest first, at most 5', () => {
    const raw = [
      { name: '  Riverside\n Stadium ', category: 'stadium', latE4: STADIUM.latE4, lonE4: STADIUM.lonE4 },
      { ...UNI },
      { ...UNI },
      { name: 'City Hospital', category: 'hospital', latE4: UNI.latE4, lonE4: UNI.lonE4 },
      { name: 'Far Airport', category: 'airport', latE4: UNI.latE4 + 5_000, lonE4: UNI.lonE4 },
      { name: '   ', category: 'airport', latE4: UNI.latE4, lonE4: UNI.lonE4 },
      { name: 'x'.repeat(200), category: 'conventionCenter', latE4: UNI.latE4 + 1, lonE4: UNI.lonE4 },
      { name: 'Rounded?', category: 'airport', latE4: 35.145, lonE4: 33.38 },
    ];
    const out = validateLandmarks(raw, cell)!;
    expect(out.map((l) => l.name)).toEqual(['x'.repeat(120), 'Ledra Hill University', 'Riverside Stadium']);
    expect(validateLandmarks([...Array(8)].map((_, i) => ({ ...UNI, name: `U${i}` })), cell)).toHaveLength(5);
  });

  it('rejects a wrong shape outright', () => {
    expect(validateLandmarks({}, cell)).toBeNull();
    expect(validateLandmarks([null], cell)).toBeNull();
    expect(validateLandmarks([{ name: 'U', category: 'university', latE4: '1', lonE4: 1 }], cell)).toBeNull();
    expect(parseLandmarks('not json', cell)).toEqual([]);
    expect(parseLandmarks(undefined, cell)).toEqual([]);
  });

  it('stores one sensitive observation per cell and lookup, naming its cell', () => {
    const found = landmarksObservation(cell, { kind: 'found', landmarks: [UNI] }, 1_000);
    expect(found.source).toBe('PLACE_LANDMARKS');
    expect(found.sensitivity).toBe('SENSITIVE');
    expect(found.normalized).toMatchObject({ type: 'PLACE_LANDMARKS', cell: '351550:333800', status: 'FOUND' });
    expect(parseLandmarks(found.normalized.landmarks, cell)).toEqual([UNI]);
    expect(landmarksObservation(cell, { kind: 'found', landmarks: [UNI] }, 2_000).id).not.toBe(found.id);
    expect(landmarksObservation(cell, { kind: 'failed', attempt: 1 }, 1_000).normalized).not.toHaveProperty('landmarks');
  });
});

describe('linking a place (section 5.2)', () => {
  it('links within the category radius, never beyond', () => {
    const near = at(70); // about 780 m
    expect(distanceM(near, UNI)).toBeLessThan(KEY_PLACE_POLICY.linkRadiusM.university);
    expect(linkPlace(near, [UNI])).toMatchObject({ kind: 'linked', landmark: UNI });
    expect(linkPlace(at(75), [UNI])).toEqual({ kind: 'unknown', reason: 'NONE_NEAR' });
    expect(linkPlace(at(30, STADIUM), [STADIUM])).toEqual({ kind: 'unknown', reason: 'NONE_NEAR' });
    expect(linkPlace(at(120, AIRPORT), [AIRPORT])).toMatchObject({ kind: 'linked', landmark: AIRPORT });
    expect(linkPlace(near, [])).toEqual({ kind: 'unknown', reason: 'NONE_NEAR' });
  });

  it('leaves a place between two landmarks unlinked', () => {
    // Between the campus point and the stadium, about 23 m and 23 m away.
    const between = { latE4: UNI.latE4, lonE4: 333_825 };
    expect(linkPlace(between, [UNI, STADIUM])).toEqual({ kind: 'unknown', reason: 'AMBIGUOUS' });
    // Right by the stadium; the campus is far enough beyond to not count.
    expect(linkPlace({ latE4: UNI.latE4, lonE4: 333_845 }, [UNI, STADIUM])).toMatchObject({ kind: 'linked', landmark: STADIUM });
    // The same landmark twice is one landmark, not an ambiguity.
    expect(linkPlace(at(10), [UNI, { ...UNI }])).toMatchObject({ kind: 'linked', landmark: UNI });
  });
});

describe('key places (sections 5.3 and 6.2)', () => {
  const place = (merchantId: string, dLatE4: number, landmarks: readonly Landmark[] = [UNI]): AnchoredPlace => ({
    merchantId,
    ...at(dLatE4),
    landmarks,
    observationIds: [`visit-${merchantId}`, `landmarks-${merchantId}`],
  });
  const summary = (merchantId: string, purchases: number, last = 1_000): PlaceSummary => ({
    merchantId,
    name: merchantId.toUpperCase(),
    purchases,
    lastPurchaseMillis: last,
    observationIds: [`purchase-${merchantId}`],
  });
  const answer = (a: StoredKeyPlaceAnswer['answer'], answeredAtMillis: number, untilMillis: number | null = null): StoredKeyPlaceAnswer => ({
    observationId: `answer-${a}-${answeredAtMillis}`,
    keyPlaceId: keyPlaceId(UNI),
    landmark: UNI,
    answer: a,
    answeredAtMillis,
    untilMillis,
  });

  it('groups linked places by landmark; two places or six purchases make a key place', () => {
    const two = keyPlaces([place('zorbas', 10), place('lab', 20)], [summary('zorbas', 2, 500), summary('lab', 1, 900)], []);
    expect(two.keyPlaces).toEqual([
      {
        id: keyPlaceId(UNI),
        landmark: UNI,
        places: [
          { merchantId: 'lab', name: 'LAB' },
          { merchantId: 'zorbas', name: 'ZORBAS' },
        ],
        purchases: 3,
        lastPurchaseMillis: 900,
        answer: null,
        ask: true,
        observationIds: ['landmarks-lab', 'landmarks-zorbas', 'purchase-lab', 'purchase-zorbas', 'visit-lab', 'visit-zorbas'],
      },
    ]);
    expect(two.landmarkOf).toEqual({ zorbas: UNI, lab: UNI });
    expect(keyPlaces([place('zorbas', 10)], [summary('zorbas', 5)], []).keyPlaces).toEqual([]);
    expect(keyPlaces([place('zorbas', 10)], [summary('zorbas', 5)], []).landmarkOf).toEqual({ zorbas: UNI });
    expect(keyPlaces([place('zorbas', 10)], [summary('zorbas', 6)], []).keyPlaces).toHaveLength(1);
  });

  it('ignores places without a summary, without a link, or ambiguous', () => {
    const r = keyPlaces([place('a', 10), place('b', 200), { ...place('c', 0), lonE4: 333_825, landmarks: [UNI, STADIUM] }], [summary('b', 9), summary('c', 9)], []);
    expect(r).toEqual({ keyPlaces: [], landmarkOf: {} });
  });

  const two = [place('zorbas', 10), place('lab', 20)];
  const summaries = (last = 1_000) => [summary('zorbas', 2, last), summary('lab', 1, last)];
  const only = (answers: StoredKeyPlaceAnswer[], last = 1_000): KeyPlace => keyPlaces(two, summaries(last), answers).keyPlaces[0]!;

  it('takes the latest Yes or No as the answer and never asks after it', () => {
    expect(only([answer('YES', 2_000)])).toMatchObject({ answer: 'YES', ask: false });
    expect(only([answer('YES', 2_000), answer('NO', 3_000)])).toMatchObject({ answer: 'NO', ask: false });
    expect(only([answer('NO', 2_000)], 9_000)).toMatchObject({ answer: 'NO', ask: false });
    expect(only([answer('YES', 2_000)]).observationIds).toContain('answer-YES-2000');
  });

  it('asks again after Not now only once a linked place has a newer purchase', () => {
    expect(only([answer('NOT_NOW', 2_000, 1_000)], 1_000)).toMatchObject({ answer: null, ask: false });
    expect(only([answer('NOT_NOW', 2_000, 1_000)], 1_001)).toMatchObject({ answer: null, ask: true });
    expect(only([answer('NOT_NOW', 2_000, null)], 9_000)).toMatchObject({ answer: null, ask: false });
  });

  it('keeps a confirmation, with no places, when its places lose their links; a No or Not now alone is not shown', () => {
    expect(keyPlaces([], [], [answer('YES', 2_000)]).keyPlaces).toEqual([
      { id: keyPlaceId(UNI), landmark: UNI, places: [], purchases: 0, lastPurchaseMillis: 0, answer: 'YES', ask: false, observationIds: ['answer-YES-2000'] },
    ]);
    expect(keyPlaces([], [], [answer('NO', 2_000)]).keyPlaces).toEqual([]);
    expect(keyPlaces([], [], [answer('NOT_NOW', 2_000, 0)]).keyPlaces).toEqual([]);
    // A confirmed group that no longer qualifies still lists its linked place.
    expect(keyPlaces([place('zorbas', 10)], [summary('zorbas', 1)], [answer('YES', 2_000)]).keyPlaces[0]!.places).toEqual([{ merchantId: 'zorbas', name: 'ZORBAS' }]);
  });

  it('writes answers as observations that read back to the same key place', () => {
    const kp = only([]);
    for (const a of ['YES', 'NO', 'NOT_NOW'] as const) {
      const o = answerObservation(kp, a, 5_000);
      expect(o.source).toBe({ YES: 'KEY_PLACE_CONFIRMED', NO: 'KEY_PLACE_DECLINED', NOT_NOW: 'KEY_PLACE_HIDDEN' }[a]);
      expect(o.sensitivity).toBe('SENSITIVE');
      expect(parseAnswer(o.id, o.source, o.occurredAtMillis, o.normalized)).toEqual({
        observationId: o.id,
        keyPlaceId: kp.id,
        landmark: UNI,
        answer: a,
        answeredAtMillis: 5_000,
        untilMillis: a === 'NOT_NOW' ? 1_000 : null,
      });
    }
    const o = answerObservation(kp, 'YES', 5_000);
    expect(parseAnswer(o.id, 'VISIT', 5_000, o.normalized)).toBeNull();
    expect(parseAnswer(o.id, o.source, 5_000, { ...o.normalized, name: 'Another University' })).toBeNull();
    expect(parseAnswer(o.id, o.source, 5_000, { ...o.normalized, category: 'hospital' })).toBeNull();
  });
});
