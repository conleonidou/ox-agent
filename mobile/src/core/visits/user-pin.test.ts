import type { PlacedVisit, PlacePurchase } from './anchor';
import { MAP_GAP_LINES, mapGap, mapGaps, type RecordingHistory } from './map-gap';
import { PIN_PICKER_SPAN_M, pinPickerStart, placeAnchors, placePins, unmatchedVisits, visitsByPlace, type PlacePin } from './place';
import { mergedPins, parseUserPin, pinPosition, stalePins, userPinObservation, userPinsInForce, type UserPin } from './user-pin';
import { DEFAULT_VISIT_POLICY } from './visit';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-10T12:00:00Z');
const LAT = 351_702;
const LON = 333_581;

const visit = (id: string, arrival: number, dLat = 0): PlacedVisit => ({ id, arrival, departure: arrival + 20 * MIN, latE4: LAT + dLat, lonE4: LON });
const buy = (id: string, at: number, merchantId = 'coffee'): PlacePurchase => ({ id, merchantId, occurredAtMillis: at });
const pin = (merchantId: string, dLat: number, setAtMillis = NOW - DAY, observationId = `pin-${merchantId}`): UserPin => ({
  observationId,
  merchantId,
  latE4: LAT + dLat,
  lonE4: LON,
  setAtMillis,
});
const pinned = (...pins: UserPin[]) => new Map(pins.map((p) => [p.merchantId, p]));

/** Coffee Lab: Apple Pay purchases during two visits at one spot, and a third visit without one. */
const visits = [visit('v1', NOW - 40 * DAY), visit('v2', NOW - 10 * DAY, 2), visit('v3', NOW - 2 * DAY, 1)];
const purchases = [buy('p1', NOW - 40 * DAY + 5 * MIN), buy('p2', NOW - 10 * DAY + 5 * MIN)];

describe('the position stored for a pin', () => {
  it('is the chosen point in whole E4 units, nothing finer', () => {
    expect(pinPosition({ latE4: 351_702, lonE4: 333_581 })).toEqual({ latE4: 351_702, lonE4: 333_581 });
    expect(pinPosition({ latE4: 351_702.4, lonE4: 333_580.6 })).toEqual({ latE4: 351_702, lonE4: 333_581 });
    expect(Object.is(pinPosition({ latE4: -0.2, lonE4: 10 })!.latE4, 0)).toBe(true);
  });

  it('is refused for a point that is not on Earth, or missing', () => {
    expect(pinPosition({ latE4: 900_001, lonE4: 0 })).toBeNull();
    expect(pinPosition({ latE4: 0, lonE4: -1_800_001 })).toBeNull();
    expect(pinPosition({ latE4: Number.NaN, lonE4: 1 })).toBeNull();
    expect(pinPosition({ latE4: Number.POSITIVE_INFINITY, lonE4: 1 })).toBeNull();
    expect(pinPosition({ latE4: 0, lonE4: 0 })).toBeNull();
    expect(pinPosition({ latE4: '351702', lonE4: 1 } as never)).toBeNull();
  });
});

describe('a pin record', () => {
  it('keeps the place, the rounded position and when it was set, and nothing else', () => {
    const observation = userPinObservation('coffee', { latE4: LAT, lonE4: LON }, NOW);
    expect(observation).toMatchObject({
      source: 'PLACE_PIN',
      occurredAtMillis: NOW,
      sourcePackage: null,
      normalized: { type: 'PLACE_PIN', merchant_id: 'coffee', lat_e4: '351702', lon_e4: '333581' },
      confidence: 1,
      sensitivity: 'SENSITIVE',
    });
    expect(parseUserPin(observation.id, NOW, observation.normalized)).toEqual({ observationId: observation.id, merchantId: 'coffee', latE4: LAT, lonE4: LON, setAtMillis: NOW });
  });

  it('gets a new ID for the same place and moment with the next sequence number', () => {
    const at = { latE4: LAT, lonE4: LON };
    expect(userPinObservation('coffee', at, NOW, 1).id).not.toBe(userPinObservation('coffee', at, NOW).id);
    expect(userPinObservation('coffee', at, NOW).id).toBe(userPinObservation('coffee', at, NOW).id);
  });

  it('is not read back when it is malformed', () => {
    const ok = { type: 'PLACE_PIN', merchant_id: 'coffee', lat_e4: '351702', lon_e4: '333581' };
    expect(parseUserPin('o', NOW, { ...ok, type: 'VISIT' })).toBeNull();
    expect(parseUserPin('o', NOW, { ...ok, merchant_id: '' })).toBeNull();
    expect(parseUserPin('o', NOW, { ...ok, lat_e4: '35.1702' })).toBeNull();
    expect(parseUserPin('o', NOW, { ...ok, lon_e4: '9999999' })).toBeNull();
    expect(parseUserPin('o', NOW, { type: 'PLACE_PIN', merchant_id: 'coffee' })).toBeNull();
  });
});

