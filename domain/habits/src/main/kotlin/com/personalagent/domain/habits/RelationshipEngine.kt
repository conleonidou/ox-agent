package com.personalagent.domain.habits

import com.personalagent.core.model.*
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID
import kotlin.math.abs
import kotlin.math.max

public data class HabitPolicy(
    val minimumEventConfidence: Double = .80,
    val minimumRegularEvents: Int = 4,
    val minimumRegularity: Double = .65,
    val minimumRelationshipConfidence: Double = .80,
    val riskRatio: Double = 1.75,
    val lapseRatio: Double = 3.0,
    val minimumRiskHours: Double = 48.0,
    val minimumLapseHours: Double = 72.0,
    val maximumCadenceHours: Double = 180.0 * 24,
    val dormantAfterLapseHours: Double = 180.0 * 24,
    val intervalTolerance: Double = .25,
    val intervalWeight: Double = .80,
) {
    init {
        require(
            listOf(
                    minimumEventConfidence,
                    minimumRegularity,
                    minimumRelationshipConfidence,
                    intervalTolerance,
                    intervalWeight,
                )
                .all { it.isFinite() && it in 0.0..1.0 }
        )
        require(minimumRegularEvents >= 4)
        require(
            listOf(
                    riskRatio,
                    lapseRatio,
                    minimumRiskHours,
                    minimumLapseHours,
                    maximumCadenceHours,
                    dormantAfterLapseHours,
                )
                .all { it.isFinite() && it > 0 }
        )
        require(lapseRatio > riskRatio && minimumLapseHours >= minimumRiskHours)
    }
}

public data class RelationshipAnalysis(
    val relationship: MerchantRelationship,
    val hoursSinceLastEvent: Double,
    val intervalVarianceHoursSquared: Double?,
    val expectedIntervalHours: Double?,
    val riskAfterHours: Double?,
    val lapseAfterHours: Double?,
    val reason: String,
)

/**
 * Reconstructs state solely from the supplied evidence and injected time; no writes or scheduling.
 */
