import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import type { Clock } from '../core/time';
import type { VisitInput } from '../core/visits';
import { PlaceLookupAudit, PlaceLookupRunner, type NearbyShops } from './place-lookup';
import { VisitStore } from './visits';
import { SqlEgressAuditLog } from './repositories';
import { openLifeGraph } from './schema';

const NOW = Date.parse('2026-11-02T12:00:00Z');
const HOUR = 3_600_000;

describe('place lookup audit', () => {
  it('writes payload-free rows and counts allowed lookups in the last 24 hours', () => {
    const sql = openLifeGraph(nodeSqlite());
    let n = 0;
    const at = (millis: number) => new PlaceLookupAudit(sql, fixedClock(millis), () => `id${n++}`);
    at(NOW - 25 * HOUR).record({ kind: 'ALLOW', reason: 'ALLOWED' });
    at(NOW - 2 * HOUR).record({ kind: 'ALLOW', reason: 'ALLOWED' });
    at(NOW - HOUR).record({ kind: 'DENY', reason: 'DAILY_LIMIT' });
    expect(at(NOW).allowedToday()).toEqual({ count: 1, last: NOW - 2 * HOUR });
    expect(new SqlEgressAuditLog(sql, fixedClock(NOW), () => 'x').recent(1)[0]).toEqual({
      id: 'id2',
      occurredAtMillis: NOW - HOUR,
      purpose: 'PLACE_LOOKUP',
      destinationClass: 'APPLE_MAPS',
      payloadClass: 'VISIT_POSITION',
      decision: 'DENY',
      reasonCode: 'DAILY_LIMIT',
      campaignId: null,
    });
    expect(at(NOW).allowedToday().count).toBe(1);
  });
});

describe('place lookup runner', () => {
  const MIN = 60_000;
  const DAY = 86_400_000;
  const shop = { name: 'Alphamega', category: 'MKPOICategoryFoodMarket', distanceM: 12 };
  const visit = (arrival: number, change: Partial<VisitInput> = {}): VisitInput => ({
    arrival,
    departure: arrival + 20 * MIN,
    latE4: 351_702,
    lonE4: 333_581,
    lat: 35.170_213_7,
    lon: 33.358_08,
    accuracyM: 30,
    receivedAt: arrival + 25 * MIN,
    ...change,
  });

  const setup = (shops: NearbyShops, switches = { recording: true, lookupsOn: true }) => {
    const sql = openLifeGraph(nodeSqlite());
    let now = NOW;
    const clock: Clock = { now: () => now };
    let n = 0;
    const store = new VisitStore(sql, clock);
    const audit = new PlaceLookupAudit(sql, clock, () => `a${n++}`);
    const waits: number[] = [];
    const runner = new PlaceLookupRunner(store, audit, clock, () => switches, shops, async (ms) => {
      waits.push(ms);
      now += ms;
    });
    const rows = () => new SqlEgressAuditLog(sql, clock, () => 'x').recent(100);
    return { store, runner, rows, waits, advance: (ms: number) => (now += ms) };
  };

  it('asks once per new place, 10 seconds apart, and reuses the answer for the same cell', async () => {
    const calls: unknown[][] = [];
    const { store, runner, rows, waits } = setup(async (...args) => {
      calls.push(args);
      return [shop];
    });
    store.record(visit(NOW - 2 * DAY));
    store.record(visit(NOW - DAY));
    store.record(visit(NOW - 3 * DAY, { latE4: 351_710, lat: 35.171 }));
    expect(await runner.run()).toBe(3);
    expect(calls).toEqual([
      [{ kind: 'ALLOW', reason: 'ALLOWED' }, 35.170_213_7, 33.358_08, 30],
      [{ kind: 'ALLOW', reason: 'ALLOWED' }, 35.171, 33.358_08, 30],
    ]);
    expect(waits).toEqual([10_000]);
    expect(rows().map((r) => [r.purpose, r.destinationClass, r.payloadClass, r.decision])).toEqual([
      ['PLACE_LOOKUP', 'APPLE_MAPS', 'VISIT_POSITION', 'ALLOW'],
      ['PLACE_LOOKUP', 'APPLE_MAPS', 'VISIT_POSITION', 'ALLOW'],
    ]);
    expect(store.recent(3).map((v) => v.places)).toEqual([[shop], [shop], [shop]]);
  });

  it('asks nothing while recording or lookups are off', async () => {
    for (const switches of [{ recording: false, lookupsOn: true }, { recording: true, lookupsOn: false }]) {
      const shops = jest.fn(async () => [shop]);
      const { store, runner, rows } = setup(shops, switches);
      store.record(visit(NOW - DAY));
      expect(await runner.run()).toBe(0);
      expect(shops).not.toHaveBeenCalled();
      expect(rows()).toEqual([]);
    }
  });

  it('never looks up a visit stored rounded only', async () => {
    const shops = jest.fn(async () => [shop]);
    const { store, runner } = setup(shops);
    store.record(visit(NOW - DAY, { lat: undefined, lon: undefined }));
    expect(await runner.run()).toBe(0);
    expect(shops).not.toHaveBeenCalled();
  });

  it('records a failed or malformed answer and gives up after 3 attempts', async () => {
    const shops = jest.fn<Promise<unknown>, []>().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ bad: true }).mockRejectedValue(new Error('offline'));
    const { store, runner, advance } = setup(shops);
    store.record(visit(NOW - DAY));
    for (let run = 0; run < 4; run++) {
      expect(await runner.run()).toBe(0);
      advance(60_000);
    }
    expect(shops).toHaveBeenCalledTimes(3);
    expect(store.failedAttempts(store.recent(1)[0]!.id)).toBe(3);
  });

  it('stops at 50 lookups a day and audits the denial', async () => {
    const shops = jest.fn(async () => []);
    const { store, runner, rows } = setup(shops);
    for (let i = 0; i < 52; i++) store.record(visit(NOW - DAY - i * 60 * MIN, { latE4: 351_000 + i, lat: 35.1 + i / 10_000 }));
    let total = 0;
    for (let run = 0; run < 6; run++) total += await runner.run();
    expect(total).toBe(50);
    expect(shops).toHaveBeenCalledTimes(50);
    expect(rows()[0]).toMatchObject({ decision: 'DENY', reasonCode: 'DAILY_LIMIT' });
  });
});
