import { nodeSqlite } from '../../test/node-sqlite';
import { matchLead } from '../core/leads';
import type { Clock } from '../core/time';
import { fixedClock } from '../core/time';
import { validateWalletPurchase } from '../core/transactions/wallet';
import type { Landmark, Position } from '../core/visits';
import { LandmarkLookupAudit, LandmarkLookupRunner, LandmarkStore, readKeyPlaces, type NearbyLandmarks } from './landmarks';
import { PurchaseRecorder } from './purchases';
import { HabitRecomputation, IntelligenceRepository, ObservationRepository, SqlEgressAuditLog } from './repositories';
import { loadCoffeeLabSample, SAMPLE_EVALUATED_AT, SAMPLE_LANDMARK, sampleKeyPlaces } from './sample';
import { openLifeGraph } from './schema';
import type { Sql } from './sql';
import { VisitStore } from './visits';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-06T12:00:00Z');

const UNI: Landmark = { name: 'Ledra Hill University', category: 'university', latE4: 351_715, lonE4: 333_581 };
const CELL: Position = { latE4: 351_702, lonE4: 333_581 };

const live = (sql: Sql, source: string) =>
  sql.get<{ n: number }>('SELECT COUNT(*) AS n FROM observations WHERE deletedAt IS NULL AND sourceType = ?', source)!.n;

/** Apple Pay purchases at `name`, 5 minutes into a visit at `latE4` on each of the days ago; confirmed so they resolve. */
function shop(sql: Sql, name: string, daysAgo: readonly number[], latE4: number): string {
  const visits = new VisitStore(sql, fixedClock(NOW));
  const recorder = new PurchaseRecorder(sql, fixedClock(NOW));
  daysAgo.forEach((d, i) => {
    const arrival = NOW - d * DAY;
    visits.record({ arrival, departure: arrival + 20 * MIN, latE4, lonE4: 333_581, accuracyM: 30, receivedAt: arrival + 25 * MIN });
    const p = validateWalletPurchase({ merchant: name, amount: '€4.20', receivedAtMillis: arrival + 5 * MIN });
    if (p.kind !== 'purchase') throw new Error(p.reason);
    recorder.recordWallet(`${name}-${i}`, p.value);
  });
  recorder.confirmPlace(name.toUpperCase(), name);
  return new IntelligenceRepository(sql).snapshot().find((e) => e.merchant.displayName === name)!.merchant.id;
}

describe('landmark lookup audit', () => {
  it('writes payload-free rows and counts allowed lookups in the last 24 hours', () => {
    const sql = openLifeGraph(nodeSqlite());
    let n = 0;
    const at = (millis: number) => new LandmarkLookupAudit(sql, fixedClock(millis), () => `id${n++}`);
    at(NOW - 25 * HOUR).record({ kind: 'ALLOW', reason: 'ALLOWED' });
    at(NOW - 2 * HOUR).record({ kind: 'ALLOW', reason: 'ALLOWED' });
    at(NOW - HOUR).record({ kind: 'DENY', reason: 'KEY_PLACES_OFF' });
    expect(at(NOW).allowedToday()).toEqual({ count: 1, last: NOW - 2 * HOUR });
    expect(new SqlEgressAuditLog(sql, fixedClock(NOW), () => 'x').recent(1)[0]).toEqual({
      id: 'id2',
      occurredAtMillis: NOW - HOUR,
      purpose: 'LANDMARK_LOOKUP',
      destinationClass: 'APPLE_MAPS',
      payloadClass: 'PLACE_ANCHOR',
      decision: 'DENY',
      reasonCode: 'KEY_PLACES_OFF',
      campaignId: null,
    });
  });
});