public class RelationshipEngine(
    private val clock: Clock,
    private val zone: ZoneId = ZoneOffset.UTC,
    private val policy: HabitPolicy = HabitPolicy(),
) {
    public fun evaluate(merchantId: String, events: List<MerchantEvent>): RelationshipAnalysis? {
        require(merchantId.isNotBlank())
        val now = clock.instant()
        validateInstant(now)
        require(events.all { it.merchantId == merchantId })
        val unique =
            events
                .groupBy { it.id }
                .map { (_, copies) ->
                    require(copies.all { it == copies.first() }) { "Conflicting merchant event ID" }
                    copies.first()
                }
        val eligible =
            unique
                .filter {
                    it.occurredAt <= now &&
                        it.eventType != EventType.POSSIBLE_VISIT &&
                        it.confidence >= policy.minimumEventConfidence
                }
                .sortedWith(compareBy<MerchantEvent> { it.occurredAt }.thenBy { it.id })
        if (eligible.isEmpty()) return null
        val stats = statistics(eligible)
        // Prefix reconstruction permits retrospective replay and drops regularity after evidence
        // deletion.
        var learned: Stats? = null
        for (size in policy.minimumRegularEvents..eligible.size) {
            // Do not partially evaluate a group of simultaneous purchases.
            if (size < eligible.size && eligible[size - 1].occurredAt == eligible[size].occurredAt)
                continue
            val prefix = statistics(eligible.take(size))
            if (
                prefix.distinctTimes >= policy.minimumRegularEvents &&
                    prefix.median != null &&
                    prefix.median <= policy.maximumCadenceHours &&
                    prefix.regularity >= policy.minimumRegularity &&
                    prefix.confidence >= policy.minimumRelationshipConfidence
            )
                learned = prefix
        }
        val last = eligible.last().occurredAt
        val gap = hours(last, now)
        val cadence = learned?.median
        val risk = cadence?.let { max(policy.minimumRiskHours, policy.riskRatio * it) }
        val lapse = cadence?.let { max(policy.minimumLapseHours, policy.lapseRatio * it) }
        val state =
            when {
                learned != null && gap > lapse!! + policy.dormantAfterLapseHours ->
                    RelationshipState.DORMANT
                learned != null && gap >= lapse!! -> RelationshipState.LAPSED
                learned != null && gap >= risk!! -> RelationshipState.AT_RISK
                learned != null -> RelationshipState.REGULAR
                eligible.size < 2 -> RelationshipState.NEW
                else -> RelationshipState.OCCASIONAL
            }
        val type =
            when {
                learned != null -> RelationshipType.REGULAR
                eligible.size < 2 -> RelationshipType.NEW
                else -> RelationshipType.OCCASIONAL
            }
        fun count(days: Long): Int =
            eligible.count { Duration.between(it.occurredAt, now) < Duration.ofDays(days) }
        val features =
            RelationshipFeatures(
                count(30),
                count(90),
                count(365),
                stats.median,
                stats.mad,
                stats.weekday,
                stats.regularity,
            )
        val id =
            UUID.nameUUIDFromBytes("merchant-relationship:$merchantId".toByteArray(Charsets.UTF_8))
                .toString()
        val relationship =
            MerchantRelationship(
                id,
                merchantId,
                eligible.first().occurredAt,
                last,
                type,
                state,
                stats.confidence,
                now,
                features,
                eligible.flatMap { it.observationIds }.toSet(),
            )
        return RelationshipAnalysis(
            relationship,
            gap,
            stats.variance,
            cadence,
            risk,
            lapse,
            when (state) {
                RelationshipState.NEW -> "INSUFFICIENT_EVENTS"
                RelationshipState.OCCASIONAL -> "NO_SUPPORTED_REGULAR_ROUTINE"
                RelationshipState.REGULAR -> "WITHIN_EXPECTED_ROUTINE"
                RelationshipState.AT_RISK -> "RISK_GAP_REACHED"
                RelationshipState.LAPSED -> "LAPSE_GAP_REACHED"
                RelationshipState.DORMANT -> "DORMANT_GAP_EXCEEDED"
                RelationshipState.RETURNED -> error("Legacy state is not emitted")
            },
        )
    }

    private data class Stats(
        val distinctTimes: Int,
        val median: Double?,
        val mad: Double?,
        val variance: Double?,
        val weekday: Int?,
        val regularity: Double,
        val confidence: Double,
    )

    private fun statistics(events: List<MerchantEvent>): Stats {
        val times = events.map { it.occurredAt }.distinct()
        val intervals = times.zipWithNext { a, b -> hours(a, b) }
        val median = intervals.takeIf { it.isNotEmpty() }?.let(::median)
        val mad = median?.let { m -> median(intervals.map { abs(it - m) }) }
        val mean = intervals.takeIf { it.isNotEmpty() }?.average()
        val variance = mean?.let { m -> intervals.map { (it - m) * (it - m) }.average() }
        val weekdays = times.groupingBy { it.atZone(zone).dayOfWeek.value }.eachCount()
        val most = weekdays.values.max()
        val winners = weekdays.filterValues { it == most }.keys
        val weekday = winners.singleOrNull()
        val intervalScore =
            if (median == null) 0.0
            else
                intervals
                    .count { abs(it - median) <= policy.intervalTolerance * median }
                    .toDouble() / intervals.size / (1 + mad!! / median)
        val regularity =
            if (median == null) 0.0
            else
                policy.intervalWeight * intervalScore +
                    (1 - policy.intervalWeight) * most / times.size
        val confidence =
            // Decimal accumulation preserves exact threshold values such as eight 0.80 scores.
            events
                .map { java.math.BigDecimal.valueOf(it.confidence) }
                .reduce(java.math.BigDecimal::add)
                .divide(
                    java.math.BigDecimal.valueOf(events.size.toLong()),
                    java.math.MathContext.DECIMAL128,
                )
                .toDouble() *
                (times.size.toDouble() / policy.minimumRegularEvents).coerceAtMost(1.0)
        return Stats(
            times.size,
            median,
            mad,
            variance,
            weekday,
            regularity.coerceIn(0.0, 1.0),
            confidence.coerceIn(0.0, 1.0),
        )
    }

    private fun median(values: List<Double>): Double {
        val sorted = values.sorted()
        val mid = sorted.size / 2
        return if (sorted.size % 2 == 1) sorted[mid] else (sorted[mid - 1] + sorted[mid]) / 2
    }

    private fun hours(a: Instant, b: Instant): Double {
        val duration = Duration.between(a, b)
        return duration.seconds / 3600.0 + duration.nano / 3_600_000_000_000.0
    }
}
