package com.personalagent.benchmark

import com.personalagent.core.model.*
import com.personalagent.core.testing.*
import com.personalagent.domain.lifegraph.*
import java.time.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Test

class FixtureReplayTest {
    private val scenario = SyntheticFixtures.bundled("coffee-lab-weekly")

    private fun json(): JsonObject =
        Json.parseToJsonElement(
                checkNotNull(javaClass.getResourceAsStream("/fixtures/coffee-lab-weekly.json"))
                    .bufferedReader()
                    .use { it.readText() }
            )
            .jsonObject

    @Test
    fun coffeeLabDemo() = runTest {
        val clock = MutableClock(scenario.startAt)
        val graph = InMemoryLifeGraph(clock)
        val replay = FixtureReplay(graph.observations)
        scenario.checkpoints.forEachIndexed { index, checkpoint ->
            clock.advance(Duration.between(clock.instant(), checkpoint))
            val ids = replay.replay(scenario, checkpoint)
            assertEquals(minOf(index + 1, 8), ids.size)
            assertEquals(ids.size, graph.observations.recent(100).first().size)
            println("Week ${index + 1}: ${clock.instant()} — ${ids.size} synthetic observations")
        }
        val stored = graph.observations.recent(100).first()
        assertEquals(
            Duration.ofDays(35),
            Duration.between(stored.first().candidate.occurredAt, clock.instant()),
        )
        assertTrue(stored.all { it.receivedAt == it.candidate.occurredAt })
        assertTrue(stored.all { it.candidate.source == SignalSource.SYNTHETIC })
        assertTrue(
            stored.all {
                it.candidate.normalized.keys ==
                    setOf("type", "merchant_descriptor", "amount_minor", "currency")
            }
        )
        assertTrue(graph.relationships.all().first().isEmpty())
        assertTrue(
            scenario.transactions.all {
                it.occurredAt.atOffset(ZoneOffset.UTC).dayOfWeek == DayOfWeek.FRIDAY
            }
        )
    }

    @Test
    fun sameInputAndClockProduceExactlySameObservations() = runTest {
        suspend fun run(): List<Observation> {
            val graph = InMemoryLifeGraph(Clock.fixed(scenario.endAt, ZoneOffset.UTC))
            val replay = FixtureReplay(graph.observations)
            replay.replay(scenario, scenario.endAt)
            val original = graph.observations.recent(100).first()
            replay.replay(scenario, scenario.endAt)
            assertEquals(original, graph.observations.recent(100).first())
            return original
        }
        assertEquals(run(), run())
    }

    @Test
    fun cutoffExcludesFutureAndIncludesExactBoundary() = runTest {
        val graph = InMemoryLifeGraph(Clock.fixed(scenario.endAt, ZoneOffset.UTC))
        val replay = FixtureReplay(graph.observations)
        assertTrue(replay.replay(scenario, scenario.startAt).isEmpty())
        assertTrue(
            replay
                .replay(scenario, scenario.transactions.first().occurredAt.minusNanos(1))
                .isEmpty()
        )
        assertEquals(1, replay.replay(scenario, scenario.transactions.first().occurredAt).size)
        try {
            replay.replay(scenario, scenario.endAt.plusSeconds(1))
            fail()
        } catch (_: IllegalArgumentException) {}
    }

    @Test
    fun unorderedInputAndEqualTimesHaveStableOrder() = runTest {
        val root = json()
        val rows =
            root.getValue("transactions").jsonArray.reversed().map {
                JsonObject(it.jsonObject + ("occurred_at" to JsonPrimitive("2026-01-02T08:00:00Z")))
            }
        val loaded =
            SyntheticFixtures.decode(
                JsonObject(root + ("transactions" to JsonArray(rows))).toString()
            )
        val graph = InMemoryLifeGraph(Clock.fixed(loaded.endAt, ZoneOffset.UTC))
        assertEquals(
            (1..8).map { "synthetic:coffee-lab-weekly-v1:txn-${it.toString().padStart(3, '0')}" },
            FixtureReplay(graph.observations).replay(loaded, loaded.endAt),
        )
    }

