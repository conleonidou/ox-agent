package com.personalagent.domain.habits

import com.personalagent.core.model.*
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

public data class NegativeEventPolicy(
    val minimumToleranceHours: Double = 24.0,
    val intervalTolerance: Double = .25,
) {
    init {
        require(minimumToleranceHours.isFinite() && minimumToleranceHours > 0)
        require(intervalTolerance.isFinite() && intervalTolerance in 0.0..1.0)
    }
}

public class NegativeEventEngine(private val policy: NegativeEventPolicy = NegativeEventPolicy()) {
    public fun evaluate(analysis: RelationshipAnalysis?): NegativeEvent? {
        if (analysis == null) return null
        val interval = analysis.expectedIntervalHours ?: return null
        val risk = analysis.riskAfterHours ?: return null
        val due =
            min(
                risk,
                interval + max(policy.minimumToleranceHours, interval * policy.intervalTolerance),
            )
        if (analysis.hoursSinceLastEvent < due) return null
        val r = analysis.relationship
        val severity =
            when (r.state) {
                RelationshipState.REGULAR -> NegativeEventSeverity.LOW
                RelationshipState.AT_RISK -> NegativeEventSeverity.MEDIUM
                RelationshipState.LAPSED,
                RelationshipState.DORMANT -> NegativeEventSeverity.HIGH
                else -> return null
            }
        return NegativeEvent(
            UUID.nameUUIDFromBytes("missed-purchase:${r.merchantId}".toByteArray(Charsets.UTF_8))
                .toString(),
            r.merchantId,
            r.lastSeenAt.plusNanos((due * 3_600_000_000_000.0).toLong()),
            r.updatedAt,
            interval,
            analysis.hoursSinceLastEvent,
            r.confidence,
            severity,
            r.observationIds.toSet(),
        )
    }
}
