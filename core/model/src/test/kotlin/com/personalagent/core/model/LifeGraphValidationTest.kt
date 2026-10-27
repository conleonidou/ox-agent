package com.personalagent.core.model

import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class LifeGraphValidationTest {
    @Test
    fun rejectsInvalidFeaturesAndConfidence() {
        val invalid =
            listOf<() -> Unit>(
                { RelationshipFeatures(-1, 0, 0, null, null, null, 0.0) },
                { RelationshipFeatures(5, 4, 3, null, null, null, 0.0) },
                { RelationshipFeatures(0, 0, 0, 0.0, null, null, 0.0) },
                { RelationshipFeatures(0, 0, 0, null, Double.NaN, null, 0.0) },
                { RelationshipFeatures(0, 0, 0, null, null, 8, 0.0) },
                {
                    Merchant(
                        displayName = "Test",
                        normalizedName = "TEST",
                        resolutionConfidence = Double.NaN,
                    )
                },
            )
        invalid.forEach { action ->
            try {
                action()
                fail("Invalid domain value accepted")
            } catch (_: IllegalArgumentException) {}
        }
    }

    @Test
    fun eventCannotLoseProvenanceOrHavePartialMoney() {
        val now = Instant.parse("2026-01-01T00:00:00Z")
        val event =
            MerchantEvent(
                merchantId = "m",
                occurredAt = now,
                eventType = EventType.PURCHASE_AT_MERCHANT,
                confidence = 0.9,
                observationIds = setOf("o"),
            )
        try {
            event.copy(observationIds = emptySet())
            fail()
        } catch (_: IllegalArgumentException) {}
        try {
            event.copy(amountMinor = 1)
            fail()
        } catch (_: IllegalArgumentException) {}
    }

    @Test
    fun persistentInstantsRejectUnsupportedYears() {
        try {
            validateInstant(Instant.MIN)
            fail()
        } catch (_: IllegalArgumentException) {}
    }
}
