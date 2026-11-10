import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import { validateWalletPurchase } from '../core/transactions/wallet';
import type { Landmark, RecordingHistory } from '../core/visits';
import { encodeInstant } from './codec';
import { LandmarkLookupAudit, LandmarkLookupRunner, LandmarkStore, readKeyPlaces } from './landmarks';
import { PlacePinStore } from './place-pins';
import { PurchaseRecorder } from './purchases';
import { HabitRecomputation, IntelligenceRepository, ObservationRepository, SqlEgressAuditLog } from './repositories';
import { openLifeGraph } from './schema';
import type { Sql } from './sql';
import { VisitStore } from './visits';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-10T12:00:00Z');
const LAT = 351_702;
const LON = 333_581;
const RECORDING: RecordingHistory = { knownSince: NOW - 60 * DAY, periods: [{ from: NOW - 60 * DAY, to: null }] };

const setup = (now = NOW) => {
  const sql = openLifeGraph(nodeSqlite());
  const clock = fixedClock(now);
  return { sql, visits: new VisitStore(sql, clock), pins: new PlacePinStore(sql, clock), recorder: new PurchaseRecorder(sql, clock) };
};

const idOf = (sql: Sql, name: string) => new IntelligenceRepository(sql).snapshot().find((e) => e.merchant.displayName === name)!.merchant.id;

/** Apple Pay purchases at `name`, 5 minutes into a visit at `latE4` on each of the days ago; confirmed so they resolve. */
function shop(sql: Sql, name: string, daysAgo: readonly number[], latE4: number | null): string {
  const visits = new VisitStore(sql, fixedClock(NOW));
  const recorder = new PurchaseRecorder(sql, fixedClock(NOW));
  daysAgo.forEach((d, i) => {
    const arrival = NOW - d * DAY;
    if (latE4 !== null) visits.record({ arrival, departure: arrival + 20 * MIN, latE4, lonE4: LON, accuracyM: 30, receivedAt: arrival + 25 * MIN });
    const p = validateWalletPurchase({ merchant: name, amount: '€4.20', receivedAtMillis: arrival + 5 * MIN });
    if (p.kind !== 'purchase') throw new Error(p.reason);
    recorder.recordWallet(`${name}-${i}`, p.value);
  });
  recorder.confirmPlace(name.toUpperCase(), name);
  return idOf(sql, name);
}

const livePins = (sql: Sql) =>
  sql.all<{ occurredAt: string; json: string; sensitivity: string }>(
    "SELECT occurredAt, normalizedPayloadJson AS json, sensitivity FROM observations WHERE deletedAt IS NULL AND sourceType = 'PLACE_PIN' ORDER BY occurredAt",
  );

/** Every stored row that still names a merchant, anywhere in the database. */
function mentions(sql: Sql, merchantId: string): number {
  const tables = sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
  return tables.reduce((n, table) => n + sql.all<Record<string, unknown>>(`SELECT * FROM ${table}`).filter((row) => JSON.stringify(row).includes(merchantId)).length, 0);
}

