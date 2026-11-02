import { distanceM, matchVisit, placeAnchor, matchPurchases, type PlacedVisit, type PlacePurchase } from './anchor';

const MIN = 60_000;
const T = Date.parse('2026-11-02T08:00:00Z');
const LAT = 351_702;
const LON = 333_581;

const visit = (id: string, arrival: number, dLat = 0, dLon = 0, minutes = 20): PlacedVisit => ({
  id,
  arrival,
  departure: arrival + minutes * MIN,
  latE4: LAT + dLat,
  lonE4: LON + dLon,
});
const buy = (id: string, at: number, merchantId = 'coffee'): PlacePurchase => ({ id, merchantId, occurredAtMillis: at });
const anchorOf = (visits: PlacedVisit[], purchases: PlacePurchase[], merchantId = 'coffee') =>
  placeAnchor(merchantId, purchases, matchPurchases(visits, purchases));

describe('distanceM', () => {
  it('measures about 11 m per 0.0001° of latitude', () => {
    expect(distanceM({ latE4: LAT, lonE4: LON }, { latE4: LAT + 1, lonE4: LON })).toBeCloseTo(11.12, 1);
    expect(distanceM({ latE4: LAT, lonE4: LON }, { latE4: LAT, lonE4: LON })).toBe(0);
  });
});

describe('matchVisit', () => {
  const v = visit('v1', T);
  it('counts a purchase from 2 minutes before arrival to 10 minutes after departure', () => {
    expect(matchVisit(buy('p', T - 2 * MIN), [v])).toBe(v);
    expect(matchVisit(buy('p', T - 2 * MIN - 1), [v])).toBeNull();
    expect(matchVisit(buy('p', T + 30 * MIN), [v])).toBe(v);
    expect(matchVisit(buy('p', T + 30 * MIN + 1), [v])).toBeNull();
  });

  it('takes the latest visit begun by the purchase, else the earliest', () => {
    const earlier = visit('a', T);
    const later = visit('b', T + 15 * MIN);
    expect(matchVisit(buy('p', T + 16 * MIN), [earlier, later])).toBe(later);
    const first = visit('c', T + MIN);
    const second = visit('d', T + 2 * MIN);
    expect(matchVisit(buy('p', T), [second, first])).toBe(first);
  });

  it('breaks ties by the lower ID', () => {
    expect(matchVisit(buy('p', T + MIN), [visit('z', T), visit('a', T)])?.id).toBe('a');
  });
});

describe('placeAnchor', () => {
  it('anchors a place at the median of two purchases made during visits about 40 m apart', () => {
    const visits = [visit('v1', T), visit('v2', T + 1440 * MIN, 4)];
    const anchor = anchorOf(visits, [buy('p1', T + 5 * MIN), buy('p2', T + 1445 * MIN)]);
    expect(anchor).toEqual({ kind: 'anchor', merchantId: 'coffee', latE4: LAT + 2, lonE4: LON, observationIds: ['p1', 'p2', 'v1', 'v2'] });
  });

  it('needs two visits with a purchase; two purchases in one visit count once', () => {
    const visits = [visit('v1', T)];
    expect(anchorOf(visits, [buy('p1', T + 5 * MIN)])).toMatchObject({ kind: 'unknown', reason: 'NOT_ENOUGH_PURCHASES' });
    expect(anchorOf(visits, [buy('p1', T + 5 * MIN), buy('p2', T + 6 * MIN)])).toMatchObject({ reason: 'NOT_ENOUGH_PURCHASES' });
    expect(anchorOf([visit('v1', T)], [buy('p1', T - 3 * MIN), buy('p2', T + 40 * MIN)])).toMatchObject({ reason: 'NOT_ENOUGH_PURCHASES' });
  });

  it('ignores other places’ purchases', () => {
    const visits = [visit('v1', T), visit('v2', T + 1440 * MIN)];
    expect(anchorOf(visits, [buy('p1', T + MIN), buy('p2', T + 1441 * MIN, 'bakery')])).toMatchObject({ reason: 'NOT_ENOUGH_PURCHASES' });
  });

  it('stays unknown when the visits are far apart', () => {
    const visits = [visit('v1', T), visit('v2', T + 1440 * MIN, 1000)];
    expect(anchorOf(visits, [buy('p1', T + MIN), buy('p2', T + 1441 * MIN)])).toMatchObject({ reason: 'SCATTERED' });
  });

  it('stays unknown for two clusters of equal size', () => {
    const visits = [visit('v1', T), visit('v2', T + 1440 * MIN, 5), visit('v3', T + 2880 * MIN, 1000), visit('v4', T + 4320 * MIN, 1005)];
    const purchases = visits.map((v, i) => buy(`p${i}`, v.arrival + MIN));
    expect(anchorOf(visits, purchases)).toMatchObject({ reason: 'AMBIGUOUS' });
  });

  it('anchors when the largest cluster is at least twice the next', () => {
    const visits = [visit('v1', T), visit('v2', T + 1440 * MIN, 5), visit('v3', T + 2880 * MIN, 1000)];
    const purchases = visits.map((v, i) => buy(`p${i}`, v.arrival + MIN));
    expect(anchorOf(visits, purchases)).toMatchObject({ kind: 'anchor', latE4: LAT + 2, observationIds: ['p0', 'p1', 'v1', 'v2'] });
  });

  it('joins positions up to 100 m apart', () => {
    // 0.0009° of latitude is about 100.1 m, just outside; 0.0008° is about 89 m.
    expect(distanceM(visit('a', T), visit('b', T, 9))).toBeGreaterThan(100);
    const inside = [visit('v1', T), visit('v2', T + 1440 * MIN, 8)];
    const outside = [visit('v1', T), visit('v2', T + 1440 * MIN, 9)];
    const purchases = [buy('p1', T + MIN), buy('p2', T + 1441 * MIN)];
    expect(anchorOf(inside, purchases).kind).toBe('anchor');
    expect(anchorOf(outside, purchases)).toMatchObject({ reason: 'SCATTERED' });
  });

  it('rounds an even-count median down', () => {
    const visits = [visit('v1', T), visit('v2', T + 1440 * MIN, 3, -3)];
    expect(anchorOf(visits, [buy('p1', T + MIN), buy('p2', T + 1441 * MIN)])).toMatchObject({ latE4: LAT + 1, lonE4: LON - 2 });
  });
});
