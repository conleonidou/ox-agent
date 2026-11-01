import { checkEvidence } from '../agent/evidence';
import { utf8 } from '../ids';
import { isBlank, type IntelligenceEntry } from '../model';
import type { EgressRequest } from '../privacy';
import { sha256Hex } from '../sha256';

/**
 * Local merchant subscriptions (L-1), ported from the Kotlin reference (domain:offers MerchantLead,
 * domain:privacy LeadConsent). A match only offers a review; it shares nothing. Opting in records a
 * LOCAL_PREVIEW receipt on this iPhone, which the Privacy Gate never accepts for delivery.
 */

/** A merchant in the partner catalog. `demo` partners exist only in the fictional sample. */
export type MerchantPartner = Readonly<{ id: string; merchantId: string; displayName: string; purpose: string; demo: boolean }>;

export type LeadMatch = Readonly<{ partner: MerchantPartner; reason: string; suggestedSummary: string }>;

/** Purchases in a year before a merchant is offered as a subscription. */
export const LEAD_MIN_PURCHASES_365D = 4;

export function matchLead(entry: IntelligenceEntry, partner: MerchantPartner, sample: boolean): LeadMatch | null {
  if (partner.demo !== sample || partner.merchantId !== entry.merchant.id) return null;
  if (checkEvidence(entry, sample) !== null) return null;
  if (entry.relationship.features.eventCount365d < LEAD_MIN_PURCHASES_365D) return null;
  return {
    partner,
    reason: 'Your local purchase history includes this merchant. Nothing is shared by matching.',
    suggestedSummary: `I have previously purchased from ${partner.displayName} and would like to hear about relevant offers.`,
  };
}

/** Exactly what the user reviewed: recipient, purpose and summary. */
export type LeadReview = Readonly<{
  merchantId: string;
  recipientId: string;
  recipientName: string;
  purpose: string;
  summary: string;
  sample: boolean;
}>;

export const MAX_LEAD_SUMMARY = 1000;
const MAX_LEAD_FIELD = 256;

export function isValidLeadReview(r: LeadReview): boolean {
  return (
    [r.merchantId, r.recipientId, r.recipientName, r.purpose].every((f) => !isBlank(f) && f.length <= MAX_LEAD_FIELD) &&
    !isBlank(r.summary) &&
    r.summary.length <= MAX_LEAD_SUMMARY
  );
}

/**
 * The binding a receipt and its ciphertext are tied to: SHA-256 over length-prefixed fields
 * (lengths in UTF-16 units, like Kotlin String.length), versioned as a local-preview-only policy.
 */
export function leadHash(r: LeadReview): string {
  if (!isValidLeadReview(r)) throw new RangeError('Invalid lead review');
  const fields = ['LOCAL_PREVIEW_ONLY_V1', r.merchantId, r.recipientId, r.recipientName, r.purpose, r.summary, String(r.sample)];
  return sha256Hex(utf8(fields.map((f) => `${f.length}:${f}`).join('')));
}

/** Storing the exact reviewed summary, encrypted, on this device. */
export function localPreviewRequest(r: LeadReview): EgressRequest {
  return {
    purpose: 'LOCAL_PREVIEW',
    destination: 'LOCAL_ONLY',
    payloadClass: 'REVIEWED_SUMMARY',
    userInitiated: true,
    payloadDigest: leadHash(r),
  };
}
