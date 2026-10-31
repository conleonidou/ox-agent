package com.personalagent.domain.habits

import com.personalagent.benchmark.SyntheticFixtures
import com.personalagent.core.model.EventType
import com.personalagent.core.model.MerchantEvent
import com.personalagent.core.testing.GoldenFixtures
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Random
import org.junit.Test

/**
 * Golden fixtures for the TypeScript relationship and negative-event engines
 * (mobile/src/core/habits).
 */
class HabitsGoldenExport {
    private val hour = 3_600_000L
    private val day = 24 * hour
    private val start = Instant.parse("2026-01-02T08:00:00Z").toEpochMilli()

    private data class Scenario(val name: String, val events: List<MerchantEvent>)

    private fun event(
        i: Int,
        at: Long,
        confidence: Double = .98,
        type: EventType = EventType.PURCHASE_AT_MERCHANT,
        id: String = "e$i",
        observations: Set<String> = setOf("o$i"),
    ) = MerchantEvent(id, "m", Instant.ofEpochMilli(at), type, null, null, confidence, observations)

    private fun series(times: List<Long>, confidence: Double = .98) =
        times.mapIndexed { i, t -> event(i, t, confidence) }

    private fun scenarios(): List<Scenario> {
        val random = Random(20261031)
        val coffee =
            SyntheticFixtures.bundled("coffee-lab-weekly").transactions.map {
                it.occurredAt.toEpochMilli()
            }
        val weekly = List(8) { start + it * 7 * day }
        val list =
            mutableListOf(
                Scenario("coffee-lab-fixture-0.98", series(coffee)),
                Scenario("coffee-lab-fixture-0.80", series(coffee, .80)),
                Scenario("coffee-lab-fixture-0.79", series(coffee, .79)),
                Scenario("weekly-8", series(weekly)),
                Scenario("single", series(listOf(start))),
                Scenario("two", series(listOf(start, start + 3 * day))),
                Scenario("three-weekly", series(weekly.take(3))),
                Scenario("four-weekly", series(weekly.take(4))),
                Scenario("daily-10", series(List(10) { start + it * day })),
                Scenario("monthly-6", series(List(6) { start + it * 30 * day })),
                Scenario("too-slow-cadence", series(List(5) { start + it * 200 * day })),
                Scenario(
                    "simultaneous-pairs",
                    weekly.flatMapIndexed { i, t -> listOf(event(2 * i, t), event(2 * i + 1, t)) },
                ),
                Scenario(
                    "mixed-low-confidence",
                    weekly.mapIndexed { i, t -> event(i, t, if (i % 3 == 0) .79 else .9) },
                ),
                Scenario(
                    "possible-visits",
                    weekly.mapIndexed { i, t ->
                        event(
                            i,
                            t,
                            type =
                                if (i % 2 == 0) EventType.POSSIBLE_VISIT
                                else EventType.VISIT_AND_PURCHASE,
                        )
                    },
                ),
                Scenario("duplicate-ids", series(weekly) + series(weekly.take(3))),
                Scenario(
                    "shared-observations",
                    weekly.mapIndexed { i, t -> event(i, t, observations = setOf("o$i", "shared")) },
                ),
                Scenario(
                    "sub-millisecond-free-offsets",
                    series(weekly.mapIndexed { i, t -> t + i * 1_234L }),
                ),
            )
        repeat(24) { s ->
            val n = 4 + random.nextInt(14)
            val base = (1 + random.nextInt(14)) * day
            var t = start
            val times = mutableListOf<Long>()
            repeat(n) {
                times += t
                val jitter =
                    if (s % 3 == 0) random.nextInt(48) * hour else random.nextInt(12) * hour
                t += base + jitter - (if (random.nextBoolean()) jitter / 2 else 0)
            }
            val confidences = List(n) { listOf(.98, .9, .85, .8, .81)[random.nextInt(5)] }
            list +=
                Scenario("random-$s", times.mapIndexed { i, at -> event(i, at, confidences[i]) })
        }
        repeat(6) { s ->
            val n = 3 + random.nextInt(10)
            var t = start
            val times =
                List(n) {
                    t.also { t += (1 + random.nextInt(60)) * day + random.nextInt(24) * hour }
                }
            list += Scenario("irregular-$s", series(times))
        }
        return list
    }

