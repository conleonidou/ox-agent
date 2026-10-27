package com.personalagent.domain.habits

import com.personalagent.core.model.*
import java.time.*
import org.junit.Assert.*
import org.junit.Test

class NegativeEventEngineTest {
    private val start = Instant.parse("2026-01-02T08:00:00Z")
    private val events = (0..7).map { event(it, it * 7.0) }

    private fun at(days: Double) = start.plusMillis((days * 86400000).toLong())

    private fun event(i: Int, day: Double) =
        MerchantEvent(
            "e$i",
            "coffee",
            at(day),
            EventType.PURCHASE_AT_MERCHANT,
            420,
            "EUR",
            .98,
            setOf("o$i"),
        )

    private fun analysis(day: Double, history: List<MerchantEvent> = events) =
        RelationshipEngine(Clock.fixed(at(day), ZoneOffset.UTC)).evaluate("coffee", history)

    private fun negative(day: Double) = NegativeEventEngine().evaluate(analysis(day))

    @Test
    fun dueBoundaryAndEscalation() {
        assertNull(negative(57.75 - 1.0 / 86400))
        assertEquals(NegativeEventSeverity.LOW, negative(57.75)!!.severity)
        assertEquals(at(57.75), negative(57.75)!!.expectedAt)
        assertEquals(NegativeEventSeverity.MEDIUM, negative(61.25)!!.severity)
        assertEquals(NegativeEventSeverity.HIGH, negative(70.0)!!.severity)
        assertEquals(NegativeEventSeverity.HIGH, negative(300.0)!!.severity)
    }

    @Test
    fun lapseDoesNotInventEvidenceAndKeepsStableIdentity() {
        val result = negative(84.0)!!
        assertEquals(35 * 24.0, result.gapHours, 0.0)
        assertEquals(168.0, result.expectedIntervalHours, 0.0)
        assertEquals(events.flatMap { it.observationIds }.toSet(), result.observationIds)
        assertEquals(negative(57.75)!!.id, result.id)
        assertEquals(result, negative(84.0))
        assertEquals(8, analysis(84.0)!!.relationship.features.eventCount90d)
    }

    @Test
    fun sparseAndEmptyEvidenceCannotProduceAbsence() {
        val engine = NegativeEventEngine()
        assertNull(engine.evaluate(null))
        assertNull(engine.evaluate(analysis(84.0, events.take(3))))
        assertNull(engine.evaluate(analysis(84.0, events.map { it.copy(confidence = .79) })))
    }

    @Test
    fun returnAndEvidenceDeletionClearAbsence() {
        val engine = NegativeEventEngine()
        assertNotNull(engine.evaluate(analysis(84.0)))
        assertNull(engine.evaluate(analysis(84.0, events + event(8, 84.0))))
        assertNull(engine.evaluate(analysis(84.0, events.takeLast(3))))
    }

    @Test
    fun toleranceValidation() {
        for (value in listOf(0.0, -1.0, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertThrows(IllegalArgumentException::class.java) {
                NegativeEventPolicy(minimumToleranceHours = value)
            }
        }
        assertThrows(IllegalArgumentException::class.java) {
            NegativeEventPolicy(intervalTolerance = 1.1)
        }
    }
}
