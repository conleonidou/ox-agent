import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import { validateMessagePurchase } from '../core/transactions/message';
import { validateWalletPurchase, type WalletPurchase } from '../core/transactions/wallet';
import { PurchaseRecorder } from './purchases';
import { IntelligenceRepository, ObservationRepository } from './repositories';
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
});
