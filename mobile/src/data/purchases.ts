import { DEFAULT_HABIT_POLICY } from '../core/habits';
import { nameUuid } from '../core/ids';
import { normalizeMerchant, resolveMerchant } from '../core/merchants';
import type { Clock } from '../core/time';
import type { WalletPurchase } from '../core/transactions/wallet';
import { decodeInstant, decodePayload } from './codec';
import { HabitRecomputation, MerchantEventRepository, MerchantRepository, ObservationRepository } from './repositories';
import type { Sql } from './sql';

/**
 * Turns validated purchases into Life Graph records (the iOS counterpart of Kotlin RoomPurchaseSink).
 * A purchase resolves to a merchant only through the deterministic resolver. A name never seen
 * before stays a "new place" until the user confirms it once; confirming creates the merchant with a
 * user-confirmed alias, so its earlier and later purchases resolve with full confidence.
 */

export type RecordOutcome = 'RECORDED' | 'NEEDS_REVIEW' | 'DELETED';

/** A merchant name with purchases that no merchant explains yet. */
export type NewPlace = Readonly<{ normalizedName: string; displayName: string; purchases: number; lastSeenMillis: number }>;

/** What the "Building your memory" card shows; counted locally from personal memory. */
export type MemoryProgress = Readonly<{
  /** Apple Pay and bank-message purchases recorded (live observations). */
  purchases: number;
  lastPurchaseMillis: number | null;
  newPlaces: NewPlace[];
  /** Confirmed merchants without a learned routine yet, with their purchase counts. */
  learning: readonly Readonly<{ merchantId: string; name: string; purchases: number }>[];
  /** Purchases at one place before a routine can be learned. */
  routineAfter: number;
}>;

type ObservationRow = { id: string; occurredAt: string; normalizedPayloadJson: string; confidence: number; deletedAt: string | null };

export class PurchaseRecorder {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {}

  /** Idempotent per `invocationId`; a purchase the user deleted is never recreated. */
  recordWallet(invocationId: string, purchase: WalletPurchase): RecordOutcome {
    return this.record(`wallet:${invocationId}`, 'WALLET_SHORTCUT', purchase);
  }

  /** A purchase the model read in a bank text message and the core validated; same rules as Apple Pay. */
  recordMessage(invocationId: string, purchase: WalletPurchase): RecordOutcome {
    return this.record(`message:${invocationId}`, 'BANK_MESSAGE', purchase);
  }

  private record(id: string, source: 'WALLET_SHORTCUT' | 'BANK_MESSAGE', purchase: WalletPurchase): RecordOutcome {
    return this.sql.atomic(() => {
      const old = this.sql.get<ObservationRow>('SELECT * FROM observations WHERE id = ?', id);
      if (old?.deletedAt != null) return 'DELETED';
      new ObservationRepository(this.sql, this.clock).ingest({
        id,
        source,
        occurredAtMillis: purchase.occurredAtMillis,
        sourcePackage: null,
        normalized: {
          type: 'TRANSACTION',
          merchant_descriptor: purchase.descriptor,
          amount_minor: String(purchase.amountMinor),
          currency: purchase.currency,
        },
        confidence: purchase.confidence,
        sensitivity: 'PERSONAL',
      });
      const resolved = resolveMerchant(purchase.descriptor, {}, new MerchantRepository(this.sql).snapshot());
      if (resolved.status !== 'RESOLVED' || resolved.merchant === null) return 'NEEDS_REVIEW';
      this.recordEvent(id, resolved.merchant.id, Math.min(purchase.confidence, resolved.confidence));
      new HabitRecomputation(this.sql, this.clock).recompute(resolved.merchant.id);
      return 'RECORDED';
    });
  }

  progress(): MemoryProgress {
    const totals = this.sql.get<{ n: number; last: string | null }>(
      "SELECT COUNT(*) AS n, MAX(occurredAt) AS last FROM observations WHERE deletedAt IS NULL AND sourceType IN ('WALLET_SHORTCUT', 'BANK_MESSAGE')",
    )!;
    const learning = this.sql.all<{ merchantId: string; name: string; purchases: number }>(
      `SELECT e.merchantId AS merchantId, m.displayName AS name, COUNT(*) AS purchases FROM merchant_events e
         JOIN merchants m ON m.id = e.merchantId
         WHERE NOT EXISTS (SELECT 1 FROM relationships r WHERE r.merchantId = e.merchantId AND r.relationshipType = 'REGULAR')
         GROUP BY e.merchantId, m.displayName ORDER BY purchases DESC, name`,
    );
    return {
      purchases: totals.n,
      lastPurchaseMillis: totals.last === null ? null : decodeInstant(totals.last),
      newPlaces: this.newPlaces(),
      learning,
      routineAfter: DEFAULT_HABIT_POLICY.minimumRegularEvents,
    };
  }

