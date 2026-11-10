import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import { validateMessagePurchase } from '../core/transactions/message';
import { validateWalletPurchase, type WalletPurchase } from '../core/transactions/wallet';
import { PurchaseRecorder } from './purchases';
import { HabitRecomputation, IntelligenceRepository, ObservationRepository } from './repositories';
import { openLifeGraph } from './schema';

const DAY = 86_400_000;
const START = Date.parse('2026-09-04T08:00:00Z');
const NOW = START + 8 * 7 * DAY;

function wallet(merchant: string, amount: string, at: number): WalletPurchase {
  const result = validateWalletPurchase({ merchant, amount, receivedAtMillis: at });
  if (result.kind !== 'purchase') throw new Error(result.reason);
  return result.value;
}

describe('PurchaseRecorder', () => {
  const setup = () => {
    const sql = openLifeGraph(nodeSqlite());
    return { sql, recorder: new PurchaseRecorder(sql, fixedClock(NOW)) };
  };

  it('holds a new place for review, then builds the routine from all its purchases once confirmed', () => {
    const { sql, recorder } = setup();
    for (let i = 0; i < 6; i++) {
      expect(recorder.recordWallet(`inv-${i}`, wallet(i % 2 ? 'Coffee  Lab' : 'COFFEE LAB', '€4.20', START + i * 7 * DAY))).toBe('NEEDS_REVIEW');
    }
    expect(new IntelligenceRepository(sql).snapshot()).toEqual([]);
    expect(recorder.newPlaces()).toEqual([
      { normalizedName: 'COFFEE LAB', displayName: 'COFFEE LAB', purchases: 6, lastSeenMillis: START + 5 * 7 * DAY },
    ]);

    expect(recorder.progress()).toMatchObject({ purchases: 6, lastPurchaseMillis: START + 5 * 7 * DAY, learning: [], routineAfter: 4 });

    const merchantId = recorder.confirmPlace('COFFEE LAB', 'Coffee Lab');
    expect(recorder.newPlaces()).toEqual([]);
    const [entry, ...rest] = new IntelligenceRepository(sql).snapshot();
    expect(rest).toEqual([]);
    expect(entry!.merchant).toMatchObject({ id: merchantId, displayName: 'Coffee Lab', userConfirmed: true });
    expect(entry!.events).toHaveLength(6);
    expect(entry!.relationship.observationIds).toHaveLength(6);

    // Later purchases resolve through the confirmed alias without asking again.
    expect(recorder.recordWallet('inv-6', wallet('Coffee Lab', '4,20 €', START + 6 * 7 * DAY))).toBe('RECORDED');
    expect(new IntelligenceRepository(sql).snapshot()[0]!.events).toHaveLength(7);
    // Confirming again is harmless.
    expect(recorder.confirmPlace('COFFEE LAB', 'Coffee Lab')).toBe(merchantId);
    expect(new IntelligenceRepository(sql).snapshot()[0]!.events).toHaveLength(7);
  });

  it('is idempotent per invocation and never recreates a deleted purchase', () => {
    const { sql, recorder } = setup();
    const purchase = wallet('Corner Shop', '€2.00', START);
    recorder.recordWallet('inv-1', purchase);
    recorder.recordWallet('inv-1', purchase);
    expect(recorder.newPlaces()[0]!.purchases).toBe(1);
    new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:inv-1');
    expect(recorder.recordWallet('inv-1', purchase)).toBe('DELETED');
    expect(recorder.newPlaces()).toEqual([]);
  });

  it('deletes the purchases of a dismissed place', () => {
    const { sql, recorder } = setup();
    recorder.recordWallet('inv-1', wallet('Parking Meter', '€1.00', START));
    recorder.recordWallet('inv-2', wallet('Bakery', '€3.00', START + DAY));
    recorder.confirmPlace('BAKERY', 'Bakery');
    expect(recorder.progress().learning).toEqual([{ merchantId: expect.stringMatching(/^merchant:/), name: 'Bakery', purchases: 1 }]);
    recorder.dismissPlace('PARKING METER');
    expect(recorder.newPlaces()).toEqual([]);
    expect(sql.all("SELECT id FROM observations WHERE deletedAt IS NULL")).toEqual([{ id: 'wallet:inv-2' }]);
  });

  it('hides a dismissed place, keeping its purchases, until a newer purchase there', () => {
    const { sql, recorder } = setup();
    recorder.recordWallet('inv-1', wallet('Zerovending Ltd', '€1.50', START));
    recorder.recordWallet('inv-2', wallet('Zerovending Ltd', '€1.50', START + DAY));
    recorder.hidePlace('ZEROVENDING LTD');
    recorder.hidePlace('ZEROVENDING LTD');
    expect(recorder.newPlaces()).toEqual([]);
    expect(recorder.progress().purchases).toBe(2);
    expect(sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM observations WHERE sourceType = 'PLACE_HIDDEN'")!.n).toBe(1);

    recorder.recordWallet('inv-3', wallet('Zerovending Ltd', '€1.50', START + 2 * DAY));
    expect(recorder.newPlaces()).toEqual([
      { normalizedName: 'ZEROVENDING LTD', displayName: 'Zerovending Ltd', purchases: 3, lastSeenMillis: START + 2 * DAY },
    ]);
  });

  it('leaves no dismissal behind once the place is confirmed or deleted', () => {
    const { sql, recorder } = setup();
    const hidden = () => sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM observations WHERE deletedAt IS NULL AND sourceType = 'PLACE_HIDDEN'")!.n;
    recorder.recordWallet('inv-1', wallet('Kiosk', '€1.00', START));
    recorder.recordWallet('inv-2', wallet('Bakery', '€3.00', START));
    recorder.hidePlace('KIOSK');
    recorder.hidePlace('BAKERY');
    expect(hidden()).toBe(2);
    recorder.dismissPlace('KIOSK');
    recorder.confirmPlace('BAKERY', 'Bakery');
    expect(hidden()).toBe(0);
    expect(recorder.newPlaces()).toEqual([]);
  });

  it('does nothing when dismissing a place without purchases', () => {
    const { sql, recorder } = setup();
    recorder.hidePlace('NOWHERE');
    expect(sql.all('SELECT id FROM observations')).toEqual([]);
  });

  it('records a validated bank-message purchase like Apple Pay, under its own source and confidence', () => {
    const { sql, recorder } = setup();
    for (let i = 0; i < 4; i++) recorder.recordWallet(`inv-${i}`, wallet('Coffee Lab', '€4.20', START + i * 7 * DAY));
    recorder.confirmPlace('COFFEE LAB', 'Coffee Lab');
    const text = 'Card ending 1234 used for EUR 4.20 at Coffee Lab.';
    const read = validateMessagePurchase(text, { isPurchase: true, merchant: 'Coffee Lab', amount: '4.20', currency: 'EUR' }, START + 4 * 7 * DAY);
    if (read.kind !== 'purchase') throw new Error(read.reason);
    expect(recorder.recordMessage('msg-1', read.value)).toBe('RECORDED');
    expect(sql.get("SELECT sourceType, confidence FROM observations WHERE id = 'message:msg-1'")).toEqual({ sourceType: 'BANK_MESSAGE', confidence: 0.85 });
    expect(new IntelligenceRepository(sql).snapshot()[0]!.events).toHaveLength(5);
    expect(recorder.progress().purchases).toBe(5);
  });
  it('merges a place into the same place under another name, and later purchases follow', () => {
    const { sql, recorder } = setup();
    for (let i = 0; i < 2; i++) recorder.recordWallet(`a-${i}`, wallet('Kypros Savvides Pharmacy', '€15.45', START + i * 7 * DAY));
    for (let i = 0; i < 2; i++) recorder.recordWallet(`b-${i}`, wallet('Savvidis Cyprus Pharmacy', '€9.00', START + (i + 2) * 7 * DAY));
    const from = recorder.confirmPlace('KYPROS SAVVIDES PHARMACY', 'Kypros Savvides Pharmacy');
    const into = recorder.confirmPlace('SAVVIDIS CYPRUS PHARMACY', 'Savvidis Cyprus Pharmacy');

    recorder.mergePlace(from, into);
    const entries = new IntelligenceRepository(sql).snapshot();
    expect(entries.map((e) => e.merchant.id)).toEqual([into]);
    expect(entries[0]!.events).toHaveLength(4);
    expect(entries[0]!.relationship.observationIds).toHaveLength(4);
    expect(sql.get('SELECT COUNT(*) AS n FROM derived_records WHERE merchantId = ?', from)).toEqual({ n: 0 });
    expect(sql.get('SELECT merchantId, userConfirmed FROM merchant_aliases WHERE normalizedAlias = ?', 'KYPROS SAVVIDES PHARMACY')).toEqual({ merchantId: into, userConfirmed: 1 });

    // A later purchase under the old name goes to the kept place, and nothing waits for review.
    expect(recorder.recordWallet('a-9', wallet('KYPROS SAVVIDES PHARMACY', '€3.00', START + 5 * 7 * DAY))).toBe('RECORDED');
    expect(new IntelligenceRepository(sql).snapshot()[0]!.events).toHaveLength(5);
    expect(recorder.newPlaces()).toEqual([]);

    // Deleting a moved purchase still propagates.
    new ObservationRepository(sql, fixedClock(NOW)).delete('wallet:a-0');
    new HabitRecomputation(sql, fixedClock(NOW)).recomputePending();
    expect(new IntelligenceRepository(sql).snapshot()[0]!.events).toHaveLength(4);
  });

  it('refuses to merge a place into itself or an unknown place, and writes nothing', () => {
    const { sql, recorder } = setup();
    recorder.recordWallet('a-0', wallet('Bakery', '€2.00', START));
    const id = recorder.confirmPlace('BAKERY', 'Bakery');
    expect(() => recorder.mergePlace(id, id)).toThrow();
    expect(() => recorder.mergePlace(id, 'merchant:missing')).toThrow();
    expect(new IntelligenceRepository(sql).snapshot()[0]!.events).toHaveLength(1);
  });

  it('reads the facts guided setup needs: Apple Pay times, first purchases and confirmed places', () => {
    const { recorder } = setup();
    expect(recorder.setupFacts()).toEqual({ applePayTimes: [], firstApplePay: null, purchases: 0, firstPurchase: null, confirmedPlaces: 0 });
    recorder.recordWallet('b', wallet('Village Bakery', '€2.10', START + DAY));
    recorder.recordWallet('a', wallet('Coral - Ps54', '€20.00', START));
    const facts = recorder.setupFacts();
    expect(facts).toMatchObject({ applePayTimes: [START, START + DAY], purchases: 2, confirmedPlaces: 0 });
    expect(facts.firstApplePay).toEqual({ merchant: 'Coral - Ps54', amountMinor: 2000, currency: 'EUR', atMillis: START });
    recorder.confirmPlace('CORNER BAKERY', 'Village Bakery');
    expect(recorder.setupFacts().confirmedPlaces).toBe(1);
  });
});
