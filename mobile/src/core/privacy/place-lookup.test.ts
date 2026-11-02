import { evaluatePlaceLookup, lookupRadius, PLACE_LOOKUP_POLICY, type PlaceLookupContext } from './place-lookup';

const NOW = Date.parse('2026-11-02T12:00:00Z');
const request = { purpose: 'PLACE_LOOKUP', destination: 'APPLE_MAPS', payload: 'VISIT_POSITION', lat: 35.1702137, lon: 33.35808, radiusM: 40 };
const context: PlaceLookupContext = { personal: true, recording: true, lookupsOn: true, requestsToday: 0, lastRequestAt: null, now: NOW };
const reason = (r: unknown, c: Partial<PlaceLookupContext> = {}) => evaluatePlaceLookup(r, { ...context, ...c }).reason;

describe('place lookup check', () => {
  it('allows one typed position lookup', () => {
    expect(evaluatePlaceLookup(request, context)).toEqual({ kind: 'ALLOW', reason: 'ALLOWED' });
  });

  it('denies anything but the exact typed request', () => {
    expect(reason(null)).toBe('INVALID_REQUEST');
    expect(reason({ ...request, purpose: 'MERCHANT_DELIVERY' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, destination: 'MERCHANT' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, payload: 'RAW_LOCATION_HISTORY' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, arrival: NOW })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, lat: 91 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, lon: Number.NaN })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, radiusM: 40.5 })).toBe('INVALID_REQUEST');
  });

  it('denies outside personal memory, with recording or lookups off', () => {
    expect(reason(request, { personal: false })).toBe('NOT_PERSONAL');
    expect(reason(request, { recording: false })).toBe('RECORDING_OFF');
    expect(reason(request, { lookupsOn: false })).toBe('LOOKUPS_OFF');
  });

  it('keeps the radius between 30 and 150 metres', () => {
    expect(reason({ ...request, radiusM: 29 })).toBe('RADIUS_OUT_OF_RANGE');
    expect(reason({ ...request, radiusM: 151 })).toBe('RADIUS_OUT_OF_RANGE');
    expect(reason({ ...request, radiusM: 150 })).toBe('ALLOWED');
  });

  it('allows at most 50 a day, 10 seconds apart', () => {
    expect(reason(request, { requestsToday: PLACE_LOOKUP_POLICY.maxPerDay })).toBe('DAILY_LIMIT');
    expect(reason(request, { requestsToday: 49 })).toBe('ALLOWED');
    expect(reason(request, { lastRequestAt: NOW - 9_999 })).toBe('TOO_SOON');
    expect(reason(request, { lastRequestAt: NOW - 10_000 })).toBe('ALLOWED');
  });
});

describe('lookup radius', () => {
  it('is the accuracy, at least 30 m, and none above 150 m', () => {
    expect(lookupRadius(12)).toBe(30);
    expect(lookupRadius(45.2)).toBe(46);
    expect(lookupRadius(150)).toBe(150);
    expect(lookupRadius(151)).toBeNull();
    expect(lookupRadius(0)).toBeNull();
  });
});