describe('the pin in force', () => {
  const older = pin('coffee', 0, NOW - 3 * DAY, 'a');
  const newer = pin('coffee', 5, NOW - DAY, 'b');
  const bakery = pin('bakery', 9, NOW - 2 * DAY, 'c');

  it('is the newest for each place that still has purchases', () => {
    const inForce = userPinsInForce([older, newer, bakery], new Set(['coffee', 'bakery']));
    expect([...inForce]).toEqual([
      ['coffee', newer],
      ['bakery', bakery],
    ]);
  });

  it('is none for a place whose purchases are all gone', () => {
    expect(userPinsInForce([older, newer, bakery], new Set(['bakery'])).has('coffee')).toBe(false);
  });

  it('leaves superseded pins and pins of places without purchases to be deleted', () => {
    expect(stalePins([older, newer, bakery], new Set(['coffee']))).toEqual(['a', 'c']);
    expect(stalePins([newer, bakery], new Set(['coffee', 'bakery']))).toEqual([]);
  });
});

describe('merging two places', () => {
  const source = pin('from', 0, NOW - 3 * DAY, 'a');
  const target = pin('into', 5, NOW - DAY, 'b');

  it('keeps the target’s own pin and drops the source’s', () => {
    expect(mergedPins([source, target], 'from', 'into')).toEqual({ move: null, remove: ['a'] });
  });

  it('moves the source’s pin over when the target has none', () => {
    expect(mergedPins([source], 'from', 'into')).toEqual({ move: source, remove: ['a'] });
  });

  it('does nothing when neither has a pin', () => {
    expect(mergedPins([pin('other', 0)], 'from', 'into')).toEqual({ move: null, remove: [] });
  });
});

describe('a pin the person placed is the place’s anchor', () => {
  it('replaces OX’s anchor, resting on its own record', () => {
    const own = pin('coffee', 40);
    expect(placeAnchors(visits, purchases, DEFAULT_VISIT_POLICY, pinned(own))).toEqual([
      { kind: 'anchor', merchantId: 'coffee', latE4: LAT + 40, lonE4: LON, observationIds: ['pin-coffee'] },
    ]);
    expect(placePins(visits, purchases, DEFAULT_VISIT_POLICY, pinned(own)).get('coffee')).toEqual({
      merchantId: 'coffee',
      latE4: LAT + 40,
      lonE4: LON,
      source: 'person',
      approximate: false,
      visitArrival: null,
      setAtMillis: NOW - DAY,
      observationIds: ['pin-coffee'],
    });
  });

  it('replaces OX’s approximate pin', () => {
    const one = placePins(visits, purchases.slice(1), DEFAULT_VISIT_POLICY, pinned(pin('coffee', 40))).get('coffee');
    expect(one).toMatchObject({ source: 'person', approximate: false, latE4: LAT + 40, visitArrival: null });
  });

  it('pins a place OX could not: no paid visit, or paid visits that disagree', () => {
    const far = [visit('v1', NOW - 40 * DAY), visit('v2', NOW - 10 * DAY, 300)];
    expect(placePins(far, purchases).has('coffee')).toBe(false);
    expect(placePins(far, purchases, DEFAULT_VISIT_POLICY, pinned(pin('coffee', 0))).get('coffee')).toMatchObject({ source: 'person', latE4: LAT });
    // A place known only from bank messages has no Apple Pay purchase here at all.
    expect(placePins([], [], DEFAULT_VISIT_POLICY, pinned(pin('bank-only', 7))).get('bank-only')).toMatchObject({ source: 'person', latE4: LAT + 7 });
  });

  it('leaves OX’s pins as they were, marked as OX’s', () => {
    const pins = placePins(visits, [...purchases, buy('b1', NOW - 2 * DAY + 5 * MIN, 'bakery')], DEFAULT_VISIT_POLICY, pinned(pin('other', 500)));
    expect(pins.get('coffee')).toMatchObject({ source: 'ox', approximate: false, setAtMillis: null, latE4: LAT + 1 });
    expect(pins.get('bakery')).toMatchObject({ source: 'ox', approximate: true, setAtMillis: null });
  });

  it('counts the visits within 100 m of it as visits there, paid or not', () => {
    // The pin is about 440 m north of where OX had put the place: only the visits near the pin count.
    const moved = [...visits, visit('v4', NOW - DAY, 40), visit('v5', NOW - 3 * DAY, 41)];
    const here = visitsByPlace(moved, [...purchases, buy('p3', NOW - DAY + 5 * MIN)], NOW, DEFAULT_VISIT_POLICY, pinned(pin('coffee', 40))).get('coffee')!;
    expect(here.visits).toEqual([
      { id: 'v4', arrival: NOW - DAY, departure: NOW - DAY + 20 * MIN, paid: true },
      { id: 'v5', arrival: NOW - 3 * DAY, departure: NOW - 3 * DAY + 20 * MIN, paid: false },
    ]);
    expect(here).toMatchObject({ seen30d: 2, paid30d: 1, lastVisitMillis: NOW - DAY });
    expect(here.observationIds).toEqual(['p1', 'p2', 'p3', 'pin-coffee', 'v4', 'v5']);
  });

  it('shares a visit near another place’s anchor with neither, as OX’s anchors do', () => {
    // Bakery pinned 30 m from Coffee Lab's anchor: every visit is within 100 m of both.
    const both = visitsByPlace(visits, [...purchases, buy('b1', NOW - 5 * DAY, 'bakery')], NOW, DEFAULT_VISIT_POLICY, pinned(pin('bakery', 3)));
    expect(both.get('coffee')!.visits).toEqual([]);
    expect(both.get('bakery')!.visits).toEqual([]);
  });

  it('keeps an old visit near it from the 30-day rule', () => {
    const old = visit('old', NOW - 90 * DAY, 40);
    const anchors = (pins: ReadonlyMap<string, UserPin>) => placeAnchors([old], [], DEFAULT_VISIT_POLICY, pins);
    expect(unmatchedVisits([old], anchors(new Map()), [], NOW)).toEqual(['old']);
    expect(unmatchedVisits([old], anchors(pinned(pin('coffee', 40))), [], NOW)).toEqual([]);
  });

  it('returns to OX’s pin, or to none, once cleared', () => {
    expect(placePins(visits, purchases, DEFAULT_VISIT_POLICY, new Map()).get('coffee')).toMatchObject({ source: 'ox', latE4: LAT + 1 });
    expect(placePins(visits, [buy('p9', NOW - 5 * DAY)], DEFAULT_VISIT_POLICY, new Map()).has('coffee')).toBe(false);
  });
});

