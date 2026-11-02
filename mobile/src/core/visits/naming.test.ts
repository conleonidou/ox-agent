import { confirmedShop, namesMatch, PURCHASE_GRACE_MS } from './naming';

const MIN = 60_000;
const ARRIVAL = Date.parse('2026-11-02T08:00:00Z');
const visit = { arrival: ARRIVAL, departure: ARRIVAL + 30 * MIN };
const c = (name: string, distanceM = 10) => ({ name, category: 'MKPOICategoryFoodMarket', distanceM });
const nearby = [c('Starbucks', 8), c('Alphamega', 15), c('Zara', 40)];
const paid = (descriptor: string, occurredAtMillis = ARRIVAL + 10 * MIN) => ({ descriptor, occurredAtMillis });

describe('names match', () => {
  it('matches equal names, or every significant word of one in the other', () => {
    expect(namesMatch('ALPHAMEGA', 'ALPHAMEGA')).toBe(true);
    expect(namesMatch('ALPHAMEGA ACROPOLIS', 'ALPHAMEGA')).toBe(true);
    expect(namesMatch('ALPHAMEGA', 'ALPHAMEGA HYPERMARKET')).toBe(true);
    expect(namesMatch('ALPHA MEGA', 'ALPHAMEGA')).toBe(false);
    expect(namesMatch('ZARA', 'ZARA HOME')).toBe(true);
    expect(namesMatch('H M', 'H M')).toBe(true);
    expect(namesMatch('H M', 'H M HOME')).toBe(false);
    expect(namesMatch('', 'ZARA')).toBe(false);
  });
});

describe('confirmed shop', () => {
  it('names the shop an Apple Pay purchase during the visit matches', () => {
    expect(confirmedShop(visit, nearby, [paid('Alphamega Acropolis')])).toEqual(c('Alphamega', 15));
    expect(confirmedShop(visit, nearby, [paid('STARBUCKS #1234')])).toEqual(c('Starbucks', 8));
  });

  it('counts purchases within 10 minutes of arrival or departure only', () => {
    expect(confirmedShop(visit, nearby, [paid('Zara', ARRIVAL - PURCHASE_GRACE_MS)])).toEqual(c('Zara', 40));
    expect(confirmedShop(visit, nearby, [paid('Zara', visit.departure + PURCHASE_GRACE_MS)])).toEqual(c('Zara', 40));
    expect(confirmedShop(visit, nearby, [paid('Zara', ARRIVAL - PURCHASE_GRACE_MS - 1)])).toBeNull();
    expect(confirmedShop(visit, nearby, [paid('Zara', visit.departure + PURCHASE_GRACE_MS + 1)])).toBeNull();
  });

  it('needs one name to cover the other: different extra words stay unnamed', () => {
    expect(confirmedShop(visit, [c('Alphamega Hypermarket')], [paid('Alphamega Acropolis')])).toBeNull();
  });

  it('stays unnamed without a match, or when purchases match two different shops', () => {
    expect(confirmedShop(visit, nearby, [])).toBeNull();
    expect(confirmedShop(visit, nearby, [paid('Kypros Savvides Pharmacy')])).toBeNull();
    expect(confirmedShop(visit, [], [paid('Starbucks')])).toBeNull();
    expect(confirmedShop(visit, nearby, [paid('Starbucks'), paid('Zara')])).toBeNull();
  });
});
