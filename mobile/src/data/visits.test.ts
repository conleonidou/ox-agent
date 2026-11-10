import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import type { VisitInput } from '../core/visits';
import { IntelligenceRepository, ObservationRepository } from './repositories';
import { PurchaseRecorder } from './purchases';
import { openLifeGraph } from './schema';
import { VisitStore } from './visits';
import { validateWalletPurchase } from '../core/transactions/wallet';

const MIN = 60_000;
const DAY = 86_400_000;
const NOW = Date.parse('2026-11-02T12:00:00Z');

const visit = (arrival: number, change: Partial<VisitInput> = {}): VisitInput => ({
  arrival,
  departure: arrival + 20 * MIN,
  latE4: 351_702,
  lonE4: 333_581,
  accuracyM: 30,
  receivedAt: arrival + 25 * MIN,
  ...change,
});

const setup = () => {
  const sql = openLifeGraph(nodeSqlite());
  return { sql, store: new VisitStore(sql, fixedClock(NOW)) };
};

describe('VisitStore', () => {
  it('stores a valid visit once, even when iOS delivers it again', () => {
    const { store } = setup();
    expect(store.record(visit(NOW - DAY))).toBe('STORED');
    expect(store.record(visit(NOW - DAY))).toBe('ALREADY_STORED');
    expect(store.record(visit(NOW - DAY, { accuracyM: 45 }))).toBe('ALREADY_STORED');
    expect(store.count()).toBe(1);
    expect(store.lastVisitMillis()).toBe(NOW - DAY);
  });

  it('does not store a visit the core rejects', () => {
    const { store } = setup();
    expect(store.record(visit(NOW - DAY, { accuracyM: 500 }))).toBe('INACCURATE');
    expect(store.record(visit(NOW - DAY, { departure: NOW - DAY + MIN }))).toBe('TOO_SHORT');
    expect(store.count()).toBe(0);
  });

  it('never recreates a visit the person deleted', () => {
    const { store } = setup();
    store.record(visit(NOW - DAY));
    expect(store.deleteAll()).toBe(1);
    expect(store.record(visit(NOW - DAY))).toBe('DELETED');
    expect(store.count()).toBe(0);
  });

  it('keeps no position once deleted', () => {
    const { sql, store } = setup();
    store.record(visit(NOW - DAY));
    store.deleteAll();
    const rows = sql.all<{ sourceType: string; normalizedPayloadJson: string }>('SELECT sourceType, normalizedPayloadJson FROM observations');
    expect(rows).toEqual([{ sourceType: 'DELETED', normalizedPayloadJson: '{}' }]);
  });

  it('deletes visits older than a year and keeps newer ones', () => {
    const { store } = setup();
    store.record(visit(NOW - 365 * DAY - MIN));
    store.record(visit(NOW - 365 * DAY + MIN));
    expect(store.prune()).toBe(1);
    expect(store.count()).toBe(1);
  });

  it('leaves purchases, places and routines untouched', () => {
    const { sql, store } = setup();
    const recorder = new PurchaseRecorder(sql, fixedClock(NOW));
    for (let i = 0; i < 5; i++) {
      const p = validateWalletPurchase({ merchant: 'Coffee Lab', amount: '€4.20', receivedAtMillis: NOW - (5 - i) * 7 * DAY });
      if (p.kind !== 'purchase') throw new Error(p.reason);
      recorder.recordWallet(`p-${i}`, p.value);
    }
    recorder.confirmPlace('COFFEE LAB', 'Coffee Lab');
    const before = new IntelligenceRepository(sql).snapshot();
    const progress = recorder.progress();
    store.record(visit(NOW - DAY));
    expect(new IntelligenceRepository(sql).snapshot()).toEqual(before);
    expect(recorder.progress()).toEqual(progress);
    store.deleteAll();
    expect(new IntelligenceRepository(sql).snapshot()).toEqual(before);
  });

  it('lists the newest visits first and deletes one', () => {
    const { store } = setup();
    store.record(visit(NOW - 2 * DAY));
    store.record(visit(NOW - DAY, { lat: 35.170_213_7, lon: 33.358_08 }));
    const [newest, oldest] = store.recent(20);
    expect(newest).toMatchObject({ arrival: NOW - DAY, departure: NOW - DAY + 20 * MIN, accuracyM: 30 });
    expect(oldest!.arrival).toBe(NOW - 2 * DAY);
    expect(store.recent(1)).toHaveLength(1);
    expect(store.delete(newest!.id)).toBe(true);
    expect(store.delete(newest!.id)).toBe(false);
    expect(store.recent(20).map((v) => v.arrival)).toEqual([NOW - 2 * DAY]);
    expect(store.record(visit(NOW - DAY, { lat: 35.170_213_7, lon: 33.358_08 }))).toBe('DELETED');
  });

  describe('shops near a visit', () => {
    const exact = { lat: 35.170_213_7, lon: 33.358_08 };
    const shop = { name: 'Alphamega', category: 'MKPOICategoryFoodMarket', distanceM: 12 };

    it('looks up only full-precision visits, newest first, until answered', () => {
      const { store } = setup();
      store.record(visit(NOW - 3 * DAY));
      store.record(visit(NOW - 2 * DAY, exact));
      store.record(visit(NOW - DAY, { ...exact, latE4: 351_703, lat: 35.170_31 }));
      const first = store.pendingLookup(new Set())!;
      expect(first).toMatchObject({ arrival: NOW - DAY, lat: 35.170_31, lon: 33.358_08, latE4: 351_703, accuracyM: 30 });
      expect(store.pendingLookup(new Set([first.id]))!.arrival).toBe(NOW - 2 * DAY);
      expect(store.recordPlaces(first, { kind: 'found', candidates: [shop] })).toBe(true);
      expect(store.recordPlaces(first, { kind: 'found', candidates: [] })).toBe(false);
      expect(store.pendingLookup(new Set())!.arrival).toBe(NOW - 2 * DAY);
      expect(store.recent(1)[0]!.places).toEqual([shop]);
      expect(store.recent(3)[2]!.places).toBeNull();
    });

    it('stops after 3 failed attempts', () => {
      const { store } = setup();
      store.record(visit(NOW - DAY, exact));
      for (let attempt = 1; attempt <= 3; attempt++) {
        const pending = store.pendingLookup(new Set())!;
        expect(store.failedAttempts(pending.id)).toBe(attempt - 1);
        store.recordPlaces(pending, { kind: 'failed', attempt });
      }
      expect(store.pendingLookup(new Set())).toBeNull();
      expect(store.recent(1)[0]!.places).toBeNull();
    });

    it('reuses an answer for the same cell for 30 days', () => {
      const { sql, store } = setup();
      store.record(visit(NOW - DAY, exact));
      store.recordPlaces(store.pendingLookup(new Set())!, { kind: 'found', candidates: [shop] });
      expect(store.cachedPlaces(351_702, 333_581)).toEqual([shop]);
      expect(store.cachedPlaces(351_703, 333_581)).toBeNull();
      expect(new VisitStore(sql, fixedClock(NOW + 31 * DAY)).cachedPlaces(351_702, 333_581)).toBeNull();
    });

    it('deletes the shops with their visit, one or all', () => {
      const { sql, store } = setup();
      const live = () => sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM observations WHERE deletedAt IS NULL AND sourceType = 'VISIT_PLACES'")!.n;
      store.record(visit(NOW - 2 * DAY, exact));
      store.record(visit(NOW - DAY, exact));
      for (const v of store.recent(2)) store.recordPlaces({ ...store.pendingLookup(new Set())!, id: v.id }, { kind: 'found', candidates: [shop] });
      expect(live()).toBe(2);
      expect(store.delete(store.recent(1)[0]!.id)).toBe(true);
      expect(live()).toBe(1);
      store.deleteAll();
      expect(live()).toBe(0);
      expect(store.cachedPlaces(351_702, 333_581)).toBeNull();
    });

    it('names the shop an Apple Pay purchase during the visit confirms, until the purchase is deleted', () => {
      const { sql, store } = setup();
      store.record(visit(NOW - DAY, exact));
      store.recordPlaces(store.pendingLookup(new Set())!, {
        kind: 'found',
        candidates: [{ name: 'Starbucks', category: 'MKPOICategoryCafe', distanceM: 8 }, shop],
      });
      expect(store.recent(1)[0]!.shop).toBeNull();
      const recorder = new PurchaseRecorder(sql, fixedClock(NOW));
      const p = validateWalletPurchase({ merchant: 'ALPHAMEGA ACROPOLIS', amount: '€12.40', receivedAtMillis: NOW - DAY + 15 * MIN });
      if (p.kind !== 'purchase') throw new Error(p.reason);
      recorder.recordWallet('during', p.value);
      expect(store.recent(1)[0]!.shop).toEqual(shop);
      new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:during');
      expect(store.recent(1)[0]!.shop).toBeNull();
    });
  });

  describe('visits at a place', () => {
    /** Coffee Lab purchases 5 minutes into visits on the given days ago; confirmed so they resolve. */
    const coffee = (sql: ReturnType<typeof setup>['sql'], daysAgo: number[]) => {
      const recorder = new PurchaseRecorder(sql, fixedClock(NOW));
      daysAgo.forEach((d, i) => {
        const p = validateWalletPurchase({ merchant: 'Coffee Lab', amount: '€4.20', receivedAtMillis: NOW - d * DAY + 5 * MIN });
        if (p.kind !== 'purchase') throw new Error(p.reason);
        recorder.recordWallet(`c-${i}`, p.value);
      });
      recorder.confirmPlace('COFFEE LAB', 'Coffee Lab');
      return new IntelligenceRepository(sql).snapshot().find((e) => e.merchant.displayName === 'Coffee Lab')!.merchant.id;
    };

    it('anchors a place after two Apple Pay purchases during visits, until one is deleted', () => {
      const { sql, store } = setup();
      store.record(visit(NOW - 9 * DAY));
      store.record(visit(NOW - 2 * DAY, { latE4: 351_705 }));
      store.record(visit(NOW - DAY, { latE4: 351_703 }));
      const id = coffee(sql, [9, 2]);
      expect(store.atPlaces().get(id)).toMatchObject({ seen30d: 3, paid30d: 2, lastVisitMillis: NOW - DAY });
      expect(store.atPlaces().get(id)!.visits.map((v) => v.paid)).toEqual([false, true, true]);
      new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:c-0');
      expect(store.atPlaces().has(id)).toBe(false);
    });

    it('pins a place approximately after one Apple Pay purchase during a visit, until it is deleted', () => {
      const { sql, store } = setup();
      store.record(visit(NOW - 9 * DAY));
      store.record(visit(NOW - 2 * DAY, { latE4: 351_705 }));
      const id = coffee(sql, [9]);
      expect(store.pins().get(id)).toMatchObject({ approximate: true, visitArrival: NOW - 9 * DAY });
      expect(store.atPlaces().has(id)).toBe(false);
      new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:c-0');
      expect(store.pins().size).toBe(0);
    });

    it('gives each place its paid visits and the shops near them, for its evidence pack', () => {
      const { sql, store } = setup();
      store.record(visit(NOW - 9 * DAY, { lat: 35.170_213_7, lon: 33.358_08 }));
      store.record(visit(NOW - 2 * DAY, { latE4: 361_705 }));
      store.recordPlaces(store.pendingLookup(new Set())!, { kind: 'found', candidates: [{ name: 'BoomToys', category: 'store', distanceM: 25 }] });
      const id = coffee(sql, [9]);
      const [paid, ...rest] = store.paidVisits().get(id)!;
      expect(rest).toEqual([]);
      expect(paid).toMatchObject({ arrival: NOW - 9 * DAY, departure: NOW - 9 * DAY + 20 * MIN, nearby: [{ name: 'BoomToys', category: 'store', distanceM: 25 }] });
      expect(paid!.nearbyObservationId).not.toBeNull();
      new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:c-0');
      expect(store.paidVisits().has(id)).toBe(false);
    });

    it('deletes old visits near no place and made during no purchase', () => {
      const { sql, store } = setup();
      store.record(visit(NOW - 40 * DAY));
      store.record(visit(NOW - 35 * DAY));
      store.record(visit(NOW - 31 * DAY, { latE4: 361_702 }));
      store.record(visit(NOW - 33 * DAY, { latE4: 371_702 }));
      store.record(visit(NOW - 29 * DAY, { latE4: 381_702 }));
      coffee(sql, [40, 35]);
      // A purchase OX could not resolve still keeps the visit it was made during.
      const p = validateWalletPurchase({ merchant: 'Somewhere New', amount: '€2.00', receivedAtMillis: NOW - 33 * DAY + 5 * MIN });
      if (p.kind !== 'purchase') throw new Error(p.reason);
      new PurchaseRecorder(sql, fixedClock(NOW)).recordWallet('new', p.value);
      expect(store.pruneUnmatched()).toBe(1);
      expect(store.count()).toBe(4);
      expect(store.pruneUnmatched()).toBe(0);
    });

    it('explains why a place is not on the map, and follows deletion', () => {
      const { sql, store } = setup();
      const on = { knownSince: NOW - 60 * DAY, periods: [{ from: NOW - 60 * DAY, to: null }] };
      const id = coffee(sql, [9]);
      expect(store.mapGaps(on).get(id)?.reason).toBe('NO_STOP');
      expect(store.mapGaps({ knownSince: NOW - 60 * DAY, periods: [] }).get(id)?.reason).toBe('RECORDING_OFF');
      // iOS reported a 2-minute stop at the purchase, which OX rejected.
      store.record(visit(NOW - 9 * DAY + 4 * MIN, { departure: NOW - 9 * DAY + 6 * MIN, receivedAt: NOW - 9 * DAY + 7 * MIN }));
      expect(store.mapGaps(on).get(id)).toMatchObject({ reason: 'TOO_SHORT', line: 'This stop was too short to record.' });
      store.deleteAll();
      expect(store.mapGaps(on).get(id)?.reason).toBe('NO_STOP');
      // A visit during the purchase pins it: no line.
      store.record(visit(NOW - 9 * DAY + MIN, { latE4: 351_710 }));
      expect(store.mapGaps(on).has(id)).toBe(false);
    });
  });

  describe('rejected stops', () => {
    const short = (arrival: number) => visit(arrival, { departure: arrival + 2 * MIN, receivedAt: arrival + 5 * MIN });

    it('keeps a too-short or too-rough stop once, as its times and reason only', () => {
      const { sql, store } = setup();
      expect(store.record(short(NOW - DAY))).toBe('TOO_SHORT');
      expect(store.record(short(NOW - DAY))).toBe('TOO_SHORT');
      expect(store.record(visit(NOW - 2 * DAY, { accuracyM: 500 }))).toBe('INACCURATE');
      expect(store.record(visit(NOW - 3 * DAY, { departure: NOW - 2 * DAY, receivedAt: NOW - 2 * DAY }))).toBe('TOO_LONG');
      expect(store.count()).toBe(0);
      expect(store.rejectedStops()).toEqual([
        { id: expect.any(String), arrival: NOW - 2 * DAY, departure: NOW - 2 * DAY + 20 * MIN, reason: 'INACCURATE' },
        { id: expect.any(String), arrival: NOW - DAY, departure: NOW - DAY + 2 * MIN, reason: 'TOO_SHORT' },
      ]);
      const payloads = sql.all<{ json: string }>("SELECT normalizedPayloadJson AS json FROM observations WHERE sourceType = 'VISIT_REJECTED'").map((r) => r.json);
      expect(payloads).toHaveLength(2);
      for (const json of payloads) expect(Object.keys(JSON.parse(json)).sort()).toEqual(['arrival', 'departure', 'reason', 'type']);
    });

    it('deletes them after 30 days', () => {
      const { store } = setup();
      store.record(short(NOW - 30 * DAY - MIN));
      store.record(short(NOW - 30 * DAY + MIN));
      expect(store.pruneRejected()).toBe(1);
      expect(store.rejectedStops().map((r) => r.arrival)).toEqual([NOW - 30 * DAY + MIN]);
    });

    it('are deleted by Delete all visits, leaving nothing behind (guardrail 8)', () => {
      const { sql, store } = setup();
      store.record(short(NOW - DAY));
      store.record(visit(NOW - 2 * DAY));
      expect(store.deleteAll()).toBe(1);
      expect(store.rejectedStops()).toEqual([]);
      const rows = sql.all<{ sourceType: string; normalizedPayloadJson: string }>('SELECT sourceType, normalizedPayloadJson FROM observations');
      expect(rows).toEqual([
        { sourceType: 'DELETED', normalizedPayloadJson: '{}' },
        { sourceType: 'DELETED', normalizedPayloadJson: '{}' },
      ]);
    });
  });
});