describe('landmark lookup runner', () => {
  const setup = (landmarks: NearbyLandmarks, cells: Position[] = [CELL], switches = { recording: true, keyPlacesOn: true }) => {
    const sql = openLifeGraph(nodeSqlite());
    let now = NOW;
    const clock: Clock = { now: () => now };
    let n = 0;
    const store = new LandmarkStore(sql, clock);
    const waits: number[] = [];
    const runner = new LandmarkLookupRunner(store, new LandmarkLookupAudit(sql, clock, () => `a${n++}`), clock, () => switches, () => cells, landmarks, async (ms) => {
      waits.push(ms);
      now += ms;
    });
    const rows = () => new SqlEgressAuditLog(sql, clock, () => 'x').recent(100);
    return { sql, store, runner, rows, waits, advance: (ms: number) => (now += ms), cells };
  };

  it('looks up each anchor cell once, 10 seconds apart, with only the decision and the rounded anchor', async () => {
    const calls: unknown[][] = [];
    const other = { latE4: 351_900, lonE4: 333_581 };
    const { store, runner, rows, waits, sql } = setup(
      async (...args) => {
        calls.push(args);
        return [{ ...UNI }];
      },
      [CELL, other, { ...CELL }],
    );
    expect(await runner.run()).toBe(2);
    expect(calls).toEqual([
      [{ kind: 'ALLOW', reason: 'ALLOWED' }, 351_702, 333_581],
      [{ kind: 'ALLOW', reason: 'ALLOWED' }, 351_900, 333_581],
    ]);
    expect(waits).toEqual([10_000]);
    expect(rows().map((r) => `${r.purpose}:${r.payloadClass}:${r.decision}`)).toEqual(['LANDMARK_LOOKUP:PLACE_ANCHOR:ALLOW', 'LANDMARK_LOOKUP:PLACE_ANCHOR:ALLOW']);
    expect(store.forCell(CELL)!.landmarks).toEqual([UNI]);
    expect(live(sql, 'PLACE_LANDMARKS')).toBe(2);
    // Answered cells are not asked again for 90 days, then refreshed in place.
    expect(await runner.run()).toBe(0);
    expect(calls).toHaveLength(2);
  });

  it('refreshes a cell after 90 days, replacing the old answer', async () => {
    let calls = 0;
    const { store, runner, advance, sql } = setup(async () => {
      calls++;
      return calls === 1 ? [{ ...UNI }] : [];
    });
    await runner.run();
    advance(89 * DAY);
    expect(await runner.run()).toBe(0);
    advance(2 * DAY);
    expect(await runner.run()).toBe(1);
    expect(store.forCell(CELL)!.landmarks).toEqual([]);
    expect(live(sql, 'PLACE_LANDMARKS')).toBe(1);
  });

  it('asks nothing while visit recording or Find key places is off', async () => {
    const calls: unknown[] = [];
    for (const switches of [
      { recording: false, keyPlacesOn: true },
      { recording: true, keyPlacesOn: false },
    ]) {
      const { runner, rows } = setup(async (...args) => calls.push(args), [CELL], switches);
      expect(await runner.run()).toBe(0);
      expect(rows()).toEqual([]);
    }
    expect(calls).toEqual([]);
  });

  it('stops at the daily limit of 10, audited', async () => {
    const cells = [...Array(12)].map((_, i) => ({ latE4: 351_000 + i * 100, lonE4: 333_581 }));
    let calls = 0;
    const { runner, rows } = setup(async () => {
      calls++;
      return [];
    }, cells);
    expect(await runner.run(12)).toBe(10);
    expect(calls).toBe(10);
    expect(rows()[0]).toMatchObject({ decision: 'DENY', reasonCode: 'DAILY_LIMIT' });
  });

  it('retries a failure on later runs, at most 3 times; a malformed answer counts as a failure', async () => {
    let calls = 0;
    const { store, runner, sql } = setup(async () => {
      calls++;
      if (calls === 1) throw new Error('offline');
      return 'not a list';
    });
    for (let i = 0; i < 5; i++) await runner.run();
    expect(calls).toBe(3);
    expect(store.failedAttempts(CELL)).toBe(3);
    expect(store.forCell(CELL)).toBeNull();
    expect(live(sql, 'PLACE_LANDMARKS')).toBe(3);
  });
});