  /** Purchases no merchant explains yet, grouped by normalized name, most recent first. */
  newPlaces(): NewPlace[] {
    const places = new Map<string, { displayName: string; purchases: number; lastSeenMillis: number }>();
    for (const row of this.unexplained()) {
      const descriptor = decodePayload(row.normalizedPayloadJson).merchant_descriptor ?? '';
      const key = normalizeMerchant(descriptor);
      if (key.length === 0) continue;
      const at = decodeInstant(row.occurredAt);
      const place = places.get(key);
      if (place === undefined) places.set(key, { displayName: descriptor, purchases: 1, lastSeenMillis: at });
      else {
        place.purchases++;
        if (at > place.lastSeenMillis) place.lastSeenMillis = at;
      }
    }
    return [...places.entries()]
      .map(([normalizedName, p]) => ({ normalizedName, ...p }))
      .sort((a, b) => b.lastSeenMillis - a.lastSeenMillis || (a.normalizedName < b.normalizedName ? -1 : 1));
  }

  /**
   * "Yes, I shop here": creates (or reuses) the merchant, confirms the alias, links every unexplained
   * purchase under that name and recomputes the relationship. Returns the merchant ID.
   */
  confirmPlace(normalizedName: string, displayName: string): string {
    return this.sql.atomic(() => {
      const merchants = new MerchantRepository(this.sql);
      const merchantId = merchants.findByAlias(normalizedName)?.id ?? `merchant:${nameUuid(normalizedName)}`;
      if (merchants.find(merchantId) === null) {
        merchants.save({
          id: merchantId,
          displayName,
          normalizedName,
          category: null,
          resolutionConfidence: 1,
          userConfirmed: true,
        });
      }
      merchants.confirmAlias(normalizedName, merchantId);
      for (const row of this.unexplained(normalizedName)) this.recordEvent(row.id, merchantId, row.confidence);
      new HabitRecomputation(this.sql, this.clock).recompute(merchantId);
      return merchantId;
    });
  }

  /** "Not a place I shop": deletes those purchases; deletion propagates like any other. */
  dismissPlace(normalizedName: string): void {
    this.sql.atomic(() => {
      const observations = new ObservationRepository(this.sql, this.clock);
      for (const row of this.unexplained(normalizedName)) observations.delete(row.id);
    });
  }

  private recordEvent(observationId: string, merchantId: string, confidence: number): void {
    const row = this.sql.get<ObservationRow>('SELECT * FROM observations WHERE id = ?', observationId)!;
    const payload = decodePayload(row.normalizedPayloadJson);
    new MerchantEventRepository(this.sql, this.clock).record({
      id: `event:${observationId}`,
      merchantId,
      occurredAtMillis: decodeInstant(row.occurredAt),
      eventType: 'PURCHASE_AT_MERCHANT',
      amountMinor: payload.amount_minor === undefined ? null : Number(payload.amount_minor),
      currency: payload.currency ?? null,
      confidence,
      observationIds: [observationId],
    });
  }

  /** Live purchase observations with no derived record yet, optionally for one normalized name. */
  private unexplained(normalizedName?: string): ObservationRow[] {
    const rows = this.sql.all<ObservationRow>(
      `SELECT * FROM observations o WHERE o.deletedAt IS NULL AND o.sourceType IN ('WALLET_SHORTCUT', 'BANK_MESSAGE')
         AND NOT EXISTS (SELECT 1 FROM provenance_edges p WHERE p.sourceId = o.id) ORDER BY o.occurredAt, o.id`,
    );
    if (normalizedName === undefined) return rows;
    return rows.filter((r) => normalizeMerchant(decodePayload(r.normalizedPayloadJson).merchant_descriptor ?? '') === normalizedName);
  }
}
