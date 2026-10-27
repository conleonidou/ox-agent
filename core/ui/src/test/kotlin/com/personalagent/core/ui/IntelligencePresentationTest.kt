package com.personalagent.core.ui

import com.personalagent.core.model.*
import com.personalagent.domain.habits.*
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.*
import org.junit.Assert.*
import org.junit.Test

class IntelligencePresentationTest {
    private fun entry(count: Int = 8): IntelligenceEntry {
        val start = Instant.parse("2026-01-02T08:00:00Z")
        val events =
            (0 until count).map {
                MerchantEvent(
                    "e$it",
                    "coffee",
                    start.plusSeconds(it * 7L * 86400),
                    EventType.PURCHASE_AT_MERCHANT,
                    420,
                    "EUR",
                    .98,
                    setOf("o$it"),
                )
            }
        val result =
            RelationshipEngine(Clock.fixed(start.plusSeconds(84L * 86400), ZoneOffset.UTC))
                .evaluate("coffee", events)!!
        return IntelligenceEntry(
            Merchant("coffee", "Coffee Lab", "COFFEE LAB", resolutionConfidence = 1.0),
            result.relationship,
            events,
            emptyList(),
            NegativeEventEngine().evaluate(result),
        )
    }

    @Test
    fun explanationUsesEvaluationDateAndActualThresholds() {
        val entry = entry()
        assertEquals("35 days", entry.recency())
        assertTrue(entry.explanation().contains("8 supporting observations"))
        assertTrue(entry.explanation().contains("learned interval is 7 days"))
        assertTrue(entry.explanation().contains("lapse threshold of 21 days"))
        assertEquals("27 Mar 2026, 08:00 UTC", date(entry.relationship.updatedAt))
    }

    @Test
    fun sparseHistoryDoesNotClaimARegularPattern() {
        assertTrue(entry(2).explanation().contains("has not been established"))
        assertEquals("Not established", interval(null))
    }

    @Test
    fun formatPreservesSmallIntervalsAndUnknownValues() {
        assertEquals("0 hours", interval(0.0))
        assertEquals("1.5 hours", interval(1.5))
        assertEquals("7 days", interval(168.0))
        assertEquals("At risk", stateLabel(RelationshipState.AT_RISK))
        assertEquals("80%", confidence(.8))
    }
}
