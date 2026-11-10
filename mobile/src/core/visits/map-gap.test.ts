import type { PlacedVisit, PlacePurchase } from './anchor';
import { MAP_GAP_LINES, mapGap, mapGaps, recordingAt, type RecordingHistory } from './map-gap';
import { rejectedStopObservation, type RejectedStop } from './rejected';

const MIN = 60_000;
const DAY = 86_400_000;
const T = Date.parse('2026-11-02T08:00:00Z');
const M = 'merchant:fuel';

const purchase = (id: string, at: number, merchantId = M): PlacePurchase => ({ id, merchantId, occurredAtMillis: at });
const visitAt = (id: string, arrival: number, latE4 = 351_702, minutes = 20): PlacedVisit => ({ id, arrival, departure: arrival + minutes * MIN, latE4, lonE4: 333_581 });
const stop = (id: string, arrival: number, minutes: number, reason: RejectedStop['reason']): RejectedStop => ({ id, arrival, departure: arrival + minutes * MIN, reason });

/** Recording on since the start of the history, a month before T. */
const ON: RecordingHistory = { knownSince: T - 30 * DAY, periods: [{ from: T - 30 * DAY, to: null }] };
/** History kept for a month, recording never on. */
const OFF: RecordingHistory = { knownSince: T - 30 * DAY, periods: [] };

describe('recording at an instant', () => {
  const history: RecordingHistory = {
    knownSince: T - 10 * DAY,
    periods: [
      { from: null, to: T - 8 * DAY },
      { from: T - 5 * DAY, to: T - 3 * DAY },
      { from: T - DAY, to: null },
    ],
  };

  it('is on inside a period with a known start, off outside every period once the history is kept', () => {
    expect(recordingAt(history, T - 4 * DAY)).toBe('on');
    expect(recordingAt(history, T)).toBe('on');
    expect(recordingAt(history, T - 2 * DAY)).toBe('off');
    expect(recordingAt(history, T - 6 * DAY)).toBe('off');
  });

  it('is unknown inside a period whose start isn’t known, and before the history began', () => {
    expect(recordingAt(history, T - 9 * DAY)).toBe('unknown');
    expect(recordingAt(history, T - 20 * DAY)).toBe('unknown');
    expect(recordingAt({ knownSince: null, periods: [] }, T)).toBe('unknown');
  });
});