    @Test
    fun invalidDocumentsFailBeforeReplay() {
        val root = json()
        val rows = root.getValue("transactions").jsonArray
        val row = rows.first().jsonObject
        val expected = row.getValue("expected").jsonObject
        fun changedRow(change: Pair<String, JsonElement>): JsonObject =
            JsonObject(root + ("transactions" to JsonArray(listOf(JsonObject(row + change)))))
        val invalid =
            listOf(
                JsonObject(root + ("schema_version" to JsonPrimitive(2))),
                JsonObject(root + ("schema_version" to JsonPrimitive("1"))),
                JsonObject(root + ("unknown" to JsonPrimitive(true))),
                JsonObject(root - "id"),
                JsonObject(root + ("id" to JsonPrimitive("../escape"))),
                JsonObject(root + ("transactions" to JsonArray(listOf(row, row)))),
                JsonObject(root + ("transactions" to JsonArray(emptyList()))),
                JsonObject(
                    root +
                        ("checkpoints" to
                            JsonArray(root.getValue("checkpoints").jsonArray.reversed()))
                ),
                changedRow("occurred_at" to JsonPrimitive("2025-01-01T00:00:00Z")),
                changedRow("occurred_at" to JsonPrimitive("not-a-time")),
                changedRow("source_package" to JsonPrimitive("com.real.bank")),
            ) +
                listOf(
                        "amount_minor" to JsonPrimitive(-1),
                        "amount_minor" to JsonPrimitive(4.2),
                        "amount_minor" to JsonPrimitive("420"),
                        "amount_minor" to JsonPrimitive("9223372036854775808"),
                        "confidence" to JsonPrimitive(1.1),
                        "currency" to JsonPrimitive("eur"),
                        "merchant_descriptor" to JsonPrimitive(" "),
                    )
                    .map { changedRow("expected" to JsonObject(expected + it)) }
        invalid.forEachIndexed { i, doc ->
            try {
                SyntheticFixtures.decode(doc.toString())
                fail("Accepted invalid document $i")
            } catch (_: RuntimeException) {}
        }
        try {
            SyntheticFixtures.decode("{")
            fail()
        } catch (_: RuntimeException) {}
    }

    @Test
    fun fixtureCoverageAndRawTextIsolation() = runTest {
        val fixtures = SyntheticFixtures.bundled("fictional-banks")
        assertEquals(3, fixtures.transactions.map { it.sourcePackage }.toSet().size)
        assertEquals(10, fixtures.transactions.map { it.merchantDescriptor }.toSet().size)
        val graph = InMemoryLifeGraph(Clock.fixed(fixtures.endAt, ZoneOffset.UTC))
        FixtureReplay(graph.observations).replay(fixtures, fixtures.endAt)
        assertEquals(10, graph.observations.recent(100).first().size)
        assertTrue(
            graph.observations.recent(100).first().none {
                it.candidate.normalized.values.any { value -> value.contains("*1234") }
            }
        )
    }

    @Test
    fun partialFailureCanRetryButCannotResurrectDeletedEvidence() = runTest {
        val graph = InMemoryLifeGraph(Clock.fixed(scenario.endAt, ZoneOffset.UTC))
        var attempts = 0
        val failing =
            object : ObservationRepository by graph.observations {
                override suspend fun ingest(candidate: ObservationCandidate): String {
                    if (++attempts == 4) throw CancellationException("Simulated cancellation")
                    return graph.observations.ingest(candidate)
                }
            }
        try {
            FixtureReplay(failing).replay(scenario, scenario.endAt)
            fail()
        } catch (_: CancellationException) {}
        assertEquals(3, graph.observations.recent(100).first().size)
        val replay = FixtureReplay(graph.observations)
        val ids = replay.replay(scenario, scenario.endAt)
        assertEquals(8, graph.observations.recent(100).first().size)
        graph.observations.delete(ids.first())
        try {
            replay.replay(scenario, scenario.endAt)
            fail()
        } catch (_: ObservationConflictException) {}
        assertEquals(7, graph.observations.recent(100).first().size)
    }

    @Test
    fun changedStableIdPayloadIsRejected() = runTest {
        val graph = InMemoryLifeGraph(Clock.fixed(scenario.endAt, ZoneOffset.UTC))
        val replay = FixtureReplay(graph.observations)
        replay.replay(scenario, scenario.endAt)
        val modified = SyntheticFixtures.decode(json().toString().replace("420", "421"))
        try {
            replay.replay(modified, modified.endAt)
            fail()
        } catch (_: ObservationConflictException) {}
        assertTrue(
            graph.observations.recent(100).first().all {
                it.candidate.normalized["amount_minor"] == "420"
            }
        )
    }
}