    private val offsets =
        listOf(
            0L,
            hour,
            day,
            3 * day,
            7 * day,
            9 * day,
            12 * day,
            25 * day,
            40 * day,
            200 * day,
            800 * day,
        )

    private fun analysisRow(a: RelationshipAnalysis?) =
        a?.let {
            val r = it.relationship
            val f = r.features
            linkedMapOf(
                "id" to r.id,
                "state" to r.state.name,
                "type" to r.relationshipType.name,
                "confidence" to r.confidence,
                "firstSeenMillis" to r.firstSeenAt.toEpochMilli(),
                "lastSeenMillis" to r.lastSeenAt.toEpochMilli(),
                "updatedAtMillis" to r.updatedAt.toEpochMilli(),
                "counts" to listOf(f.eventCount30d, f.eventCount90d, f.eventCount365d),
                "medianIntervalHours" to f.medianIntervalHours,
                "intervalMadHours" to f.intervalMadHours,
                "dominantDayOfWeek" to f.dominantDayOfWeek,
                "regularityScore" to f.regularityScore,
                "hoursSinceLastEvent" to it.hoursSinceLastEvent,
                "intervalVarianceHoursSquared" to it.intervalVarianceHoursSquared,
                "expectedIntervalHours" to it.expectedIntervalHours,
                "riskAfterHours" to it.riskAfterHours,
                "lapseAfterHours" to it.lapseAfterHours,
                "reason" to it.reason,
                "observationIds" to r.observationIds.sorted(),
            )
        }

    @Test
    fun goldenFixtureMatchesTheKotlinEngines() {
        val all = scenarios()
        val cases = mutableListOf<Map<String, Any?>>()
        all.forEachIndexed { s, scenario ->
            val last = scenario.events.maxOf { it.occurredAt.toEpochMilli() }
            val times =
                offsets.map { last + it } +
                    listOf(scenario.events.minOf { it.occurredAt.toEpochMilli() } - day)
            for (now in times) {
                val engine =
                    RelationshipEngine(Clock.fixed(Instant.ofEpochMilli(now), ZoneOffset.UTC))
                val analysis = engine.evaluate("m", scenario.events)
                val negative = NegativeEventEngine().evaluate(analysis)
                cases +=
                    linkedMapOf(
                        "scenario" to s,
                        "nowMillis" to now,
                        "analysis" to analysisRow(analysis),
                        "negative" to
                            negative?.let {
                                linkedMapOf(
                                    "id" to it.id,
                                    "expectedAtMillis" to it.expectedAt.toEpochMilli(),
                                    "evaluatedAtMillis" to it.evaluatedAt.toEpochMilli(),
                                    "expectedIntervalHours" to it.expectedIntervalHours,
                                    "gapHours" to it.gapHours,
                                    "confidence" to it.confidence,
                                    "severity" to it.severity.name,
                                    "observationIds" to it.observationIds.sorted(),
                                )
                            },
                    )
            }
        }
        val conflicting = listOf(event(0, start), event(0, start + day))
        val conflictError =
            runCatching {
                    RelationshipEngine(
                            Clock.fixed(Instant.ofEpochMilli(start + 2 * day), ZoneOffset.UTC)
                        )
                        .evaluate("m", conflicting)
                }
                .exceptionOrNull()
                ?.message
        GoldenFixtures.check(
            "habits.json",
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by HabitsGoldenExport (domain:habits). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "eventFields" to
                    listOf("id", "occurredAtMillis", "eventType", "confidence", "observationIds"),
                "scenarios" to
                    all.map { s ->
                        linkedMapOf(
                            "name" to s.name,
                            "events" to
                                s.events.map {
                                    listOf(
                                        it.id,
                                        it.occurredAt.toEpochMilli(),
                                        it.eventType.name,
                                        it.confidence,
                                        it.observationIds.sorted(),
                                    )
                                },
                        )
                    },
                "cases" to cases,
                "conflictingEvents" to
                    linkedMapOf(
                        "events" to
                            conflicting.map {
                                listOf(
                                    it.id,
                                    it.occurredAt.toEpochMilli(),
                                    it.eventType.name,
                                    it.confidence,
                                    it.observationIds.sorted(),
                                )
                            },
                        "nowMillis" to start + 2 * day,
                        "error" to conflictError,
                    ),
            ),
        )
    }
}