describe('merged places share one location (owner decision, 10 November 2026)', () => {
  it('anchors the kept place from the paid visits of both when they are close together', () => {
    const { sql, visits, recorder } = setup();
    const from = shop(sql, 'Zorbas Hod 1', [9], LAT);
    const into = shop(sql, 'Zorbas Bakery', [2], LAT + 4);
    // Apart, each has one paid visit: two approximate pins, about 45 m from each other.
    expect(visits.pins().get(from)).toMatchObject({ approximate: true, latE4: LAT });
    expect(visits.pins().get(into)).toMatchObject({ approximate: true, latE4: LAT + 4 });
    expect(visits.atPlaces().size).toBe(0);

    recorder.mergePlace(from, into);

    expect([...visits.pins().keys()]).toEqual([into]);
    expect(visits.pins().get(into)).toMatchObject({ source: 'ox', approximate: false, visitArrival: null, latE4: LAT + 2, lonE4: LON });
    expect(visits.pins().get(into)!.observationIds).toHaveLength(4);
    expect(visits.anchors()).toEqual([expect.objectContaining({ kind: 'anchor', merchantId: into, latE4: LAT + 2 })]);
    expect(visits.atPlaces().get(into)!.visits.map((v) => v.paid)).toEqual([true, true]);
    expect(visits.paidVisits().get(into)).toHaveLength(2);
    expect(visits.mapGaps(RECORDING).size).toBe(0);
    expect(mentions(sql, from)).toBe(0);
  });

  it('pins the kept place nowhere, and says why, when their paid visits are far apart', () => {
    const { sql, visits, recorder } = setup();
    const from = shop(sql, 'Zorbas Hod 1', [9], LAT);
    const into = shop(sql, 'Zorbas Bakery', [2], LAT + 300);
    expect(visits.pins().size).toBe(2);

    recorder.mergePlace(from, into);

    // Two paid visits 3 km apart disagree: no pin is guessed (guardrail 7).
    expect(visits.pins().size).toBe(0);
    expect(visits.anchors()).toEqual([{ kind: 'unknown', merchantId: into, reason: 'SCATTERED' }]);
    expect(visits.atPlaces().size).toBe(0);
    expect([...visits.mapGaps(RECORDING)]).toEqual([[into, { merchantId: into, reason: 'SCATTERED', line: 'Your stops when paying here are too far apart to pin.' }]]);
    expect(mentions(sql, from)).toBe(0);
  });

  it('keeps the target’s own pin when the person placed one, and drops the source’s', () => {
    const { sql, visits, pins, recorder } = setup();
    const from = shop(sql, 'Zorbas Hod 1', [9], LAT);
    const into = shop(sql, 'Zorbas Bakery', [2], LAT + 4);
    pins.set(from, { latE4: LAT + 50, lonE4: LON });
    pins.set(into, { latE4: LAT + 70, lonE4: LON });

    recorder.mergePlace(from, into);

    expect([...visits.pins().values()]).toEqual([expect.objectContaining({ merchantId: into, source: 'person', latE4: LAT + 70 })]);
    expect(livePins(sql)).toHaveLength(1);
    expect(mentions(sql, from)).toBe(0);
  });

  it('moves the source’s pin to the target when the target has none, keeping when it was set', () => {
    const sql = openLifeGraph(nodeSqlite());
    const from = shop(sql, 'Zorbas Hod 1', [9], LAT);
    const into = shop(sql, 'Zorbas Bakery', [2], LAT + 300);
    new PlacePinStore(sql, fixedClock(NOW - DAY)).set(from, { latE4: LAT + 50, lonE4: LON });

    new PurchaseRecorder(sql, fixedClock(NOW)).mergePlace(from, into);

    // Without the pin these two would be scattered; the person's pin decides.
    const visits = new VisitStore(sql, fixedClock(NOW));
    expect([...visits.pins().values()]).toEqual([expect.objectContaining({ merchantId: into, source: 'person', latE4: LAT + 50, setAtMillis: NOW - DAY })]);
    expect(visits.mapGaps(RECORDING).size).toBe(0);
    expect(livePins(sql)).toHaveLength(1);
    expect(mentions(sql, from)).toBe(0);
  });
});

