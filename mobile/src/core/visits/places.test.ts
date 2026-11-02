import { validateObservationCandidate } from '../model';
import { nearLine, parseCandidates, placesObservation, validateCandidates } from './places';

const visit = { id: 'v1', arrival: Date.parse('2026-11-02T08:00:00Z'), latE4: 351_702, lonE4: 333_581 };

describe('place candidates', () => {
  it('keeps at most 5, nearest first, with trimmed names and whole metres', () => {
    const raw = [60, 10.4, 35, 90, 20, 75].map((d, i) => ({ name: `  Shop   ${i} `, category: 'MKPOICategoryStore', distanceM: d }));
    expect(validateCandidates(raw)).toEqual([
      { name: 'Shop 1', category: 'MKPOICategoryStore', distanceM: 10 },
      { name: 'Shop 4', category: 'MKPOICategoryStore', distanceM: 20 },
      { name: 'Shop 2', category: 'MKPOICategoryStore', distanceM: 35 },
      { name: 'Shop 0', category: 'MKPOICategoryStore', distanceM: 60 },
      { name: 'Shop 5', category: 'MKPOICategoryStore', distanceM: 75 },
    ]);
  });

  it('drops blank names and implausible distances, and rejects a wrong shape', () => {
    expect(validateCandidates([{ name: ' ', category: 'c', distanceM: 5 }, { name: 'Far', category: 'c', distanceM: 900 }, { name: 'Ok', category: 'c', distanceM: 5 }])).toEqual([
      { name: 'Ok', category: 'c', distanceM: 5 },
    ]);
    expect(validateCandidates({})).toBeNull();
    expect(validateCandidates([{ name: 'A', category: 'c', distanceM: '5' }])).toBeNull();
    expect(validateCandidates([{ name: 'A'.repeat(200), category: 'c', distanceM: 1 }])![0]!.name).toHaveLength(120);
  });

  it('is stored as a sensitive observation that names its visit', () => {
    const found = placesObservation(visit, { kind: 'found', candidates: [{ name: 'Alphamega', category: 'MKPOICategoryFoodMarket', distanceM: 12 }] });
    expect(() => validateObservationCandidate(found)).not.toThrow();
    expect(found).toMatchObject({ source: 'VISIT_PLACES', occurredAtMillis: visit.arrival, sensitivity: 'SENSITIVE' });
    expect(found.normalized).toMatchObject({ type: 'VISIT_PLACES', visit_id: 'v1', lat_e4: '351702', lon_e4: '333581', status: 'FOUND' });
    expect(parseCandidates(found.normalized.candidates)).toEqual([{ name: 'Alphamega', category: 'MKPOICategoryFoodMarket', distanceM: 12 }]);
    const failed1 = placesObservation(visit, { kind: 'failed', attempt: 1 });
    const failed2 = placesObservation(visit, { kind: 'failed', attempt: 2 });
    expect(failed1.normalized.status).toBe('FAILED');
    expect(new Set([found.id, failed1.id, failed2.id]).size).toBe(3);
  });

  it('reads malformed stored candidates as none', () => {
    expect(parseCandidates(undefined)).toEqual([]);
    expect(parseCandidates('not json')).toEqual([]);
  });
});

describe('near line', () => {
  it('names the two nearest and the nearest distance, never "at"', () => {
    const c = (name: string, distanceM: number) => ({ name, category: 'c', distanceM });
    expect(nearLine([c('Alphamega', 12), c('Starbucks', 40), c('Zara', 60)])).toBe('Near Alphamega, Starbucks · about 12 m');
    expect(nearLine([c('Alphamega', 12)])).toBe('Near Alphamega · about 12 m');
    expect(nearLine([])).toBeNull();
  });
});
