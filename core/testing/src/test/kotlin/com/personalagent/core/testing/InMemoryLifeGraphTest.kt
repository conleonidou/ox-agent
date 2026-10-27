package com.personalagent.core.testing

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.ObservationConflictException
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first
import org.junit.Assert.*
import org.junit.Test

class InMemoryLifeGraphTest {
    private val now = Instant.parse("2026-10-16T09:00:00Z")

    private fun graph() = InMemoryLifeGraph(Clock.fixed(now, ZoneOffset.UTC))

    private fun source(id: String = "o") =
        ObservationCandidate(
            id,
            SignalSource.SYNTHETIC,
            now,
            normalized = mapOf("amount_minor" to "1"),
            confidence = 1.0,
        )

    private suspend fun seed(g: InMemoryLifeGraph) {
        g.observations.ingest(source())
        g.merchants.save(Merchant("m", "Test", "TEST", resolutionConfidence = 1.0))
    }

    private fun relationship() =
        MerchantRelationship(
            "r",
            "m",
            now,
            now,
            RelationshipType.NEW,
            RelationshipState.NEW,
            1.0,
            now,
            RelationshipFeatures(1, 1, 1, null, null, null, 0.0),
            setOf("o"),
        )

    @Test
    fun concurrentRetryAndDeletionHaveRoomSemantics() = runBlocking {
        val g = graph()
        seed(g)
        coroutineScope { (1..10).map { async { g.observations.ingest(source()) } }.awaitAll() }
        assertEquals(1, g.observations.recent(10).first().size)
        g.relationships.replace(relationship())
        g.events.record(
            MerchantEvent(
                "e",
                "m",
                now,
                EventType.PURCHASE_AT_MERCHANT,
                confidence = 1.0,
                observationIds = setOf("o"),
            )
        )
        g.observations.delete("o")
        assertNull(g.relationships.one("m").first())
        assertTrue(g.events.history("m", now).isEmpty())
        assertEquals(setOf("m"), g.pendingRecomputations.first())
        try {
            g.observations.ingest(source())
            fail()
        } catch (_: ObservationConflictException) {}
    }

    @Test
    fun invalidReplacementPreservesPreviousSnapshot() = runBlocking {
        val g = graph()
        seed(g)
        g.relationships.replace(relationship())
        try {
            g.relationships.replace(relationship().copy(observationIds = setOf("missing")))
            fail()
        } catch (_: IllegalArgumentException) {}
        assertEquals(relationship(), g.relationships.one("m").first())
        try {
            g.observations.ingest(source().copy(confidence = 0.5))
            fail()
        } catch (_: ObservationConflictException) {}
        assertEquals(1.0, g.observations.recent(1).first().single().candidate.confidence, 0.0)
    }

    @Test
    fun storageSnapshotsMutableInputAndPreservesAliasOwnership() = runBlocking {
        val g = graph()
        seed(g)
        val fields = mutableMapOf("value" to "original")
        g.observations.ingest(source("b").copy(normalized = fields))
        fields["value"] = "changed"
        assertEquals(
            "original",
            g.observations
                .recent(10)
                .first()
                .first { it.candidate.id == "b" }
                .candidate
                .normalized["value"],
        )
        val alias = MerchantAlias("ALIAS", "m")
        g.merchants.addAlias(alias)
        g.merchants.addAlias(alias)
        assertEquals("m", g.merchants.findByAlias("ALIAS")?.id)
    }
}