describe('key places in personal memory', () => {
  const setup = () => {
    const sql = openLifeGraph(nodeSqlite());
    const zorbas = shop(sql, 'Zorbas', [9, 2], 351_702);
    const lab = shop(sql, 'Lab', [8, 3], 351_730);
    const visits = new VisitStore(sql, fixedClock(NOW));
    const store = new LandmarkStore(sql, fixedClock(NOW));
    for (const a of visits.anchors()) if (a.kind === 'anchor') store.record(a, { kind: 'found', landmarks: [UNI] });
    const read = () => readKeyPlaces(store, visits.pins().values(), new IntelligenceRepository(sql).snapshot());
    return { sql, zorbas, lab, visits, store, read };
  };

  it('links anchored places to a landmark near them and makes a key place of two', () => {
    const { zorbas, lab, read } = setup();
    const { keyPlaces, landmarkOf } = read();
    expect(landmarkOf).toEqual({ [zorbas]: UNI, [lab]: UNI });
    expect(keyPlaces).toHaveLength(1);
    expect(keyPlaces[0]).toMatchObject({ landmark: UNI, purchases: 4, lastPurchaseMillis: NOW - 2 * DAY + 5 * MIN, answer: null, ask: true });
    expect(keyPlaces[0]!.places.map((p) => p.name).sort()).toEqual(['Lab', 'Zorbas']);
    expect(keyPlaces[0]!.observationIds).toContain('wallet:Zorbas-0');
  });

  it('looks up and links a place from its one visit during an Apple Pay purchase (owner decision, 6 November 2026)', () => {
    const sql = openLifeGraph(nodeSqlite());
    // Two purchases during one long visit: no anchor, but one paid visit gives its position.
    const visits = new VisitStore(sql, fixedClock(NOW));
    const recorder = new PurchaseRecorder(sql, fixedClock(NOW));
    const arrival = NOW - 2 * DAY;
    visits.record({ arrival, departure: arrival + 4 * HOUR, latE4: 351_702, lonE4: 333_581, accuracyM: 78, receivedAt: arrival + 5 * HOUR });
    [10, 130].forEach((m, i) => {
      const p = validateWalletPurchase({ merchant: 'Zorbas', amount: '€4.20', receivedAtMillis: arrival + m * MIN });
      if (p.kind !== 'purchase') throw new Error(p.reason);
      recorder.recordWallet(`Zorbas-${i}`, p.value);
    });
    recorder.confirmPlace('ZORBAS', 'Zorbas');
    const zorbas = new IntelligenceRepository(sql).snapshot().find((e) => e.merchant.displayName === 'Zorbas')!.merchant.id;
    expect(visits.anchors()).toMatchObject([{ kind: 'unknown', reason: 'NOT_ENOUGH_PURCHASES' }]);
    const pins = [...visits.pins().values()];
    expect(pins).toMatchObject([{ merchantId: zorbas, latE4: 351_702, approximate: true }]);
    const store = new LandmarkStore(sql, fixedClock(NOW));
    store.record(pins[0]!, { kind: 'found', landmarks: [UNI] });
    const read = () => readKeyPlaces(store, visits.pins().values(), new IntelligenceRepository(sql).snapshot());
    expect(read().landmarkOf).toEqual({ [zorbas]: UNI });
    // Deleting the visit removes the position, and the link with it (guardrail 8).
    expect(visits.delete(visits.recent(1)[0]!.id)).toBe(true);
    expect(read().landmarkOf).toEqual({});
  });

  it('removes the key place at once when a purchase behind its anchor is deleted (guardrail 8)', () => {
    const { sql, zorbas, read } = setup();
    new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:Zorbas-0');
    const { keyPlaces, landmarkOf } = read();
    expect(keyPlaces).toEqual([]);
    expect(landmarkOf[zorbas]).toBeUndefined();
  });

  it('prunes the landmarks of cells no anchor uses; Delete key places deletes lookups and answers', () => {
    const { sql, visits, store, read } = setup();
    store.answer(read().keyPlaces[0]!, 'YES');
    new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:Zorbas-0');
    const cells = visits.anchors().flatMap((a) => (a.kind === 'anchor' ? [a] : []));
    expect(store.prune(cells)).toBe(1);
    expect(live(sql, 'PLACE_LANDMARKS')).toBe(1);
    expect(store.deleteLandmarks()).toBe(1);
    // The confirmation outlives its places, with none listed, until the person deletes it.
    expect(read().keyPlaces).toMatchObject([{ answer: 'YES', places: [] }]);
    expect(store.deleteKeyPlaces()).toBe(1);
    expect(read().keyPlaces).toEqual([]);
    expect(live(sql, 'KEY_PLACE_CONFIRMED')).toBe(0);
  });

  it('stores Yes, No and Not now as answers', () => {
    const { sql, store, read } = setup();
    const kp = () => read().keyPlaces[0]!;
    store.answer(kp(), 'NOT_NOW');
    expect(kp()).toMatchObject({ answer: null, ask: false });
    store.answer(kp(), 'YES');
    expect(kp()).toMatchObject({ answer: 'YES', ask: false });
    // The Not now stays, so its exchange stays in the chat; a Yes or No still decides.
    expect(live(sql, 'KEY_PLACE_HIDDEN')).toBe(1);
    store.answer(kp(), 'NO');
    expect(kp()).toMatchObject({ answer: 'NO', ask: false });
    expect(live(sql, 'KEY_PLACE_CONFIRMED') + live(sql, 'KEY_PLACE_DECLINED')).toBe(1);
  });

  it('forgets an answer like Not now: no fact remains, and OX asks again only after a newer purchase', () => {
    const { sql, read } = setup();
    // Forgotten two hours before NOW, so a purchase an hour before NOW is newer than the forgetting.
    const store = new LandmarkStore(sql, fixedClock(NOW - 2 * HOUR));
    store.answer(read().keyPlaces[0]!, 'YES');
    expect(store.forget(read().keyPlaces[0]!)).toBe(1);
    expect(read().keyPlaces[0]).toMatchObject({ answer: null, ask: false });
    expect(live(sql, 'KEY_PLACE_CONFIRMED') + live(sql, 'KEY_PLACE_DECLINED')).toBe(0);
    expect(live(sql, 'KEY_PLACE_HIDDEN')).toBe(1);
    const p = validateWalletPurchase({ merchant: 'Zorbas', amount: '€3.00', receivedAtMillis: NOW - HOUR });
    if (p.kind !== 'purchase') throw new Error(p.reason);
    new PurchaseRecorder(sql, fixedClock(NOW)).recordWallet('Zorbas-new', p.value);
    expect(read().keyPlaces[0]).toMatchObject({ answer: null, ask: true });
    // Delete key places removes the dismissal Forget this left, with the lookups.
    expect(store.deleteKeyPlaces()).toBe(3);
    expect(live(sql, 'KEY_PLACE_HIDDEN')).toBe(0);
    expect(read().keyPlaces).toEqual([]);
  });

  it('asks again after Not now once a linked place has a newer purchase', () => {
    const { sql, store, read } = setup();
    store.answer(read().keyPlaces[0]!, 'NOT_NOW');
    expect(read().keyPlaces[0]!.ask).toBe(false);
    const p = validateWalletPurchase({ merchant: 'Zorbas', amount: '€3.00', receivedAtMillis: NOW - HOUR });
    if (p.kind !== 'purchase') throw new Error(p.reason);
    new PurchaseRecorder(sql, fixedClock(NOW)).recordWallet('Zorbas-new', p.value);
    expect(read().keyPlaces[0]!.ask).toBe(true);
  });
});

