import { leadHash, localPreviewRequest, type LeadReview } from '../core/leads';
import { deny, type EgressRequest, type PrivacyGate } from '../core/privacy';
import type { Clock } from '../core/time';
import { decodeInstant, encodeInstant } from './codec';
import { SqlEgressAuditLog } from './repositories';
import type { Sql } from './sql';

/** Encrypts a reviewed summary bound to its review hash; the key stays outside JavaScript. */
export interface SummaryCipher {
  encrypt(text: string, binding: string): Uint8Array;
  /** Throws if the ciphertext or binding was changed. */
  decrypt(ciphertext: Uint8Array, binding: string): string;
}

/** A local subscription receipt. It authorizes local preview only, never delivery. */
export type LeadConsent = Readonly<{
  id: string;
  merchantId: string;
  recipientId: string;
  recipientName: string;
  purpose: string;
  /** Empty once withdrawn: the summary is not kept after withdrawal. */
  summary: string;
  payloadHash: string;
  consentedAtMillis: number;
  revokedAtMillis: number | null;
  sample: boolean;
}>;

type Row = {
  id: string;
  merchantId: string;
  recipientId: string;
  recipientName: string;
  purpose: string;
  ciphertext: Uint8Array;
  payloadHash: string;
  consentedAt: string;
  revokedAt: string | null;
  sample: number;
};

/**
 * Local merchant subscriptions, ported from the Kotlin reference (RoomLeadConsentRepository).
 * Opting in requires the exact reviewed text (its hash), passes the Privacy Gate as LOCAL_PREVIEW
 * and is audited in the same transaction, so an unauditable decision rolls back. One active receipt
 * per merchant and recipient; withdrawing clears the ciphertext and keeps a payload-free audit row.
 */
export class LeadConsentRepository {
  private readonly audit: SqlEgressAuditLog;

  constructor(
    private readonly sql: Sql,
    private readonly cipher: SummaryCipher,
    private readonly clock: Clock,
    private readonly gate: PrivacyGate,
    private readonly newId: () => string,
  ) {
    this.audit = new SqlEgressAuditLog(sql, clock, newId);
  }

  /** All receipts, newest first. Active summaries are decrypted and checked against their hash. */
  consents(): LeadConsent[] {
    return this.sql.all<Row>('SELECT * FROM lead_consents ORDER BY consentedAt DESC, id').map((row) => this.toConsent(row));
  }

  active(merchantId: string, recipientId: string): LeadConsent | null {
    const row = this.sql.get<Row>(
      'SELECT * FROM lead_consents WHERE merchantId = ? AND recipientId = ? AND revokedAt IS NULL',
      merchantId,
      recipientId,
    );
    return row === undefined ? null : this.toConsent(row);
  }

  /** Records the exact reviewed summary; `reviewedHash` must still match the review. Idempotent. */
  optIn(review: LeadReview, reviewedHash: string): LeadConsent {
    return this.sql.atomic(() => {
      const hash = leadHash(review);
      if (hash !== reviewedHash) throw new Error('Review changed; consent required again');
      const id = `local-consent:${hash}`;
      const same = this.sql.get<Row>('SELECT * FROM lead_consents WHERE payloadHash = ? AND revokedAt IS NULL', hash);
      if (same !== undefined) return this.toConsent(same);
      // A withdrawn grant is never silently reactivated; a fresh explicit opt-in creates a new receipt.
      const withdrawn = this.sql.get<Row>('SELECT * FROM lead_consents WHERE id = ?', id);
      const receiptId = withdrawn === undefined ? id : `${id}:${this.newId()}`;
      const request = localPreviewRequest(review);
      const decision = this.gate.evaluate(request);
      this.record(request, decision);
      if (decision.kind !== 'ALLOW') throw new Error('Privacy Gate denied local preview');
      const now = encodeInstant(this.clock.now());
      this.sql.run(
        'UPDATE lead_consents SET revokedAt = ?, ciphertext = ? WHERE merchantId = ? AND recipientId = ? AND revokedAt IS NULL',
        now,
        new Uint8Array(),
        review.merchantId,
        review.recipientId,
      );
      this.sql.run(
        'INSERT INTO lead_consents (id, merchantId, recipientId, recipientName, purpose, ciphertext, payloadHash, consentedAt, revokedAt, sample) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)',
        receiptId,
        review.merchantId,
        review.recipientId,
        review.recipientName,
        review.purpose,
        this.cipher.encrypt(review.summary, hash),
        hash,
        now,
        review.sample ? 1 : 0,
      );
      return this.toConsent(this.sql.get<Row>('SELECT * FROM lead_consents WHERE id = ?', receiptId)!);
    });
  }

  /** Unsubscribe: clears the summary and records a payload-free withdrawal. Idempotent. */
  withdraw(id: string): void {
    this.sql.atomic(() => {
      const row = this.sql.get<Row>('SELECT * FROM lead_consents WHERE id = ?', id);
      if (row === undefined || row.revokedAt !== null) return;
      this.sql.run('UPDATE lead_consents SET revokedAt = ?, ciphertext = ? WHERE id = ?', encodeInstant(this.clock.now()), new Uint8Array(), id);
      // Lifecycle record, not a gate evaluation: the receipt can authorize nothing further.
      this.record({ purpose: 'LOCAL_PREVIEW', destination: 'LOCAL_ONLY', payloadClass: 'REVIEWED_SUMMARY' }, deny('CONSENT_WITHDRAWN'));
    });
  }

  /**
   * Deletion propagates (guardrail 8): an active subscription whose merchant no longer matches, for
   * example after its purchases were removed, is withdrawn. `matched` holds `merchantId|recipientId`.
   */
  withdrawUnmatched(matched: ReadonlySet<string>): number {
    return this.sql.atomic(() => {
      const stale = this.sql
        .all<Row>('SELECT * FROM lead_consents WHERE revokedAt IS NULL')
        .filter((r) => !matched.has(`${r.merchantId}|${r.recipientId}`));
      stale.forEach((r) => this.withdraw(r.id));
      return stale.length;
    });
  }

  private record(request: EgressRequest, decision: ReturnType<PrivacyGate['evaluate']>): void {
    this.audit.insert({
      id: this.newId(),
      occurredAtMillis: this.clock.now(),
      purpose: request.purpose,
      destinationClass: request.destination,
      payloadClass: request.payloadClass,
      decision: decision.kind,
      reasonCode: decision.reason,
      campaignId: request.campaignId ?? null,
    });
  }

  private toConsent(row: Row): LeadConsent {
    const revokedAtMillis = row.revokedAt === null ? null : decodeInstant(row.revokedAt);
    const summary = revokedAtMillis === null ? this.cipher.decrypt(row.ciphertext, row.payloadHash) : '';
    const sample = row.sample === 1;
    if (revokedAtMillis === null) {
      const review = { merchantId: row.merchantId, recipientId: row.recipientId, recipientName: row.recipientName, purpose: row.purpose, summary, sample };
      if (leadHash(review) !== row.payloadHash) throw new Error('Consent integrity check failed');
    }
    return {
      id: row.id,
      merchantId: row.merchantId,
      recipientId: row.recipientId,
      recipientName: row.recipientName,
      purpose: row.purpose,
      summary,
      payloadHash: row.payloadHash,
      consentedAtMillis: decodeInstant(row.consentedAt),
      revokedAtMillis,
      sample,
    };
  }
}