describe('a pin the person placed', () => {
  it('stores the place, the position rounded to 4 decimals and when it was set, and nothing else', () => {
    const { sql, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [9], LAT);
    expect(pins.set(id, { latE4: 351_750.4, lonE4: 333_599.6 })).toBe('SET');
    expect(livePins(sql)).toEqual([
      { occurredAt: encodeInstant(NOW), json: JSON.stringify({ lat_e4: '351750', lon_e4: '333600', merchant_id: id, type: 'PLACE_PIN' }), sensitivity: 'SENSITIVE' },
    ]);
    expect([...pins.inForce().values()]).toEqual([expect.objectContaining({ merchantId: id, latE4: 351_750, lonE4: 333_600, setAtMillis: NOW })]);
  });

  it('is refused for a point that isn’t on Earth and for a place without purchases, writing nothing', () => {
    const { sql, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [9], LAT);
    expect(pins.set(id, { latE4: 950_000, lonE4: LON })).toBe('INVALID_POSITION');
    expect(pins.set(id, { latE4: Number.NaN, lonE4: LON })).toBe('INVALID_POSITION');
    expect(pins.set('merchant:unknown', { latE4: LAT, lonE4: LON })).toBe('UNKNOWN_PLACE');
    expect(livePins(sql)).toEqual([]);
  });

  it('is the place’s anchor: an exact pin of the person’s, over OX’s approximate pin and OX’s anchor', () => {
    const { sql, visits, pins } = setup();
    const one = shop(sql, 'Coffee Lab', [9], LAT);
    const two = shop(sql, 'Bakery', [8, 3], LAT + 500);
    expect(visits.pins().get(one)).toMatchObject({ source: 'ox', approximate: true });
    expect(visits.pins().get(two)).toMatchObject({ source: 'ox', approximate: false });

    pins.set(one, { latE4: LAT + 40, lonE4: LON });
    pins.set(two, { latE4: LAT + 540, lonE4: LON });

    expect(visits.pins().get(one)).toMatchObject({ source: 'person', approximate: false, visitArrival: null, setAtMillis: NOW, latE4: LAT + 40 });
    expect(visits.pins().get(two)).toMatchObject({ source: 'person', approximate: false, latE4: LAT + 540 });
    expect(visits.anchors().map((a) => a.kind)).toEqual(['anchor', 'anchor']);
    expect(visits.pickerStart(one)).toMatchObject({ latE4: LAT + 40, lonE4: LON, from: 'pin' });
  });

  it('counts the visits within 100 m of it as visits there, as for OX’s anchor', () => {
    const { sql, visits, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [9], LAT);
    // Two more stops 440 m north, where the shop really is; no purchase reached OX from them.
    for (const d of [4, 1]) visits.record({ arrival: NOW - d * DAY, departure: NOW - d * DAY + 20 * MIN, latE4: LAT + 40, lonE4: LON, accuracyM: 30, receivedAt: NOW - d * DAY + 25 * MIN });
    expect(visits.atPlaces().has(id)).toBe(false);

    pins.set(id, { latE4: LAT + 41, lonE4: LON });

    expect(visits.atPlaces().get(id)).toMatchObject({ seen30d: 2, paid30d: 0, lastVisitMillis: NOW - DAY });
    expect(visits.atPlaces().get(id)!.visits.map((v) => v.paid)).toEqual([false, false]);
  });

  it('puts a place on the map that OX could not, and takes its gap line away', () => {
    const { sql, visits, pins } = setup();
    const id = shop(sql, 'Fuel', [9], null);
    expect(visits.pins().has(id)).toBe(false);
    expect(visits.mapGaps(RECORDING).get(id)?.reason).toBe('NO_STOP');

    pins.set(id, { latE4: LAT, lonE4: LON });

    expect(visits.pins().get(id)).toMatchObject({ source: 'person', latE4: LAT });
    expect(visits.mapGaps(RECORDING).has(id)).toBe(false);
  });

  it('replaces the person’s earlier pin, leaving one record', () => {
    const { sql, visits, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [9], LAT);
    pins.set(id, { latE4: LAT + 40, lonE4: LON });
    pins.set(id, { latE4: LAT + 60, lonE4: LON });
    // The same point again, at the same moment: the deleted record's ID is not reused.
    pins.set(id, { latE4: LAT + 60, lonE4: LON });

    expect(visits.pins().get(id)).toMatchObject({ source: 'person', latE4: LAT + 60 });
    expect(livePins(sql)).toHaveLength(1);
    // The replaced records keep nothing: no position, no place.
    expect(sql.all("SELECT normalizedPayloadJson AS json FROM observations WHERE sourceType = 'DELETED'")).toEqual([{ json: '{}' }, { json: '{}' }]);
  });

  it('returns to OX’s pin, or to none, once cleared', () => {
    const { sql, visits, pins } = setup();
    const seen = shop(sql, 'Coffee Lab', [9], LAT);
    const unseen = shop(sql, 'Fuel', [8], null);
    pins.set(seen, { latE4: LAT + 40, lonE4: LON });
    pins.set(unseen, { latE4: LAT + 90, lonE4: LON });

    expect(pins.clear(seen)).toBe(true);
    expect(pins.clear(unseen)).toBe(true);
    expect(pins.clear(unseen)).toBe(false);

    expect(visits.pins().get(seen)).toMatchObject({ source: 'ox', approximate: true, latE4: LAT });
    expect(visits.pins().has(unseen)).toBe(false);
    expect(visits.mapGaps(RECORDING).get(unseen)?.reason).toBe('NO_STOP');
    expect(livePins(sql)).toEqual([]);
  });

  it('goes with the place’s purchases: at once when read, and for good once pruned (guardrail 8)', () => {
    const { sql, visits, pins, recorder } = setup();
    const id = shop(sql, 'Coffee Lab', [9, 2], null);
    pins.set(id, { latE4: LAT, lonE4: LON });
    const observations = new ObservationRepository(sql, fixedClock(NOW));

    // "Not mine" on one of two purchases: the place is still there, and so is its pin.
    observations.delete('wallet:Coffee Lab-0');
    expect(pins.prune()).toBe(0);
    expect(visits.pins().has(id)).toBe(true);

    // "Not mine" on the last one: no pin, before anything is pruned.
    observations.delete('wallet:Coffee Lab-1');
    expect(visits.pins().size).toBe(0);
    expect(visits.anchors()).toEqual([]);
    expect(pins.inForce().size).toBe(0);
    expect(pins.prune()).toBe(1);
    expect(livePins(sql)).toEqual([]);

    // A later purchase there starts without a pin: the deleted one never comes back.
    const p = validateWalletPurchase({ merchant: 'Coffee Lab', amount: '€4.20', receivedAtMillis: NOW - MIN });
    if (p.kind !== 'purchase') throw new Error(p.reason);
    expect(recorder.recordWallet('later', p.value)).toBe('RECORDED');
    expect(visits.pins().has(id)).toBe(false);
  });

  it('changes no routine, missed purchase or relationship', () => {
    const { sql, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [36, 29, 22, 15, 8], LAT);
    const habits = new HabitRecomputation(sql, fixedClock(NOW));
    habits.recomputeAll();
    const before = new IntelligenceRepository(sql).snapshot();
    const negatives = habits.negativeEvents();
    expect(before[0]!.relationship.relationshipType).toBe('REGULAR');

    pins.set(id, { latE4: LAT + 40, lonE4: LON });
    pins.set(id, { latE4: LAT + 60, lonE4: LON });
    habits.recomputePending();
    expect(new IntelligenceRepository(sql).snapshot()).toEqual(before);
    expect(habits.negativeEvents()).toEqual(negatives);

    pins.clear(id);
    habits.recomputePending();
    expect(new IntelligenceRepository(sql).snapshot()).toEqual(before);
    expect(sql.get('SELECT COUNT(*) AS n FROM pending_recomputations')).toEqual({ n: 0 });
  });

  it('stays when visits are deleted: it is the person’s own statement, not a recorded visit', () => {
    const { sql, visits, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [9], LAT);
    pins.set(id, { latE4: LAT + 40, lonE4: LON });
    visits.deleteAll();
    expect(visits.pins().get(id)).toMatchObject({ source: 'person', latE4: LAT + 40 });
  });

  it('keeps an old visit near it from the 30-day rule', () => {
    const { sql, visits, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [3], null);
    visits.record({ arrival: NOW - 40 * DAY, departure: NOW - 40 * DAY + 20 * MIN, latE4: LAT, lonE4: LON, accuracyM: 30, receivedAt: NOW - 40 * DAY + 25 * MIN });
    pins.set(id, { latE4: LAT + 2, lonE4: LON });
    expect(visits.pruneUnmatched()).toBe(0);
    pins.clear(id);
    expect(visits.pruneUnmatched()).toBe(1);
  });
});

