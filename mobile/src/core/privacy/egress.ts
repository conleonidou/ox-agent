/**
 * Typed egress contract, ported from the Kotlin reference (domain:privacy, Egress.kt).
 * Order of every list matches the Kotlin enums; golden parity tests check this.
 */

/** Why data would leave the local intelligence boundary. */
export const EGRESS_PURPOSES = [
  'LOCAL_PREVIEW',
  'CAMPAIGN_ELIGIBILITY',
  'OFFER_ACTIVATION',
  'MERCHANT_DELIVERY',
  'ANALYTICS',
  'MODEL_TOOL_ACTION',
  /** Plain-language phrasing of one relationship by a model; advisory only. */
  'RELATIONSHIP_EXPLANATION',
  /** Asking a recipient to delete what an earlier delivery gave it (lead delivery plan, 5.6). */
  'DATA_DELETION',
] as const;
export type EgressPurpose = (typeof EGRESS_PURPOSES)[number];

/** Class of recipient; never a concrete host or URL. */
export const DESTINATION_CLASSES = [
  'LOCAL_ONLY',
  'CAMPAIGN_SERVICE',
  'MERCHANT',
  'ANALYTICS',
  'MODEL_PROVIDER',
] as const;
export type DestinationClass = (typeof DESTINATION_CLASSES)[number];

/** Classification of what would be disclosed; the gate never sees the payload itself. */
export const PAYLOAD_CLASSES = [
  'RAW_NOTIFICATION',
  'RAW_LOCATION_HISTORY',
  'LIFE_GRAPH_HISTORY',
  'MERCHANT_RELATIONSHIP_HISTORY',
  'PERSONAL_TIMELINE',
  'PERSONAL_EMBEDDINGS',
  'ANONYMOUS_CAMPAIGN_RESULT',
  'OFFER_ACTIVATION_TOKEN',
  'REVIEWED_SUMMARY',
  'PRIVACY_SAFE_METRIC',
  'EXPLANATION_FACTS',
  'QUESTION_WITH_FACTS',
  /** A sealed request to delete an earlier delivery: the lead's digest and its reply mailbox ID. */
  'DELETION_REQUEST',
] as const;
export type PayloadClass = (typeof PAYLOAD_CLASSES)[number];

/** Payload classes that never leave the device (local processing only). */
export const RESTRICTED_PAYLOADS: ReadonlySet<PayloadClass> = new Set<PayloadClass>([
  'RAW_NOTIFICATION',
  'RAW_LOCATION_HISTORY',
  'LIFE_GRAPH_HISTORY',
  'MERCHANT_RELATIONSHIP_HISTORY',
  'PERSONAL_TIMELINE',
  'PERSONAL_EMBEDDINGS',
]);

/**
 * Reviewed wire protocols a remote decision can be bound to. None is enabled in production until
 * its transport, payload schema and recipient contract are reviewed.
 */
export const EGRESS_PROTOCOLS = [
  'ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1',
  'OFFER_ACTIVATION_V1',
  'REVIEWED_SUMMARY_DELIVERY_V1',
  'PRIVACY_SAFE_METRIC_V1',
  'LOCAL_MODEL_EXPLANATION_V1',
  /** Deletion of an earlier reviewed-summary delivery (lead delivery plan, 5.6). */
  'DELETION_REQUEST_V1',
] as const;
export type EgressProtocol = (typeof EGRESS_PROTOCOLS)[number];

