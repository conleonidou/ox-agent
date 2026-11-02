import { validateObservationCandidate } from '../model';
import { validateVisit, visitObservation, type VisitInput } from './visit';

const MIN = 60_000;
const ARRIVAL = Date.parse('2026-11-02T08:00:00Z');
const base: VisitInput = { arrival: ARRIVAL, departure: ARRIVAL + 20 * MIN, latE4: 351_702, lonE4: 333_581, accuracyM: 35, receivedAt: ARRIVAL + 25 * MIN };
const check = (change: Partial<VisitInput>) => validateVisit({ ...base, ...change });
const reason = (change: Partial<VisitInput>) => {
  const result = check(change);
  return result.kind === 'unresolved' ? result.reason : null;
};

describe('visit validator', () => {
  it('accepts a completed, accurate visit as given', () => {
    expect(check({})).toEqual({ kind: 'visit', value: { arrival: ARRIVAL, departure: ARRIVAL + 20 * MIN, latE4: 351_702, lonE4: 333_581, lat: null, lon: null, accuracyM: 35 } });
  });

  it('rejects a visit still in progress', () => {
    expect(reason({ departure: 64_092_211_200_000 })).toBe('IN_PROGRESS');
  });

  it('rejects impossible times', () => {
    expect(reason({ arrival: Number.NaN })).toBe('INVALID_TIME');
    expect(reason({ departure: ARRIVAL })).toBe('INVALID_TIME');
    expect(reason({ departure: base.receivedAt + 5 * MIN + 1 })).toBe('INVALID_TIME');
    expect(reason({ departure: base.receivedAt + 5 * MIN })).toBeNull();
  });

  it('keeps visits between 3 minutes and 16 hours', () => {
    expect(reason({ departure: ARRIVAL + 3 * MIN - 1 })).toBe('TOO_SHORT');
    expect(reason({ departure: ARRIVAL + 3 * MIN })).toBeNull();
    const long = ARRIVAL + 16 * 60 * MIN;
    expect(reason({ departure: long, receivedAt: long })).toBeNull();
    expect(reason({ departure: long + 1, receivedAt: long + 1 })).toBe('TOO_LONG');
  });

  it('rejects positions that are not on Earth or are the null island', () => {
    expect(reason({ latE4: 900_001 })).toBe('INVALID_POSITION');
    expect(reason({ lonE4: -1_800_001 })).toBe('INVALID_POSITION');
    expect(reason({ latE4: 351_702.5 })).toBe('INVALID_POSITION');
    expect(reason({ latE4: 0, lonE4: 0 })).toBe('INVALID_POSITION');
    expect(reason({ latE4: 900_000, lonE4: -1_800_000 })).toBeNull();
  });

  it('keeps a full-precision position only when it agrees with its rounded form', () => {
    const exact = check({ lat: 35.170_213_7, lon: 33.358_08 });
    expect(exact.kind === 'visit' ? [exact.value.lat, exact.value.lon] : null).toEqual([35.170_213_7, 33.358_08]);
    expect(reason({ lat: 35.170_25, lon: 33.358_05 })).toBeNull(); // exact halves round either way
    expect(reason({ lat: 35.1704, lon: 33.358_08 })).toBe('INVALID_POSITION');
    expect(reason({ lat: 35.170_213_7 })).toBe('INVALID_POSITION');
    expect(reason({ lat: Number.NaN, lon: 33.358_08 })).toBe('INVALID_POSITION');
    expect(reason({ latE4: 900_000, lat: 90.000_01, lon: 33.358_08 })).toBe('INVALID_POSITION');
  });

  it('keeps only positions accurate to 100 metres', () => {
    expect(reason({ accuracyM: 100 })).toBeNull();
    expect(reason({ accuracyM: 101 })).toBe('INACCURATE');
    expect(reason({ accuracyM: 0 })).toBe('INACCURATE');
    expect(reason({ accuracyM: 12.5 })).toBe('INACCURATE');
  });
});

describe('visit observation', () => {
  it('is a sensitive VISIT observation with the rounded position and no raw text', () => {
    const result = check({});
    if (result.kind !== 'visit') throw new Error('expected a visit');
    const observation = visitObservation(result.value);
    expect(() => validateObservationCandidate(observation)).not.toThrow();
    expect(observation).toMatchObject({ source: 'VISIT', occurredAtMillis: ARRIVAL, sensitivity: 'SENSITIVE', sourcePackage: null });
    expect(observation.normalized).toEqual({
      type: 'VISIT',
      arrival: String(ARRIVAL),
      departure: String(ARRIVAL + 20 * MIN),
      lat_e4: '351702',
      lon_e4: '333581',
      accuracy_m: '35',
    });
  });

  it('adds the full-precision position when iOS gave one', () => {
    const result = check({ lat: 35.170_213_7, lon: 33.358_08 });
    if (result.kind !== 'visit') throw new Error('expected a visit');
    const observation = visitObservation(result.value);
    expect(observation.normalized).toMatchObject({ lat_e4: '351702', lon_e4: '333581', lat: '35.1702137', lon: '33.35808' });
    expect(observation.id).toBe(visitObservation({ ...result.value, lat: null, lon: null }).id);
  });

  it('has the same ID for the same visit, whatever its delivery', () => {
    const a = check({});
    const b = check({ receivedAt: base.receivedAt + 1, accuracyM: 40 });
    if (a.kind !== 'visit' || b.kind !== 'visit') throw new Error('expected visits');
    expect(visitObservation(a.value).id).toBe(visitObservation(b.value).id);
  });
});
