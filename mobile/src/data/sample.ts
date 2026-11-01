import { loadCatalog, resolveMerchant } from '../core/merchants';
import { fixedClock } from '../core/time';
import { HabitRecomputation, MerchantEventRepository, MerchantRepository, ObservationRepository } from './repositories';
import type { Sql } from './sql';

/**
 * The fictional Coffee Lab sample (Kotlin benchmark fixture coffee-lab-weekly-v1): eight weekly
 * purchases from 2 January to 20 February 2026, evaluated on 27 March 2026, when the routine has
 * lapsed. It is loaded only into the separate sample store, never into personal memory, and is
 * idempotent: loading again changes nothing, and never restores a purchase the user removed.
 */
export const SAMPLE_ID = 'coffee-lab-weekly-v1';
export const SAMPLE_EVALUATED_AT = Date.parse('2026-03-27T08:00:00Z');

const FIRST_PURCHASE = Date.parse('2026-01-02T08:00:00Z');
const WEEK_MS = 7 * 86_400_000;
const DESCRIPTOR = 'COFFEE LAB NIC';
const SOURCE_PACKAGE = 'com.example.bank.alpha';
/** What the Kotlin notification parser extracts from the fixture's "EUR 4.20 at COFFEE LAB NIC" text. */
const EXTRACTION_CONFIDENCE = 0.98;

const CATALOG = loadCatalog([
  { id: 'merchant-01', name: 'Coffee Lab', category: 'CAFE', aliases: ['Coffee Lab', 'COFFEE LAB NIC', 'CoffeeLab*LEDRA'] },
]);

export function loadCoffeeLabSample(sql: Sql): void {
  const clock = fixedClock(SAMPLE_EVALUATED_AT);
  sql.atomic(() => {
    const merchants = new MerchantRepository(sql);
    const [coffee] = CATALOG.merchants;
    if (merchants.find(coffee!.id) === null) merchants.save(coffee!);
    CATALOG.aliases.forEach((alias) => merchants.addAlias(alias));

    const resolution = resolveMerchant(DESCRIPTOR, { category: 'CAFE' }, merchants.snapshot());
    if (resolution.status !== 'RESOLVED' || resolution.merchant === null) throw new Error('Sample merchant needs review');
    const merchant = resolution.merchant;

    const observations = new ObservationRepository(sql, clock);
    const events = new MerchantEventRepository(sql, clock);
    const existing = new Set(events.history(merchant.id, FIRST_PURCHASE).map((e) => e.id));
    for (let i = 0; i < 8; i++) {
      const occurredAtMillis = FIRST_PURCHASE + i * WEEK_MS;
      const observationId = `sample:${SAMPLE_ID}:txn-00${i + 1}`;
      // A purchase the user removed ("Not my purchase") stays removed: deletion is never undone by reloading.
      if (sql.get<{ id: string }>('SELECT id FROM observations WHERE id = ? AND deletedAt IS NOT NULL', observationId)) continue;
      observations.ingest({
        id: observationId,
        source: 'SYNTHETIC',
        occurredAtMillis,
        sourcePackage: SOURCE_PACKAGE,
        normalized: { type: 'TRANSACTION', merchant_descriptor: DESCRIPTOR, amount_minor: '420', currency: 'EUR' },
        confidence: EXTRACTION_CONFIDENCE,
        sensitivity: 'PERSONAL',
      });
      const eventId = `event:${observationId}`;
      if (!existing.has(eventId)) {
        events.record({
          id: eventId,
          merchantId: merchant.id,
          occurredAtMillis,
          eventType: 'PURCHASE_AT_MERCHANT',
          amountMinor: 420,
          currency: 'EUR',
          confidence: Math.min(EXTRACTION_CONFIDENCE, resolution.confidence),
          observationIds: [observationId],
        });
      }
    }
    new HabitRecomputation(sql, clock).recomputeAll();
  });
}
