package com.personalagent.domain.privacy

import java.time.Instant

/** Why data would leave the local intelligence boundary. */
public enum class EgressPurpose {
    LOCAL_PREVIEW,
    CAMPAIGN_ELIGIBILITY,
    OFFER_ACTIVATION,
    MERCHANT_DELIVERY,
    ANALYTICS,
    MODEL_TOOL_ACTION,
    /** Plain-language phrasing of one relationship by a model; advisory only. */
    RELATIONSHIP_EXPLANATION,
    /** Texting the agent's own messages to the user's opted-in number (PR-015). */
    AGENT_MESSAGE_DELIVERY,
}

/** Class of recipient; never a concrete host or URL. */
public enum class DestinationClass {
    LOCAL_ONLY,
    CAMPAIGN_SERVICE,
    MERCHANT,
    ANALYTICS,
    MODEL_PROVIDER,
    /** The user's own phone number via SMS; the carrier can read the content. */
    USER_SMS,
}

/** Classification of what would be disclosed; the gate never sees the payload itself. */
public enum class PayloadClass(public val restricted: Boolean) {
    RAW_NOTIFICATION(true),
    RAW_LOCATION_HISTORY(true),
    LIFE_GRAPH_HISTORY(true),
    MERCHANT_RELATIONSHIP_HISTORY(true),
    PERSONAL_TIMELINE(true),
    PERSONAL_EMBEDDINGS(true),
    ANONYMOUS_CAMPAIGN_RESULT(false),
    OFFER_ACTIVATION_TOKEN(false),
    REVIEWED_SUMMARY(false),
    PRIVACY_SAFE_METRIC(false),
    /**
     * One merchant's display name, relationship state, purchase counts and days since the last
     * purchase: the facts already on screen. No raw text, amounts, timestamps or history.
     */
    EXPLANATION_FACTS(false),
    /** The user's own question plus one merchant's [EXPLANATION_FACTS]. */
    QUESTION_WITH_FACTS(false),
    /** One validated agent message (nudge, digest line or answer) about at most one merchant. */
    AGENT_MESSAGE(false),
}

/**
 * Reviewed wire protocols a remote decision can be bound to. None is enabled in production until
 * its transport, payload schema and recipient contract are reviewed. CI rejects references outside
 * domain:privacy and tests, except LOCAL_MODEL_EXPLANATION_V1 in platform:genai debug sources and
 * SELF_SMS_V1 in platform:sms main sources.
 */
public enum class EgressProtocol {
    ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1,
    OFFER_ACTIVATION_V1,
    REVIEWED_SUMMARY_DELIVERY_V1,
    PRIVACY_SAFE_METRIC_V1,
    /** Debug-only loopback model (PR-013); see platform:genai. */
    LOCAL_MODEL_EXPLANATION_V1,
    /** SMS to the user's own opted-in number; enabled only by platform:sms (PR-015). */
    SELF_SMS_V1,
}

/** Stable reason codes persisted in the egress audit. Never rename an existing entry. */
public enum class EgressReason {
    LOCAL_ONLY_PROCESSING,
    RESTRICTED_PAYLOAD_LOCAL_ONLY,
    LOCAL_PURPOSE_MISMATCH,
    UNSUPPORTED_COMBINATION,
    MODEL_PROVIDER_EGRESS_DISABLED,
    PROTOCOL_NOT_ENABLED,
    CAMPAIGN_REQUIRED,
    CAMPAIGN_NOT_PERMITTED,
    INVALID_CAMPAIGN_ID,
    INVALID_PAYLOAD_DIGEST,
    USER_ACTION_REQUIRED,
    EXACT_CONSENT_REQUIRED,
    LOCAL_PREVIEW_CONSENT_NOT_DELIVERY,
    CONSENT_MISMATCH,
    CONSENT_REVOKED,
    CONSENT_STALE,
    EXACT_USER_CONSENT,
    SUPPORTED_ANONYMOUS_PROTOCOL,
    USER_INITIATED_ACTIVATION,
    CLASSIFIED_SAFE_METRIC,
    CONSENT_WITHDRAWN,
    AUDIT_UNAVAILABLE,
    UNKNOWN_PURPOSE,
    UNKNOWN_DESTINATION,
    UNKNOWN_PAYLOAD,
    MINIMAL_EXPLANATION_FACTS,
    OPT_IN_REQUIRED,
    SELF_MESSAGING_OPT_IN,
}

public enum class ConsentScope {
    /** PR-009 lead review receipt: authorizes local encrypted storage only. */
    LOCAL_PREVIEW,
    /** Fresh approval for one exact purpose, destination, payload and digest. */
    EXACT_DELIVERY,
    /** Standing opt-in to receive the agent's own messages at the user's own number. */
    SELF_MESSAGING,
}

/** Typed projection of a consent receipt; the gate re-checks every binding. */
public data class EgressConsent(
    val receiptId: String,
    val scope: ConsentScope,
    val purpose: EgressPurpose,
    val destination: DestinationClass,
    val payloadClass: PayloadClass,
    val payloadDigest: String,
    val campaignId: String?,
    val grantedAt: Instant,
    val revokedAt: Instant?,
)

/**
 * Metadata about a proposed outbound action. [payloadDigest] is a SHA-256 hex digest of the exact
 * payload, used for consent binding; the payload body is never part of a request.
 */
public data class EgressRequest(
    val purpose: EgressPurpose,
    val destination: DestinationClass,
    val payloadClass: PayloadClass,
    val campaignId: String? = null,
    val userInitiated: Boolean = false,
    val payloadDigest: String? = null,
    val consent: EgressConsent? = null,
)

public sealed interface EgressDecision {
    public val reason: EgressReason

    public data class Allow(override val reason: EgressReason) : EgressDecision

    public data class AskUser(override val reason: EgressReason) : EgressDecision

    public data class Deny(override val reason: EgressReason) : EgressDecision
}

/** Deterministic egress authority. Evaluates metadata only; it never sends anything. */
public interface PrivacyGate {
    public fun evaluate(request: EgressRequest): EgressDecision
}

/**
 * Untrusted, string-typed proposal (for example from a future model or imported rule). Only exact
 * enum names are accepted; anything else is denied before policy evaluation.
 */
public data class EgressProposal(
    val purpose: String,
    val destination: String,
    val payloadClass: String,
    val campaignId: String? = null,
)

public fun PrivacyGate.evaluateProposal(proposal: EgressProposal): EgressDecision {
    val purpose =
        EgressPurpose.entries.firstOrNull { it.name == proposal.purpose }
            ?: return EgressDecision.Deny(EgressReason.UNKNOWN_PURPOSE)
    val destination =
        DestinationClass.entries.firstOrNull { it.name == proposal.destination }
            ?: return EgressDecision.Deny(EgressReason.UNKNOWN_DESTINATION)
    val payload =
        PayloadClass.entries.firstOrNull { it.name == proposal.payloadClass }
            ?: return EgressDecision.Deny(EgressReason.UNKNOWN_PAYLOAD)
    // A proposal can never claim user initiation or carry consent; those come from trusted UI.
    return evaluate(EgressRequest(purpose, destination, payload, proposal.campaignId))
}
