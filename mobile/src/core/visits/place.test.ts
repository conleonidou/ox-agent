import type { PlacedVisit, PlacePurchase } from './anchor';
import { placeAnchors, placePins, unmatchedVisits, visitsByPlace } from './place';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-02T12:00:00Z');
const LAT = 351_702;
const LON = 333_581;

const visit = (id: string, arrival: number, dLat = 0): PlacedVisit => ({ id, arrival, departure: arrival + 20 * MIN, latE4: LAT + dLat, lonE4: LON });
const buy = (id: string, at: number, merchantId = 'coffee'): PlacePurchase => ({ id, merchantId, occurredAtMillis: at });

/** Coffee Lab: purchases during the first two of three visits at one spot. */
const visits = [visit('v1', NOW - 40 * DAY), visit('v2', NOW - 10 * DAY, 2), visit('v3', NOW - 2 * DAY, 1)];
const purchases = [buy('p1', NOW - 40 * DAY + 5 * MIN), buy('p2', NOW - 10 * DAY + 5 * MIN)];

describe('visitsByPlace', () => {
  it('lists the visits at an anchored place, newest first, with what was paid', () => {
    const coffee = visitsByPlace(visits, purchases, NOW).get('coffee');
    expect(coffee).toEqual({
      merchantId: 'coffee',
      visits: [
        { id: 'v3', arrival: NOW - 2 * DAY, departure: NOW - 2 * DAY + 20 * MIN, paid: false },
        { id: 'v2', arrival: NOW - 10 * DAY, departure: NOW - 10 * DAY + 20 * MIN, paid: true },
        { id: 'v1', arrival: NOW - 40 * DAY, departure: NOW - 40 * DAY + 20 * MIN, paid: true },
      ],
      seen30d: 2,
      paid30d: 1,
      lastVisitMillis: NOW - 2 * DAY,
      observationIds: ['p1', 'p2', 'v1', 'v2', 'v3'],
    });
  });

  it('has nothing for a place without an anchor', () => {
    expect(visitsByPlace(visits, purchases.slice(0, 1), NOW).size).toBe(0);
  });

  it('removes the anchor when one of two matched purchases is deleted', () => {
    expect(visitsByPlace(visits, purchases, NOW).has('coffee')).toBe(true);
    expect(visitsByPlace(visits, [purchases[0]!], NOW).has('coffee')).toBe(false);
  });

  it('updates the counts when a visit is removed', () => {
    const coffee = visitsByPlace(visits.filter((v) => v.id !== 'v3'), purchases, NOW).get('coffee');
    expect(coffee).toMatchObject({ seen30d: 1, paid30d: 1, lastVisitMillis: NOW - 10 * DAY });
  });

  it('counts a visit within 100 m of two anchors for neither', () => {
    // A bakery anchored 67 m north; v3 sits between the two places, the bakery visits beyond.
    const bakery = [visit('b1', NOW - 20 * DAY, 60), visit('b2', NOW - 5 * DAY, 60), visit('mid', NOW - DAY, 30)];
    const all = [...visits, ...bakery];
    const bought = [...purchases, buy('q1', NOW - 20 * DAY + MIN, 'bakery'), buy('q2', NOW - 5 * DAY + MIN, 'bakery')];
    const places = visitsByPlace(all, bought, NOW);
    expect(places.get('coffee')!.visits.map((v) => v.id)).not.toContain('mid');
    expect(places.get('bakery')!.visits.map((v) => v.id)).not.toContain('mid');
    expect(places.get('bakery')!.visits.map((v) => v.id)).toEqual(['b2', 'b1']);
  });
});

describe('unmatchedVisits', () => {
  it('finds visits older than 30 days that are near no place and made during no purchase', () => {
    const elsewhere = [visit('far-old', NOW - 31 * DAY, 5000), visit('far-new', NOW - 29 * DAY, 5000), visit('far-paid', NOW - 50 * DAY, 5000)];
    const all = [...visits, ...elsewhere];
    const anchors = placeAnchors(all, purchases);
    const times = [...purchases.map((p) => p.occurredAtMillis), NOW - 50 * DAY + MIN];
    expect(unmatchedVisits(all, anchors, times, NOW)).toEqual(['far-old']);
  });

  it('keeps an old visit near an anchor even without a purchase', () => {
    const old = visit('old', NOW - 90 * DAY, 3);
    expect(unmatchedVisits([...visits, old], placeAnchors([...visits, old], purchases), [], NOW)).toEqual([]);
  });
});

describe('placePins', () => {
  it('pins an anchored place exactly at its anchor', () => {
    expect(placePins(visits, purchases).get('coffee')).toEqual({
      merchantId: 'coffee',
      latE4: LAT + 1,
      lonE4: LON,
      source: 'ox',
      approximate: false,
      visitArrival: null,
      setAtMillis: null,
      observationIds: ['p1', 'p2', 'v1', 'v2'],
    });
  });

  it('pins a place with one paid visit approximately, at that visit', () => {
    expect(placePins(visits, purchases.slice(1)).get('coffee')).toEqual({
      merchantId: 'coffee',
      latE4: LAT + 2,
      lonE4: LON,
      source: 'ox',
      approximate: true,
      visitArrival: NOW - 10 * DAY,
      setAtMillis: null,
      observationIds: ['p2', 'v2'],
    });
  });

  it('counts two purchases in one visit as one approximate pin', () => {
    const pin = placePins(visits, [buy('p1', NOW - 10 * DAY + MIN), buy('p2', NOW - 10 * DAY + 5 * MIN)]).get('coffee');
    expect(pin).toMatchObject({ approximate: true, latE4: LAT + 2, observationIds: ['p1', 'p2', 'v2'] });
  });

  it('does not pin a place without a paid visit', () => {
    expect(placePins(visits, [buy('p9', NOW - 5 * DAY)]).has('coffee')).toBe(false);
  });

  it('does not pin a place whose paid visits disagree', () => {
    // Two paid visits 3 km apart: scattered, so neither an anchor nor an approximate pin.
    const far = [visit('v1', NOW - 40 * DAY), visit('v2', NOW - 10 * DAY, 300)];
    expect(placePins(far, purchases).has('coffee')).toBe(false);
  });

  it('removes the pin when its purchase is deleted', () => {
    expect(placePins(visits, []).size).toBe(0);
  });
});