describe('the map’s gap line', () => {
  const ON: RecordingHistory = { knownSince: NOW - 60 * DAY, periods: [{ from: NOW - 60 * DAY, to: null }] };
  const far = [visit('v1', NOW - 40 * DAY), visit('v2', NOW - 10 * DAY, 300)];

  it('does not apply to a place the person pinned', () => {
    expect(mapGap('coffee', far, purchases, [], ON)).toEqual({ merchantId: 'coffee', reason: 'SCATTERED', line: MAP_GAP_LINES.SCATTERED });
    expect(mapGap('coffee', far, purchases, [], ON, DEFAULT_VISIT_POLICY, new Set(['coffee']))).toBeNull();
    expect(mapGaps(far, purchases, [], ON, DEFAULT_VISIT_POLICY, new Set(['coffee'])).size).toBe(0);
    expect(mapGaps(far, purchases, [], ON, DEFAULT_VISIT_POLICY, new Set(['bakery'])).has('coffee')).toBe(true);
  });
});

describe('where the pin picker opens', () => {
  const at = (merchantId: string, dLat: number, dLon = 0): PlacePin => ({
    merchantId,
    latE4: LAT + dLat,
    lonE4: LON + dLon,
    source: 'ox',
    approximate: false,
    visitArrival: null,
    setAtMillis: null,
    observationIds: [],
  });
  const pins = (...list: PlacePin[]) => new Map(list.map((p) => [p.merchantId, p]));

  it('is on the place’s own pin, closely', () => {
    expect(pinPickerStart('coffee', pins(at('coffee', 4), at('bakery', 900)))).toEqual({ latE4: LAT + 4, lonE4: LON, spanM: PIN_PICKER_SPAN_M.pin, from: 'pin' });
  });

  it('is on the place’s one paid visit when that is all OX has', () => {
    const one = placePins(visits, purchases.slice(1));
    expect(pinPickerStart('coffee', one)).toMatchObject({ latE4: LAT + 2, lonE4: LON, from: 'pin' });
  });

  it('is the middle of the other places’ pins when the place has none, wide enough to show them', () => {
    // 900 E4 of latitude is about 10 km; the area shown is a fifth wider.
    const start = pinPickerStart('coffee', pins(at('bakery', 0, 0), at('fuel', 900, 100), at('gym', 301, -50)))!;
    expect(start).toMatchObject({ latE4: LAT + 450, lonE4: LON + 25, from: 'places' });
    expect(start.spanM).toBeGreaterThan(10_000 * 1.19);
    expect(start.spanM).toBeLessThan(10_100 * 1.2);
    expect(Number.isInteger(start.spanM)).toBe(true);
  });

  it('shows at least a kilometre around a single other pin, and at most a hundred', () => {
    expect(pinPickerStart('coffee', pins(at('bakery', 12)))).toEqual({ latE4: LAT + 12, lonE4: LON, spanM: PIN_PICKER_SPAN_M.min, from: 'places' });
    expect(pinPickerStart('coffee', pins(at('bakery', 0), at('abroad', 200_000)))!.spanM).toBe(PIN_PICKER_SPAN_M.max);
  });

  it('is nowhere when no place is pinned: OX never opens on the iPhone’s own position', () => {
    expect(pinPickerStart('coffee', new Map())).toBeNull();
  });
});
