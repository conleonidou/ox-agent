package com.personalagent.domain.habits

import com.personalagent.benchmark.SyntheticFixtures
import com.personalagent.core.model.*
import com.personalagent.core.testing.MutableClock
import java.time.*
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class RelationshipEngineTest {
    private val start = Instant.parse("2026-01-02T08:00:00Z")

    private fun at(days: Double): Instant = start.plusMillis((days * 86_400_000).toLong())

    private fun event(index: Int, days: Double, confidence: Double = .98) =
        MerchantEvent(
            "event-$index",
            "coffee",
            at(days),
            EventType.PURCHASE_AT_MERCHANT,
            420,
            "EUR",
            confidence,
            setOf("observation-$index"),
        )

    private fun engine(days: Double, zone: ZoneId = ZoneOffset.UTC) =
        RelationshipEngine(Clock.fixed(at(days), ZoneOffset.UTC), zone)

    @Test
    fun goldenTimelines() {
        val rows =
            Json.parseToJsonElement(
                    checkNotNull(javaClass.getResourceAsStream("/habit-timelines.json"))
                        .bufferedReader()
                        .use { it.readText() }
                )
                .jsonArray
        assertTrue(rows.size >= 20)
        for (item in rows) {
            val row = item.jsonObject
            val events =
                row.getValue("event_days").jsonArray.mapIndexed { i, d ->
                    event(i, d.jsonPrimitive.double)
                }
            val result =
                engine(row.getValue("now_day").jsonPrimitive.double).evaluate("coffee", events)!!
            assertEquals(
                row.getValue("id").jsonPrimitive.content,
                row.getValue("expected_state").jsonPrimitive.content,
                result.relationship.state.name,
            )
            assertEquals(
                events.flatMap { it.observationIds }.toSet(),
                result.relationship.observationIds,
            )
        }
    }

    @Test
    fun coffeeLabReplayAdvancesWithoutInventedObservations() {
        val fixture = SyntheticFixtures.bundled("coffee-lab-weekly")
        val clock = MutableClock(fixture.startAt)
        val engine = RelationshipEngine(clock)
        var lastId: String? = null
        for ((i, checkpoint) in fixture.checkpoints.withIndex()) {
            clock.advance(Duration.between(clock.instant(), checkpoint))
            val events =
                fixture.transactions
                    .filter { it.occurredAt <= checkpoint }
                    .map {
                        MerchantEvent(
                            "event-${it.id}",
                            "coffee",
                            it.occurredAt,
                            EventType.PURCHASE_AT_MERCHANT,
                            it.amountMinor,
                            it.currency,
                            .98,
                            setOf("synthetic:${fixture.id}:${it.id}"),
                        )
                    }
            val analysis = engine.evaluate("coffee", events)!!
            val expected =
                when (i) {
                    0 -> RelationshipState.NEW
                    1,
                    2 -> RelationshipState.OCCASIONAL
                    9 -> RelationshipState.AT_RISK
                    10,
                    11,
                    12 -> RelationshipState.LAPSED
                    else -> RelationshipState.REGULAR
                }
            assertEquals("Week ${i+1}", expected, analysis.relationship.state)
            if (lastId != null) assertEquals(lastId, analysis.relationship.id)
            lastId = analysis.relationship.id
            if (i == 12) {
                assertEquals(35 * 24.0, analysis.hoursSinceLastEvent, 0.0)
                assertEquals(168.0, analysis.expectedIntervalHours!!, 0.0)
                assertEquals(8, analysis.relationship.features.eventCount90d)
                assertEquals(8, analysis.relationship.observationIds.size)
                assertEquals(RelationshipType.REGULAR, analysis.relationship.relationshipType)
            }
        }
    }

    @Test
    fun mediansMadVarianceCountsAndRecencyAreExact() {
        val analysis =
            engine(28.0).evaluate("coffee", listOf(event(0, 0.0), event(1, 7.0), event(2, 21.0)))!!
        assertEquals(252.0, analysis.relationship.features.medianIntervalHours!!, 0.0)
        assertEquals(84.0, analysis.relationship.features.intervalMadHours!!, 0.0)
        assertEquals(7056.0, analysis.intervalVarianceHoursSquared!!, 0.0)
        assertEquals(168.0, analysis.hoursSinceLastEvent, 0.0)
        assertEquals(5, analysis.relationship.features.dominantDayOfWeek)
        assertEquals(at(0.0), analysis.relationship.firstSeenAt)
        assertEquals(at(21.0), analysis.relationship.lastSeenAt)
        val windows =
            engine(365.0)
                .evaluate(
                    "coffee",
                    listOf(event(0, 0.0), event(1, 275.0), event(2, 335.0), event(3, 365.0)),
                )!!
                .relationship
                .features
        assertEquals(1, windows.eventCount30d)
        assertEquals(2, windows.eventCount90d)
        assertEquals(3, windows.eventCount365d)
    }

    @Test
    fun duplicatesOrderingFilteringAndConflicts() {
        val events = (0..3).map { event(it, it * 7.0) }
        val engine = engine(21.0)
        val expected = engine.evaluate("coffee", events)
        val noise =
            listOf(
                event(9, 20.0, .79),
                event(10, 20.0).copy(eventType = EventType.POSSIBLE_VISIT),
                event(11, 50.0),
            )
        assertEquals(expected, engine.evaluate("coffee", events.reversed() + events + noise))
        assertNull(engine.evaluate("coffee", noise))
        try {
            engine.evaluate("coffee", events + events.first().copy(confidence = .9))
            fail()
        } catch (_: IllegalArgumentException) {}
        try {
            engine.evaluate("coffee", events + event(12, 0.0).copy(merchantId = "other"))
            fail()
        } catch (_: IllegalArgumentException) {}
    }

    @Test
    fun sparseSimultaneousAndDeletedEvidenceCannotLapse() {
        val events = (0..3).map { event(it, it * 7.0) }
        assertEquals(
            RelationshipState.LAPSED,
            engine(60.0).evaluate("coffee", events)!!.relationship.state,
        )
        val reduced = engine(60.0).evaluate("coffee", events.dropLast(1))!!
        assertEquals(RelationshipState.OCCASIONAL, reduced.relationship.state)
        assertEquals(RelationshipType.OCCASIONAL, reduced.relationship.relationshipType)
        val simultaneous = engine(60.0).evaluate("coffee", (0..9).map { event(it, 0.0) })!!
        assertNull(simultaneous.expectedIntervalHours)
        assertEquals(RelationshipState.OCCASIONAL, simultaneous.relationship.state)
    }

    @Test
    fun riskLapseAndDormancyBoundaries() {
        val events = (0..3).map { event(it, it * 7.0) }
        fun state(days: Double, seconds: Long = 0) =
            RelationshipEngine(Clock.fixed(at(days).plusSeconds(seconds), ZoneOffset.UTC))
                .evaluate("coffee", events)!!
                .relationship
                .state
        assertEquals(RelationshipState.REGULAR, state(33.25, -1))
        assertEquals(RelationshipState.AT_RISK, state(33.25))
        assertEquals(RelationshipState.AT_RISK, state(42.0, -1))
        assertEquals(RelationshipState.LAPSED, state(42.0))
        assertEquals(RelationshipState.LAPSED, state(222.0))
        assertEquals(RelationshipState.DORMANT, state(222.0, 1))
    }

    @Test
    fun weekdayUsesExplicitZoneAndTiesStayUnknown() {
        val event = event(0, 0.0).copy(occurredAt = Instant.parse("2026-01-02T23:30:00Z"))
        assertEquals(
            5,
            engine(1.0).evaluate("coffee", listOf(event))!!.relationship.features.dominantDayOfWeek,
        )
        assertEquals(
            6,
            engine(1.0, ZoneId.of("Asia/Nicosia"))
                .evaluate("coffee", listOf(event))!!
                .relationship
                .features
                .dominantDayOfWeek,
        )
        assertNull(
            engine(2.0)
                .evaluate("coffee", listOf(event(0, 0.0), event(1, 1.0)))!!
                .relationship
                .features
                .dominantDayOfWeek
        )
    }

    @Test
    fun daylightSavingAndOutliersDoNotInventLapses() {
        val zone = ZoneId.of("Asia/Nicosia")
        val base = ZonedDateTime.of(2026, 3, 6, 10, 0, 0, 0, zone)
        val events =
            (0..7).map {
                event(it, it * 7.0).copy(occurredAt = base.plusWeeks(it.toLong()).toInstant())
            }
        val current = events.last().occurredAt
        val analysis =
            RelationshipEngine(Clock.fixed(current, ZoneOffset.UTC), zone)
                .evaluate("coffee", events)!!
        assertEquals(RelationshipState.REGULAR, analysis.relationship.state)
        assertEquals(168.0, analysis.expectedIntervalHours!!, 0.0)
        assertEquals(0.0, analysis.relationship.features.intervalMadHours!!, 0.0)
        val outlier =
            engine(63.0)
                .evaluate(
                    "coffee",
                    listOf(0.0, 7.0, 14.0, 21.0, 56.0, 63.0).mapIndexed { i, d -> event(i, d) },
                )!!
        assertEquals(168.0, outlier.expectedIntervalHours!!, 0.0)
        assertEquals(0.0, outlier.relationship.features.intervalMadHours!!, 0.0)
        assertTrue(outlier.intervalVarianceHoursSquared!! > 0)
    }

    @Test
    fun confidenceAndPolicyValidation() {
        assertNull(engine(1.0).evaluate("coffee", listOf(event(0, 0.0, .79))))
        val events = (0..3).map { event(it, it * 7.0, .80) }
        assertEquals(
            RelationshipState.REGULAR,
            engine(21.0).evaluate("coffee", events)!!.relationship.state,
        )
        assertEquals(
            .8,
            engine(21.0).evaluate("coffee", events)!!.relationship.confidence,
            0.000001,
        )
        try {
            HabitPolicy(minimumRegularEvents = 1)
            fail()
        } catch (_: IllegalArgumentException) {}
        try {
            HabitPolicy(lapseRatio = 1.0)
            fail()
        } catch (_: IllegalArgumentException) {}
        try {
            HabitPolicy(minimumRegularity = Double.NaN)
            fail()
        } catch (_: IllegalArgumentException) {}
    }
}
