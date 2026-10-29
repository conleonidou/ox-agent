package com.personalagent.domain.offers

import com.personalagent.core.model.SignalSource
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.Duration
import java.time.Instant

/** Evidence too weak or inconsistent to conclude anything; never coerced into ineligibility. */
public enum class UnresolvedReason {
    LOW_CONFIDENCE,
    PROVENANCE_MISMATCH,
    SYNTHETIC_EVIDENCE,
    ANALYSIS_NOT_CURRENT,
}

public enum class IneligibleReason {
    WRONG_MERCHANT,
    SAMPLE_BOUNDARY,
    NOT_YET_VALID,
    EXPIRED,
    RULE_NOT_MET,
}

public sealed interface CampaignEvaluation {
    public val campaignId: String

    /** [evidence] lists the observation IDs that support the conclusion. */
    public data class Eligible(override val campaignId: String, val evidence: Set<String>) :
        CampaignEvaluation

    public data class Ineligible(override val campaignId: String, val reason: IneligibleReason) :
        CampaignEvaluation

    public data class Unresolved(override val campaignId: String, val reason: UnresolvedReason) :
        CampaignEvaluation
}

/**
 * Preconditions every local match shares; no campaign or partner definition can relax them. The
 * confidence floor is the merchant-resolution threshold and must not be lowered to make a match.
 */
public object LocalEvidence {
    public const val MIN_CONFIDENCE: Double = 0.8

    public fun check(entry: IntelligenceEntry, sample: Boolean): UnresolvedReason? =
        when {
            entry.relationship.confidence < MIN_CONFIDENCE -> UnresolvedReason.LOW_CONFIDENCE
            entry.observations.map { it.candidate.id }.toSet() !=
                entry.relationship.observationIds -> UnresolvedReason.PROVENANCE_MISMATCH
            !sample && entry.observations.any { it.candidate.source == SignalSource.SYNTHETIC } ->
                UnresolvedReason.SYNTHETIC_EVIDENCE
            else -> null
        }
}

/**
 * Pure local evaluation over the current [IntelligenceEntry]. Nothing is cached, so corrections and
 * deletions take effect on the next evaluation. A result authorizes nothing outbound: any future
 * disclosure must pass the Privacy Gate.
 */
public object CampaignEvaluator {
    /** Daily recomputation plus slack; older features are not trusted for windowed counts. */
    public val MAX_ANALYSIS_AGE: Duration = Duration.ofHours(48)

    public fun evaluate(
        campaign: Campaign,
        entry: IntelligenceEntry,
        sample: Boolean,
        at: Instant,
    ): CampaignEvaluation {
        val id = campaign.id
        if (campaign.merchantId != entry.merchant.id) {
            return CampaignEvaluation.Ineligible(id, IneligibleReason.WRONG_MERCHANT)
        }
        if (campaign.synthetic != sample) {
            return CampaignEvaluation.Ineligible(id, IneligibleReason.SAMPLE_BOUNDARY)
        }
        if (at.isBefore(campaign.validFrom)) {
            return CampaignEvaluation.Ineligible(id, IneligibleReason.NOT_YET_VALID)
        }
        if (!at.isBefore(campaign.validUntil)) {
            return CampaignEvaluation.Ineligible(id, IneligibleReason.EXPIRED)
        }
        LocalEvidence.check(entry, sample)?.let {
            return CampaignEvaluation.Unresolved(id, it)
        }
        val relationship = entry.relationship
        if (
            // updatedAt >= lastSeenAt is a model invariant, so this also rejects future purchases.
            relationship.updatedAt.isAfter(at) ||
                Duration.between(relationship.updatedAt, at) > MAX_ANALYSIS_AGE
        ) {
            return CampaignEvaluation.Unresolved(id, UnresolvedReason.ANALYSIS_NOT_CURRENT)
        }
        val support = support(campaign.rule, entry, at)
        return if (support != null) {
            CampaignEvaluation.Eligible(id, relationship.observationIds + support)
        } else {
            CampaignEvaluation.Ineligible(id, IneligibleReason.RULE_NOT_MET)
        }
    }

    /**
     * Additional observation IDs supporting [condition], or null when it is not met. Children
     * evaluate in order; a branch contributes evidence only if it is satisfied as a whole. Depth is
     * bounded by [CampaignLimits.MAX_DEPTH].
     */
    private fun support(
        condition: CampaignCondition,
        entry: IntelligenceEntry,
        at: Instant,
    ): Set<String>? {
        val relationship = entry.relationship
        val features = relationship.features
        return when (condition) {
            is CampaignCondition.All -> {
                val all = mutableSetOf<String>()
                for (child in condition.conditions) all += support(child, entry, at) ?: return null
                all
            }
            is CampaignCondition.AnyOf ->
                condition.conditions.firstNotNullOfOrNull { support(it, entry, at) }
            is CampaignCondition.StateIn -> met(relationship.state in condition.states)
            is CampaignCondition.EventCount -> {
                val count =
                    when (condition.window) {
                        EventWindow.D30 -> features.eventCount30d
                        EventWindow.D90 -> features.eventCount90d
                        EventWindow.D365 -> features.eventCount365d
                    }
                met(within(count.toLong(), condition.min, condition.max))
            }
            is CampaignCondition.DaysSinceLastPurchase -> {
                val days = Duration.between(relationship.lastSeenAt, at).toDays()
                met(within(days, condition.min, condition.max))
            }
            is CampaignCondition.NegativeEventAtLeast ->
                entry.negativeEvent
                    ?.takeIf {
                        it.merchantId == entry.merchant.id && it.severity >= condition.severity
                    }
                    ?.observationIds
        }
    }

    private fun met(value: Boolean): Set<String>? = if (value) emptySet() else null

    private fun within(value: Long, min: Int?, max: Int?): Boolean =
        (min == null || value >= min) && (max == null || value <= max)
}
