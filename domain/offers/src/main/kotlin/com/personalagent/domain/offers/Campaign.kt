package com.personalagent.domain.offers

import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.RelationshipState
import java.time.Duration
import java.time.Instant

/** Hard bounds for every campaign, whether constructed in code or decoded from untrusted JSON. */
public object CampaignLimits {
    public const val MAX_DEPTH: Int = 4
    public const val MAX_NODES: Int = 32
    public const val MAX_CHILDREN: Int = 8
    public const val MAX_EVENT_COUNT: Int = 1000
    public const val MAX_DAYS: Int = 730
    public val MAX_VALIDITY: Duration = Duration.ofDays(366)
}

/** Fixed feature windows already computed by the relationship engine. */
public enum class EventWindow {
    D30,
    D90,
    D365,
}

/**
 * Closed set of predicates over deterministic Life Graph outputs. There is deliberately no
 * negation, arithmetic, string matching or field access: a rule can only ask questions the
 * relationship and negative-event engines already answer with provenance. Depth and size are
 * computed at construction from already-validated children, so an oversized tree cannot be built.
 */
public sealed interface CampaignCondition {
    public val depth: Int
    public val nodes: Int

    public data class All(val conditions: List<CampaignCondition>) : CampaignCondition {
        override val depth: Int
        override val nodes: Int

        init {
            val (depth, nodes) = composite(conditions)
            this.depth = depth
            this.nodes = nodes
        }
    }

    public data class AnyOf(val conditions: List<CampaignCondition>) : CampaignCondition {
        override val depth: Int
        override val nodes: Int

        init {
            val (depth, nodes) = composite(conditions)
            this.depth = depth
            this.nodes = nodes
        }
    }

    public data class StateIn(val states: Set<RelationshipState>) : CampaignCondition {
        override val depth: Int = 1
        override val nodes: Int = 1

        init {
            require(states.isNotEmpty())
        }
    }

    /** Inclusive bounds on the observed purchase count in [window]. */
    public data class EventCount(val window: EventWindow, val min: Int?, val max: Int?) :
        CampaignCondition {
        override val depth: Int = 1
        override val nodes: Int = 1

        init {
            bounds(min, max, CampaignLimits.MAX_EVENT_COUNT)
        }
    }

    /** Inclusive bounds on whole days since the last observed purchase. */
    public data class DaysSinceLastPurchase(val min: Int?, val max: Int?) : CampaignCondition {
        override val depth: Int = 1
        override val nodes: Int = 1

        init {
            bounds(min, max, CampaignLimits.MAX_DAYS)
        }
    }

    /** A detected missed expected purchase of at least [severity]. */
    public data class NegativeEventAtLeast(val severity: NegativeEventSeverity) :
        CampaignCondition {
        override val depth: Int = 1
        override val nodes: Int = 1
    }
}

private fun composite(children: List<CampaignCondition>): Pair<Int, Int> {
    require(children.size in 1..CampaignLimits.MAX_CHILDREN)
    val depth = 1 + children.maxOf { it.depth }
    val nodes = 1 + children.sumOf { it.nodes }
    require(depth <= CampaignLimits.MAX_DEPTH && nodes <= CampaignLimits.MAX_NODES)
    return depth to nodes
}

private fun bounds(min: Int?, max: Int?, limit: Int) {
    require(min != null || max != null)
    require(min == null || min in 0..limit)
    require(max == null || max in 0..limit)
    require(min == null || max == null || min <= max)
}

/**
 * A locally evaluated campaign. [synthetic] campaigns run only against the debug sample, never
 * personal memory. Eligibility is valid in `[validFrom, validUntil)`.
 */
public data class Campaign(
    val id: String,
    val merchantId: String,
    val rule: CampaignCondition,
    val validFrom: Instant,
    val validUntil: Instant,
    val synthetic: Boolean,
) {
    init {
        // Same format the Privacy Gate accepts for campaign IDs.
        require(ID.matches(id))
        require(merchantId.isNotBlank() && merchantId.length <= 256)
        require(validFrom.isBefore(validUntil))
        require(Duration.between(validFrom, validUntil) <= CampaignLimits.MAX_VALIDITY)
    }

    private companion object {
        val ID = Regex("[A-Za-z0-9][A-Za-z0-9._:-]{0,127}")
    }
}