describe('why a place is not on the map yet', () => {
  it('gives no line to a pinned place, anchored or approximate', () => {
    const purchases = [purchase('p1', T + 5 * MIN), purchase('p2', T + DAY + 5 * MIN)];
    const visits = [visitAt('v1', T), visitAt('v2', T + DAY)];
    expect(mapGap(M, visits, purchases, [], ON)).toBeNull();
    expect(mapGap(M, visits.slice(0, 1), purchases, [], ON)).toBeNull();
  });

  it('gives no line to a place with no Apple Pay purchase', () => {
    expect(mapGap(M, [], [purchase('p1', T, 'merchant:other')], [], ON)).toBeNull();
  });

  it('says recording was off when it was off at every purchase here', () => {
    const gap = mapGap(M, [], [purchase('p1', T), purchase('p2', T + DAY)], [], OFF);
    expect(gap).toEqual({ merchantId: M, reason: 'RECORDING_OFF', line: MAP_GAP_LINES.RECORDING_OFF });
  });

  it('never says recording was off when that isn’t known', () => {
    const before: RecordingHistory = { knownSince: T + DAY, periods: [] };
    // It says only what the records show: no stop matched the purchase.
    expect(mapGap(M, [], [purchase('p1', T)], [], before)?.reason).toBe('NO_STOP_SEEN');
    const legacy: RecordingHistory = { knownSince: T - DAY, periods: [{ from: null, to: null }] };
    expect(mapGap(M, [], [purchase('p1', T)], [], legacy)).toEqual({ merchantId: M, reason: 'NO_STOP_SEEN', line: 'No stop was recorded when you paid here.' });
  });

  it('gives the 10-minute fuel stop iOS never reported the no-stop line', () => {
    // Recording on, paid during a 10-minute stop, and iOS reported nothing.
    const gap = mapGap(M, [], [purchase('p1', T + 5 * MIN)], [], ON);
    expect(gap?.reason).toBe('NO_STOP');
    expect(gap?.line).toBe('No stop was recorded when you paid here. iOS records one only when you stay a few minutes.');
  });

  it('gives a stop iOS reported and OX rejected as too short the too-short line', () => {
    const gap = mapGap(M, [], [purchase('p1', T + 2 * MIN)], [stop('r1', T, 2, 'TOO_SHORT')], ON);
    expect(gap).toMatchObject({ reason: 'TOO_SHORT', line: 'This stop was too short to record.' });
  });

  it('gives a rough stop the inaccurate line, after any too-short one', () => {
    const purchases = [purchase('p1', T + 5 * MIN), purchase('p2', T + DAY + 5 * MIN)];
    expect(mapGap(M, [], purchases, [stop('r1', T, 20, 'INACCURATE')], ON)?.reason).toBe('INACCURATE');
    expect(mapGap(M, [], purchases, [stop('r1', T, 20, 'INACCURATE'), stop('r2', T + DAY + 4 * MIN, 2, 'TOO_SHORT')], ON)?.reason).toBe('TOO_SHORT');
  });

  it('counts a rejected stop only in the window a visit has around the purchase', () => {
    // A stop that ended 11 minutes before the purchase doesn't explain it.
    const far = mapGap(M, [], [purchase('p1', T + 13 * MIN)], [stop('r1', T, 2, 'TOO_SHORT')], ON);
    expect(far?.reason).toBe('NO_STOP');
    const edge = mapGap(M, [], [purchase('p1', T + 12 * MIN)], [stop('r1', T, 2, 'TOO_SHORT')], ON);
    expect(edge?.reason).toBe('TOO_SHORT');
  });

  it('takes a rejected stop as proof recording was on, whatever the history says', () => {
    expect(mapGap(M, [], [purchase('p1', T + 2 * MIN)], [stop('r1', T, 2, 'TOO_SHORT')], OFF)?.reason).toBe('TOO_SHORT');
  });

  it('says the stops are too far apart when paid visits here disagree', () => {
    const purchases = [purchase('p1', T + 5 * MIN), purchase('p2', T + DAY + 5 * MIN)];
    // Two single visits 1 km apart: scattered.
    const visits = [visitAt('v1', T), visitAt('v2', T + DAY, 351_792)];
    expect(mapGap(M, visits, purchases, [], ON)).toEqual({ merchantId: M, reason: 'SCATTERED', line: MAP_GAP_LINES.SCATTERED });
    // Two visits here and two elsewhere: ambiguous.
    const four = [...purchases, purchase('p3', T + 2 * DAY + 5 * MIN), purchase('p4', T + 3 * DAY + 5 * MIN)];
    const split = [...visits, visitAt('v3', T + 2 * DAY), visitAt('v4', T + 3 * DAY, 351_792)];
    expect(mapGap(M, split, four, [], ON)?.reason).toBe('SCATTERED');
  });

  it('takes the first line that applies, in the table’s order', () => {
    // Recording off at one purchase and on at the other, which iOS reported as too short.
    const history: RecordingHistory = { knownSince: T - 30 * DAY, periods: [{ from: T + DAY - MIN, to: null }] };
    const purchases = [purchase('p1', T), purchase('p2', T + DAY + 2 * MIN)];
    expect(mapGap(M, [], purchases, [stop('r1', T + DAY, 2, 'TOO_SHORT')], history)?.reason).toBe('TOO_SHORT');
    expect(mapGap(M, [], purchases, [], history)?.reason).toBe('NO_STOP');
  });

  it('lists every unpinned place with its line, by merchant', () => {
    const purchases = [purchase('p1', T + 5 * MIN), purchase('p2', T + DAY + 5 * MIN, 'merchant:bakery'), purchase('p3', T + 2 * DAY, 'merchant:pinned')];
    const gaps = mapGaps([visitAt('v1', T + 2 * DAY - 5 * MIN)], purchases, [], ON);
    expect([...gaps.keys()]).toEqual(['merchant:bakery', M]);
  });
});

describe('rejected stops', () => {
  const input = { arrival: T, departure: T + 2 * MIN, latE4: 351_702, lonE4: 333_581, lat: 35.17021, lon: 33.35811, accuracyM: 30, receivedAt: T + 5 * MIN };

  it('keep only arrival, departure and reason: never a position', () => {
    const o = rejectedStopObservation(input, 'TOO_SHORT')!;
    expect(o.source).toBe('VISIT_REJECTED');
    expect(o.normalized).toEqual({ type: 'VISIT_REJECTED', arrival: String(T), departure: String(T + 2 * MIN), reason: 'TOO_SHORT' });
    expect(rejectedStopObservation(input, 'TOO_SHORT')!.id).toBe(o.id);
    expect(rejectedStopObservation(input, 'INACCURATE')!.id).not.toBe(o.id);
  });

  it('are kept only when too short or too rough', () => {
    for (const reason of ['INVALID_TIME', 'IN_PROGRESS', 'TOO_LONG', 'INVALID_POSITION'] as const) {
      expect(rejectedStopObservation(input, reason)).toBeNull();
    }
  });
});
