import { evaluateLandmarkLookup, LANDMARK_LOOKUP_POLICY, LANDMARK_LOOKUP_REASONS, type LandmarkLookupContext } from './landmark-lookup';

const NOW = Date.parse('2026-11-06T12:00:00Z');
const request = { purpose: 'LANDMARK_LOOKUP', destination: 'APPLE_MAPS', payload: 'PLACE_ANCHOR', latE4: 351_456, lonE4: 333_789, radiusM: 1_500 };
const context: LandmarkLookupContext = { personal: true, recording: true, keyPlacesOn: true, requestsToday: 0, lastRequestAt: null, now: NOW };
const reason = (r: unknown, c: Partial<LandmarkLookupContext> = {}) => evaluateLandmarkLookup(r, { ...context, ...c }).reason;

describe('landmark lookup check', () => {
  it('allows one typed anchor lookup', () => {
    expect(evaluateLandmarkLookup(request, context)).toEqual({ kind: 'ALLOW', reason: 'ALLOWED' });
  });

  it('denies anything but the exact typed request', () => {
    expect(reason(null)).toBe('INVALID_REQUEST');
    expect(reason('LANDMARK_LOOKUP')).toBe('INVALID_REQUEST');
    expect(reason({ ...request, purpose: 'PLACE_LOOKUP' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, destination: 'MERCHANT' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, payload: 'VISIT_POSITION' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, name: 'Zorbas' })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, latE4: 35.1456 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, latE4: 900_001 })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, lonE4: Number.NaN })).toBe('INVALID_REQUEST');
    expect(reason({ ...request, radiusM: 1_500.5 })).toBe('INVALID_REQUEST');
    const { radiusM: _radius, ...noRadius } = request;
    expect(reason(noRadius)).toBe('INVALID_REQUEST');
  });

  it('denies outside personal memory, with recording or key places off', () => {
    expect(reason(request, { personal: false })).toBe('NOT_PERSONAL');
    expect(reason(request, { recording: false })).toBe('RECORDING_OFF');
    expect(reason(request, { keyPlacesOn: false })).toBe('KEY_PLACES_OFF');
  });

  it('accepts only the fixed 1,500 m radius', () => {
    expect(reason({ ...request, radiusM: 1_499 })).toBe('RADIUS_NOT_FIXED');
    expect(reason({ ...request, radiusM: 5_000 })).toBe('RADIUS_NOT_FIXED');
  });

  it('allows at most 10 a day, 10 seconds apart', () => {
    expect(reason(request, { requestsToday: LANDMARK_LOOKUP_POLICY.maxPerDay })).toBe('DAILY_LIMIT');
    expect(reason(request, { requestsToday: 9 })).toBe('ALLOWED');
    expect(reason(request, { lastRequestAt: NOW - 9_999 })).toBe('TOO_SOON');
    expect(reason(request, { lastRequestAt: NOW - 10_000 })).toBe('ALLOWED');
  });

  it('checks in a fixed order and reaches every reason', () => {
    const seen = new Set([
      reason(request),
      reason({}),
      reason(request, { personal: false, recording: false }),
      reason(request, { recording: false, keyPlacesOn: false }),
      reason(request, { keyPlacesOn: false, requestsToday: 99 }),
      reason({ ...request, radiusM: 1 }, { requestsToday: 99 }),
      reason(request, { requestsToday: 99, lastRequestAt: NOW }),
      reason(request, { lastRequestAt: NOW }),
    ]);
    expect([...seen].sort()).toEqual([...LANDMARK_LOOKUP_REASONS].sort());
  });
});
