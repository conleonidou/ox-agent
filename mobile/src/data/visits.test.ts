import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import type { VisitInput } from '../core/visits';
import { IntelligenceRepository } from './repositories';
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
});