describe('lookups treat the person’s pin as any anchor', () => {
  const UNI: Landmark = { name: 'Ledra Hill University', category: 'university', latE4: LAT + 45, lonE4: LON };

  const runnerOver = (sql: Sql, switches: { recording: boolean; keyPlacesOn: boolean }, calls: unknown[][]) => {
    const clock = fixedClock(NOW);
    let n = 0;
    const cells = () => [...new VisitStore(sql, clock).pins().values()].map((p) => ({ latE4: p.latE4, lonE4: p.lonE4 }));
    return new LandmarkLookupRunner(
      new LandmarkStore(sql, clock),
      new LandmarkLookupAudit(sql, clock, () => `audit-${n++}`),
      clock,
      () => switches,
      cells,
      async (...args) => {
        calls.push(args);
        return [{ ...UNI }];
      },
      async () => undefined,
    );
  };

  it('looks up landmarks near it once, behind the same check and audit, sending only the rounded pin', async () => {
    const { sql, visits, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [20, 16, 12, 9, 5, 2], null);
    pins.set(id, { latE4: LAT + 40, lonE4: LON });
    const calls: unknown[][] = [];
    const runner = runnerOver(sql, { recording: true, keyPlacesOn: true }, calls);

    expect(await runner.run()).toBe(1);
    expect(await runner.run()).toBe(0);
    expect(calls).toEqual([[{ kind: 'ALLOW', reason: 'ALLOWED' }, LAT + 40, LON]]);
    expect(new SqlEgressAuditLog(sql, fixedClock(NOW), () => 'x').recent(10).map((r) => [r.purpose, r.payloadClass, r.decision])).toEqual([['LANDMARK_LOOKUP', 'PLACE_ANCHOR', 'ALLOW']]);

    // The place is linked to the landmark through the person's pin, and the link rests on it.
    const result = readKeyPlaces(new LandmarkStore(sql, fixedClock(NOW)), visits.pins().values(), new IntelligenceRepository(sql).snapshot());
    expect(result.landmarkOf[id]).toEqual(UNI);
    const pinRecord = visits.pins().get(id)!.observationIds[0]!;
    expect(result.keyPlaces[0]!.observationIds).toContain(pinRecord);

    // Clearing the pin unlinks it at once.
    pins.clear(id);
    expect(readKeyPlaces(new LandmarkStore(sql, fixedClock(NOW)), visits.pins().values(), new IntelligenceRepository(sql).snapshot()).landmarkOf[id]).toBeUndefined();
  });

  it('asks nothing while Find key places or visit recording is off', async () => {
    const { sql, pins } = setup();
    const id = shop(sql, 'Coffee Lab', [9], null);
    pins.set(id, { latE4: LAT + 40, lonE4: LON });
    const calls: unknown[][] = [];
    expect(await runnerOver(sql, { recording: true, keyPlacesOn: false }, calls).run()).toBe(0);
    expect(await runnerOver(sql, { recording: false, keyPlacesOn: true }, calls).run()).toBe(0);
    expect(calls).toEqual([]);
  });
});