describe('the fictional key place', () => {
  const sample = () => {
    const sql = openLifeGraph(nodeSqlite());
    loadCoffeeLabSample(sql);
    const store = new LandmarkStore(sql, fixedClock(SAMPLE_EVALUATED_AT));
    const read = () => sampleKeyPlaces(store, new IntelligenceRepository(sql).snapshot());
    return { sql, store, read };
  };

  it('asks about a made-up university near Coffee Lab, and answers are stored in the sample only', () => {
    const { sql, store, read } = sample();
    const [kp, ...rest] = read().keyPlaces;
    expect(rest).toEqual([]);
    expect(kp).toMatchObject({ landmark: SAMPLE_LANDMARK, places: [{ name: 'Coffee Lab' }], purchases: 8, answer: null, ask: true });
    store.answer(kp!, 'YES');
    store.answer(read().keyPlaces[0]!, 'NO');
    store.answer(read().keyPlaces[0]!, 'YES');
    expect(read().keyPlaces[0]!.answer).toBe('YES');
    expect(live(sql, 'KEY_PLACE_CONFIRMED')).toBe(1);
  });

  it('goes away when Coffee Lab falls below six purchases', () => {
    const { sql, read } = sample();
    const observations = new ObservationRepository(sql, fixedClock(SAMPLE_EVALUATED_AT));
    for (const i of [1, 2, 3]) observations.delete(`sample:coffee-lab-weekly-v1:txn-00${i}`);
    new HabitRecomputation(sql, fixedClock(SAMPLE_EVALUATED_AT)).recomputePending();
    expect(read().keyPlaces).toEqual([]);
    expect(read().landmarkOf).not.toEqual({});
  });

  it('changes no lead summary when confirmed (section 9)', () => {
    const { sql, store, read } = sample();
    const partner = { id: 'demo-coffee-lab', merchantId: 'merchant-01', displayName: 'Coffee Lab', purpose: 'Offers', demo: true };
    const before = new IntelligenceRepository(sql).snapshot();
    const lead = matchLead(before[0]!, partner, true);
    expect(lead).not.toBeNull();
    store.answer(read().keyPlaces[0]!, 'YES');
    const after = new IntelligenceRepository(sql).snapshot();
    expect(after).toEqual(before);
    expect(matchLead(after[0]!, partner, true)).toEqual(lead);
    expect(JSON.stringify(lead)).not.toContain(SAMPLE_LANDMARK.name);
  });
});
