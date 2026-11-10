import { evaluatePlaceSearch, PLACE_SEARCH_POLICY, PLACE_SEARCH_REASONS, placeSearchRequest, searchQuery, type PlaceSearchContext } from './place-search';

const NOW = Date.parse('2026-11-10T12:00:00Z');
const request = { purpose: 'PLACE_SEARCH', destination: 'APPLE_MAPS', payload: 'TYPED_QUERY_AND_MAP_REGION', query: 'Zorbas Strovolos', latE2: 3_515, lonE2: 3_338, spanM: 5_000 };
const context: PlaceSearchContext = { personal: true, mapOn: true, mapShown: true, requestsToday: 0, lastRequestAt: null, now: NOW };
const reason = (r: unknown, c: Partial<PlaceSearchContext> = {}) => evaluatePlaceSearch(r, { ...context, ...c }).reason;

describe('place search check', () => {
  it('allows one typed search of the area the map shows', () => {
    expect(evaluatePlaceSearch(request, context)).toEqual({ kind: 'ALLOW', reason: 'ALLOWED' });
  });

  it('denies anything but the exact typed request', () => {
    expect(reason(null)).toBe('INVALID_REQUEST');
    expect(reason('PLACE_SEARCH')).toBe('INVALID_REQUEST');
    expect(reason({ ...request, purpose: 'PLACE_LOOKUP' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, destination: 'MERCHANT' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, payload: 'MAP_REGION' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, merchant: 'Zorbas' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, query: 42 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, query: ' Zorbas' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, query: 'Zorbas\nStrovolos' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, latE2: 35.15 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, latE2: 9_001 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, lonE2: Number.NaN })).toBe('INVALID_REQUEST');
    // A position as precise as a pin is not the coarse area.
    expect(reason({ ...request, latE2: 351_456 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, spanM: 500 })).toBe('INVALID_REQUEST');
    const { spanM: _span, ...noSpan } = request;
    expect(reason(noSpan)).toBe('INVALID_REQUEST');
  });

  it('denies outside personal memory, with the map off or not shown', () => {
    expect(reason(request, { personal: false })).toBe('NOT_PERSONAL');
    expect(reason(request, { mapOn: false })).toBe('MAP_OFF');
    expect(reason(request, { mapShown: false })).toBe('MAP_NOT_SHOWN');
  });

  it('denies no words and more than 80 characters', () => {
    expect(reason({ ...request, query: '' })).toBe('EMPTY_QUERY');
    expect(reason({ ...request, query: 'a'.repeat(80) })).toBe('ALLOWED');
    expect(reason({ ...request, query: 'a'.repeat(81) })).toBe('QUERY_TOO_LONG');
  });

  it('allows at most 30 a day, 2 seconds apart', () => {
    expect(reason(request, { requestsToday: PLACE_SEARCH_POLICY.maxPerDay })).toBe('DAILY_LIMIT');
    expect(reason(request, { requestsToday: 29 })).toBe('ALLOWED');
    expect(reason(request, { lastRequestAt: NOW - 1_999 })).toBe('TOO_SOON');
    expect(reason(request, { lastRequestAt: NOW - 2_000 })).toBe('ALLOWED');
  });

  it('checks in a fixed order and reaches every reason it gives', () => {
    const seen = new Set([
      reason(request),
      reason({}),
      reason(request, { personal: false, mapOn: false }),
      reason(request, { mapOn: false, mapShown: false }),
      reason({ ...request, query: '' }, { mapShown: false }),
      reason({ ...request, query: '' }, { requestsToday: 99 }),
      reason({ ...request, query: 'a'.repeat(81) }, { requestsToday: 99 }),
      reason(request, { requestsToday: 99, lastRequestAt: NOW }),
      reason(request, { lastRequestAt: NOW }),
    ]);
    // AUDIT_UNAVAILABLE is given by the audited check in data/pin-search.ts, never by this one.
    expect([...seen].sort()).toEqual(PLACE_SEARCH_REASONS.filter((r) => r !== 'AUDIT_UNAVAILABLE').sort());
  });
});

describe('place search request', () => {
  const area = { latE4: 351_456, lonE4: 333_789, spanM: 500 };

  it('trims the words and sends a coarse area', () => {
    expect(placeSearchRequest('  Zorbas \n Strovolos ', area)).toEqual(request);
    expect(searchQuery(' \t ')).toBe('');
    expect(reason(placeSearchRequest('   ', area))).toBe('EMPTY_QUERY');
  });

  it('widens the area to the next allowed step, the widest at most', () => {
    const span = (spanM: number) => placeSearchRequest('x', { ...area, spanM })?.spanM;
    expect([1, 5_000, 5_001, 20_000, 99_999, 100_001, 400_000, 9_000_000].map(span)).toEqual([5_000, 5_000, 20_000, 20_000, 100_000, 400_000, 400_000, 400_000]);
  });

  it('rounds the centre to 2 decimals, on both sides of zero', () => {
    expect(placeSearchRequest('x', { latE4: -351_456, lonE4: -333_749, spanM: 500 })).toMatchObject({ latE2: -3_515, lonE2: -3_337 });
    expect(Object.is(placeSearchRequest('x', { latE4: -25, lonE4: 0, spanM: 500 })?.latE2, 0)).toBe(true);
    expect(reason(placeSearchRequest('x', { latE4: 900_000, lonE4: -1_800_000, spanM: 500 }))).toBe('ALLOWED');
  });

  it('gives no request for an area that is not real', () => {
    expect(placeSearchRequest('x', { ...area, latE4: 900_001 })).toBeNull();
    expect(placeSearchRequest('x', { ...area, lonE4: Number.NaN })).toBeNull();
    expect(placeSearchRequest('x', { ...area, spanM: 0 })).toBeNull();
    expect(placeSearchRequest('x', { ...area, spanM: Number.POSITIVE_INFINITY })).toBeNull();
  });
});
