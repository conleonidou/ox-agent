import type { Clock } from '../time';
import {
  allow,
  askUser,
  deny,
  RESTRICTED_PAYLOADS,
  type EgressDecision,
  type EgressProtocol,
  type EgressRequest,
  type PrivacyGate,
} from './egress';

/** Upper bound on how long an exact delivery approval stays fresh (15 minutes). */
export const DEFAULT_MAX_CONSENT_AGE_MILLIS = 15 * 60 * 1000;

// Kotlin Regex.matches() is a whole-string match; anchors make that explicit here.
const CAMPAIGN_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const DIGEST = /^[0-9a-f]{64}$/;

/**
 * RFC v0.4 policy matrix, ported from the Kotlin reference (DeterministicPrivacyGate.kt). Checks
 * run in a fixed order so that no later rule (protocol, consent, user action, campaign match) can
 * override an earlier denial:
 * 1. restricted payloads are local-only;
 * 2. local destinations accept only local preview;
 * 3. model tool actions are disabled, and model providers accept only minimal explanation facts;
 * 4. each remote combination maps to exactly one reviewed protocol, otherwise deny;
 * 5. the protocol must be enabled (none is in production);
 * 6. protocol-specific campaign, user-action and exact-consent constraints.
 */
export class DeterministicPrivacyGate implements PrivacyGate {
  private readonly enabled: ReadonlySet<EgressProtocol>;

  constructor(
    private readonly clock: Clock,
    enabledProtocols: Iterable<EgressProtocol> = [],
    private readonly maxConsentAgeMillis: number = DEFAULT_MAX_CONSENT_AGE_MILLIS,
  ) {
    if (
      !Number.isFinite(maxConsentAgeMillis) ||
      maxConsentAgeMillis < 0 ||
      maxConsentAgeMillis > DEFAULT_MAX_CONSENT_AGE_MILLIS
    ) {
      throw new RangeError('maxConsentAgeMillis must be within [0, 15 minutes]');
    }
    this.enabled = new Set(enabledProtocols);
  }

  evaluate(request: EgressRequest): EgressDecision {
    const campaignId = request.campaignId ?? null;
    const digest = request.payloadDigest ?? null;
    const local = request.destination === 'LOCAL_ONLY';
    if (RESTRICTED_PAYLOADS.has(request.payloadClass) && !local) {
      return deny('RESTRICTED_PAYLOAD_LOCAL_ONLY');
    }
    if (local) {
      return request.purpose === 'LOCAL_PREVIEW'
        ? allow('LOCAL_ONLY_PROCESSING')
        : deny('LOCAL_PURPOSE_MISMATCH');
    }
    if (campaignId !== null && !CAMPAIGN_ID.test(campaignId)) return deny('INVALID_CAMPAIGN_ID');
    if (digest !== null && !DIGEST.test(digest)) return deny('INVALID_PAYLOAD_DIGEST');
    const protocol = protocolFor(request);
    if (
      request.purpose === 'MODEL_TOOL_ACTION' ||
      (request.destination === 'MODEL_PROVIDER' && protocol === null)
    ) {
      return deny('MODEL_PROVIDER_EGRESS_DISABLED');
    }
    if (protocol === null) return deny('UNSUPPORTED_COMBINATION');
    if (!this.enabled.has(protocol)) return deny('PROTOCOL_NOT_ENABLED');
    const user = request.userInitiated === true;
    switch (protocol) {
      case 'ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1':
        return campaignId === null ? deny('CAMPAIGN_REQUIRED') : allow('SUPPORTED_ANONYMOUS_PROTOCOL');
      case 'OFFER_ACTIVATION_V1':
        if (campaignId === null) return deny('CAMPAIGN_REQUIRED');
        return user ? allow('USER_INITIATED_ACTIVATION') : deny('USER_ACTION_REQUIRED');
      case 'PRIVACY_SAFE_METRIC_V1':
        // Campaign-linked metrics could re-identify eligibility; keep metrics unlinked.
        return campaignId !== null ? deny('CAMPAIGN_NOT_PERMITTED') : allow('CLASSIFIED_SAFE_METRIC');
      case 'REVIEWED_SUMMARY_DELIVERY_V1':
        return this.reviewedDelivery(request, campaignId, digest, user);
      case 'LOCAL_MODEL_EXPLANATION_V1':
        if (campaignId !== null) return deny('CAMPAIGN_NOT_PERMITTED');
        return user ? allow('MINIMAL_EXPLANATION_FACTS') : deny('USER_ACTION_REQUIRED');
      case 'DELETION_REQUEST_V1':
        return deletionRequest(request, campaignId, digest);
    }
  }