/** Stable reason codes persisted in the egress audit. Never rename an existing entry. */
export const EGRESS_REASONS = [
  'LOCAL_ONLY_PROCESSING',
  'RESTRICTED_PAYLOAD_LOCAL_ONLY',
  'LOCAL_PURPOSE_MISMATCH',
  'UNSUPPORTED_COMBINATION',
  'MODEL_PROVIDER_EGRESS_DISABLED',
  'PROTOCOL_NOT_ENABLED',
  'CAMPAIGN_REQUIRED',
  'CAMPAIGN_NOT_PERMITTED',
  'INVALID_CAMPAIGN_ID',
  'INVALID_PAYLOAD_DIGEST',
  'USER_ACTION_REQUIRED',
  'EXACT_CONSENT_REQUIRED',
  'LOCAL_PREVIEW_CONSENT_NOT_DELIVERY',
  'CONSENT_MISMATCH',
  'CONSENT_REVOKED',
  'CONSENT_STALE',
  'EXACT_USER_CONSENT',
  'SUPPORTED_ANONYMOUS_PROTOCOL',
  'USER_INITIATED_ACTIVATION',
  'CLASSIFIED_SAFE_METRIC',
  'CONSENT_WITHDRAWN',
  'AUDIT_UNAVAILABLE',
  'UNKNOWN_PURPOSE',
  'UNKNOWN_DESTINATION',
  'UNKNOWN_PAYLOAD',
  'MINIMAL_EXPLANATION_FACTS',
  'PRIOR_DELIVERY_REQUIRED',
  'DELETION_OF_DELIVERED_DATA',
] as const;
export type EgressReason = (typeof EGRESS_REASONS)[number];

export const CONSENT_SCOPES = [
  /** Lead review receipt: authorizes local encrypted storage only. */
  'LOCAL_PREVIEW',
  /** Fresh approval for one exact purpose, destination, payload and digest. */
  'EXACT_DELIVERY',
] as const;
export type ConsentScope = (typeof CONSENT_SCOPES)[number];

/** Typed projection of a consent receipt; the gate re-checks every binding. Times are epoch ms. */
export type EgressConsent = Readonly<{
  receiptId: string;
  scope: ConsentScope;
  purpose: EgressPurpose;
  destination: DestinationClass;
  payloadClass: PayloadClass;
  payloadDigest: string;
  campaignId: string | null;
  grantedAtMillis: number;
  revokedAtMillis: number | null;
}>;

/**
 * Metadata about a proposed outbound action. `payloadDigest` is a SHA-256 hex digest of the exact
 * payload, used for consent binding; the payload body is never part of a request.
 */
export type EgressRequest = Readonly<{
  purpose: EgressPurpose;
  destination: DestinationClass;
  payloadClass: PayloadClass;
  campaignId?: string | null;
  userInitiated?: boolean;
  payloadDigest?: string | null;
  consent?: EgressConsent | null;
}>;

export type EgressDecision = Readonly<{ kind: 'ALLOW' | 'ASK_USER' | 'DENY'; reason: EgressReason }>;

export const allow = (reason: EgressReason): EgressDecision => ({ kind: 'ALLOW', reason });
export const askUser = (reason: EgressReason): EgressDecision => ({ kind: 'ASK_USER', reason });
export const deny = (reason: EgressReason): EgressDecision => ({ kind: 'DENY', reason });

/** Deterministic egress authority. Evaluates metadata only; it never sends anything. */
export interface PrivacyGate {
  evaluate(request: EgressRequest): EgressDecision;
}

/**
 * Untrusted, string-typed proposal (for example from a future model or imported rule). Only exact
 * enum names are accepted; anything else is denied before policy evaluation.
 */
export type EgressProposal = Readonly<{
  purpose: string;
  destination: string;
  payloadClass: string;
  campaignId?: string | null;
}>;

const pick = <T extends string>(values: readonly T[], name: string): T | undefined =>
  values.find((value) => value === name);

export function evaluateProposal(gate: PrivacyGate, proposal: EgressProposal): EgressDecision {
  const purpose = pick(EGRESS_PURPOSES, proposal.purpose);
  if (purpose === undefined) return deny('UNKNOWN_PURPOSE');
  const destination = pick(DESTINATION_CLASSES, proposal.destination);
  if (destination === undefined) return deny('UNKNOWN_DESTINATION');
  const payloadClass = pick(PAYLOAD_CLASSES, proposal.payloadClass);
  if (payloadClass === undefined) return deny('UNKNOWN_PAYLOAD');
  // A proposal can never claim user initiation or carry consent; those come from trusted UI.
  return gate.evaluate({ purpose, destination, payloadClass, campaignId: proposal.campaignId ?? null });
}
