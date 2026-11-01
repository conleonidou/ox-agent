package com.personalagent.domain.privacy

import com.personalagent.domain.privacy.DestinationClass.*
import com.personalagent.domain.privacy.EgressDecision.*
import com.personalagent.domain.privacy.EgressPurpose.*
import com.personalagent.domain.privacy.EgressReason.*
import com.personalagent.domain.privacy.PayloadClass.*
import java.time.Clock
import java.time.Duration

/**
 * RFC v0.4 policy matrix. Checks run in a fixed order so that no later rule (protocol, consent,
 * user action, campaign match) can override an earlier denial:
 * 1. restricted payloads are local-only;
 * 2. local destinations accept only local preview;
 * 3. model tool actions are disabled, and model providers accept only minimal explanation facts;
 * 4. each remote combination maps to exactly one reviewed protocol, otherwise deny;
 * 5. the protocol must be enabled (none is in production);
 * 6. protocol-specific campaign, user-action and exact-consent constraints.
 */
public class DeterministicPrivacyGate(
    private val clock: Clock,
    private val enabledProtocols: Set<EgressProtocol> = emptySet(),
    private val maxConsentAge: Duration = DEFAULT_MAX_CONSENT_AGE,
) : PrivacyGate {
    init {
        require(!maxConsentAge.isNegative && maxConsentAge <= DEFAULT_MAX_CONSENT_AGE)
    }

    override fun evaluate(request: EgressRequest): EgressDecision {
        val local = request.destination == LOCAL_ONLY
        if (request.payloadClass.restricted && !local) return Deny(RESTRICTED_PAYLOAD_LOCAL_ONLY)
        if (local) {
            return if (request.purpose == LOCAL_PREVIEW) Allow(LOCAL_ONLY_PROCESSING)
            else Deny(LOCAL_PURPOSE_MISMATCH)
        }
        if (request.campaignId != null && !CAMPAIGN_ID.matches(request.campaignId)) {
            return Deny(INVALID_CAMPAIGN_ID)
        }
        if (request.payloadDigest != null && !DIGEST.matches(request.payloadDigest)) {
            return Deny(INVALID_PAYLOAD_DIGEST)
        }
        val protocol = protocolFor(request)
        if (
            request.purpose == MODEL_TOOL_ACTION ||
                (request.destination == MODEL_PROVIDER && protocol == null)
        ) {
            return Deny(MODEL_PROVIDER_EGRESS_DISABLED)
        }
        if (protocol == null) return Deny(UNSUPPORTED_COMBINATION)
        if (protocol !in enabledProtocols) return Deny(PROTOCOL_NOT_ENABLED)
        return when (protocol) {
            EgressProtocol.ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1 ->
                if (request.campaignId == null) Deny(CAMPAIGN_REQUIRED)
                else Allow(SUPPORTED_ANONYMOUS_PROTOCOL)
            EgressProtocol.OFFER_ACTIVATION_V1 ->
                when {
                    request.campaignId == null -> Deny(CAMPAIGN_REQUIRED)
                    !request.userInitiated -> Deny(USER_ACTION_REQUIRED)
                    else -> Allow(USER_INITIATED_ACTIVATION)
                }
            EgressProtocol.PRIVACY_SAFE_METRIC_V1 ->
                // Campaign-linked metrics could re-identify eligibility; keep metrics unlinked.
                if (request.campaignId != null) Deny(CAMPAIGN_NOT_PERMITTED)
                else Allow(CLASSIFIED_SAFE_METRIC)
            EgressProtocol.REVIEWED_SUMMARY_DELIVERY_V1 -> reviewedDelivery(request)
            EgressProtocol.LOCAL_MODEL_EXPLANATION_V1 ->
                when {
                    request.campaignId != null -> Deny(CAMPAIGN_NOT_PERMITTED)
                    !request.userInitiated -> Deny(USER_ACTION_REQUIRED)
                    else -> Allow(MINIMAL_EXPLANATION_FACTS)
                }
            EgressProtocol.DELETION_REQUEST_V1 -> deletionRequest(request)
        }
    }

    /**
     * A deletion request needs the exact-delivery receipt of the lead it withdraws, for the same
     * recipient class and campaign. It never needs fresh consent or a tap: withdrawing, and
     * deletion propagating from removed evidence, must always be able to reach a recipient that
     * received data.
     */
    private fun deletionRequest(request: EgressRequest): EgressDecision {
        if (request.payloadDigest == null) return Deny(INVALID_PAYLOAD_DIGEST)
        val consent = request.consent ?: return Deny(PRIOR_DELIVERY_REQUIRED)
        if (consent.scope != ConsentScope.EXACT_DELIVERY) return Deny(PRIOR_DELIVERY_REQUIRED)
        if (
            consent.purpose != MERCHANT_DELIVERY ||
                consent.destination != request.destination ||
                consent.payloadClass != REVIEWED_SUMMARY ||
                consent.campaignId != request.campaignId
        ) {
            return Deny(CONSENT_MISMATCH)
        }
        return Allow(DELETION_OF_DELIVERED_DATA)
    }

    private fun reviewedDelivery(request: EgressRequest): EgressDecision {
        val digest = request.payloadDigest ?: return Deny(INVALID_PAYLOAD_DIGEST)
        if (!request.userInitiated) return Deny(USER_ACTION_REQUIRED)
        val consent = request.consent ?: return AskUser(EXACT_CONSENT_REQUIRED)
        if (consent.scope != ConsentScope.EXACT_DELIVERY) {
            return Deny(LOCAL_PREVIEW_CONSENT_NOT_DELIVERY)
        }
        if (consent.revokedAt != null) return Deny(CONSENT_REVOKED)
        if (
            consent.purpose != request.purpose ||
                consent.destination != request.destination ||
                consent.payloadClass != request.payloadClass ||
                consent.payloadDigest != digest ||
                consent.campaignId != request.campaignId
        ) {
            return Deny(CONSENT_MISMATCH)
        }
        val now = clock.instant()
        if (
            consent.grantedAt.isAfter(now) ||
                Duration.between(consent.grantedAt, now) > maxConsentAge
        ) {
            return AskUser(CONSENT_STALE)
        }
        return Allow(EXACT_USER_CONSENT)
    }

    private fun protocolFor(request: EgressRequest): EgressProtocol? =
        when (Triple(request.purpose, request.destination, request.payloadClass)) {
            Triple(CAMPAIGN_ELIGIBILITY, CAMPAIGN_SERVICE, ANONYMOUS_CAMPAIGN_RESULT) ->
                EgressProtocol.ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1
            Triple(OFFER_ACTIVATION, CAMPAIGN_SERVICE, OFFER_ACTIVATION_TOKEN),
            Triple(OFFER_ACTIVATION, MERCHANT, OFFER_ACTIVATION_TOKEN) ->
                EgressProtocol.OFFER_ACTIVATION_V1
            Triple(MERCHANT_DELIVERY, MERCHANT, REVIEWED_SUMMARY) ->
                EgressProtocol.REVIEWED_SUMMARY_DELIVERY_V1
            Triple(EgressPurpose.ANALYTICS, DestinationClass.ANALYTICS, PRIVACY_SAFE_METRIC) ->
                EgressProtocol.PRIVACY_SAFE_METRIC_V1
            Triple(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, EXPLANATION_FACTS),
            Triple(RELATIONSHIP_EXPLANATION, MODEL_PROVIDER, QUESTION_WITH_FACTS) ->
                EgressProtocol.LOCAL_MODEL_EXPLANATION_V1
            Triple(DATA_DELETION, MERCHANT, DELETION_REQUEST) -> EgressProtocol.DELETION_REQUEST_V1
            else -> null
        }

    public companion object {
        /** Upper bound on how long an exact delivery approval stays fresh. */
        public val DEFAULT_MAX_CONSENT_AGE: Duration = Duration.ofMinutes(15)
        private val CAMPAIGN_ID = Regex("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
        private val DIGEST = Regex("[0-9a-f]{64}")
    }
}