  private reviewedDelivery(
    request: EgressRequest,
    campaignId: string | null,
    digest: string | null,
    user: boolean,
  ): EgressDecision {
    if (digest === null) return deny('INVALID_PAYLOAD_DIGEST');
    if (!user) return deny('USER_ACTION_REQUIRED');
    const consent = request.consent ?? null;
    if (consent === null) return askUser('EXACT_CONSENT_REQUIRED');
    if (consent.scope !== 'EXACT_DELIVERY') return deny('LOCAL_PREVIEW_CONSENT_NOT_DELIVERY');
    if (consent.revokedAtMillis !== null) return deny('CONSENT_REVOKED');
    if (
      consent.purpose !== request.purpose ||
      consent.destination !== request.destination ||
      consent.payloadClass !== request.payloadClass ||
      consent.payloadDigest !== digest ||
      consent.campaignId !== campaignId
    ) {
      return deny('CONSENT_MISMATCH');
    }
    const now = this.clock.now();
    if (consent.grantedAtMillis > now || now - consent.grantedAtMillis > this.maxConsentAgeMillis) {
      return askUser('CONSENT_STALE');
    }
    return allow('EXACT_USER_CONSENT');
  }
}

/**
 * A deletion request needs the exact-delivery receipt of the lead it withdraws, for the same
 * recipient class and campaign. It never needs fresh consent or a tap: withdrawing, and deletion
 * propagating from removed evidence, must always be able to reach a recipient that received data.
 */
function deletionRequest(request: EgressRequest, campaignId: string | null, digest: string | null): EgressDecision {
  if (digest === null) return deny('INVALID_PAYLOAD_DIGEST');
  const consent = request.consent ?? null;
  if (consent === null || consent.scope !== 'EXACT_DELIVERY') return deny('PRIOR_DELIVERY_REQUIRED');
  if (
    consent.purpose !== 'MERCHANT_DELIVERY' ||
    consent.destination !== request.destination ||
    consent.payloadClass !== 'REVIEWED_SUMMARY' ||
    consent.campaignId !== campaignId
  ) {
    return deny('CONSENT_MISMATCH');
  }
  return allow('DELETION_OF_DELIVERED_DATA');
}

function protocolFor({ purpose, destination, payloadClass }: EgressRequest): EgressProtocol | null {
  if (purpose === 'CAMPAIGN_ELIGIBILITY' && destination === 'CAMPAIGN_SERVICE' && payloadClass === 'ANONYMOUS_CAMPAIGN_RESULT') {
    return 'ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1';
  }
  if (
    purpose === 'OFFER_ACTIVATION' &&
    (destination === 'CAMPAIGN_SERVICE' || destination === 'MERCHANT') &&
    payloadClass === 'OFFER_ACTIVATION_TOKEN'
  ) {
    return 'OFFER_ACTIVATION_V1';
  }
  if (purpose === 'MERCHANT_DELIVERY' && destination === 'MERCHANT' && payloadClass === 'REVIEWED_SUMMARY') {
    return 'REVIEWED_SUMMARY_DELIVERY_V1';
  }
  if (purpose === 'ANALYTICS' && destination === 'ANALYTICS' && payloadClass === 'PRIVACY_SAFE_METRIC') {
    return 'PRIVACY_SAFE_METRIC_V1';
  }
  if (
    purpose === 'RELATIONSHIP_EXPLANATION' &&
    destination === 'MODEL_PROVIDER' &&
    (payloadClass === 'EXPLANATION_FACTS' || payloadClass === 'QUESTION_WITH_FACTS')
  ) {
    return 'LOCAL_MODEL_EXPLANATION_V1';
  }
  if (purpose === 'DATA_DELETION' && destination === 'MERCHANT' && payloadClass === 'DELETION_REQUEST') {
    return 'DELETION_REQUEST_V1';
  }
  return null;
}
