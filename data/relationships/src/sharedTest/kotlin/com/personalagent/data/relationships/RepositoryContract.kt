package com.personalagent.data.relationships

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.data.merchants.RoomMerchantRepository
import com.personalagent.data.observations.RoomObservationRepository
import com.personalagent.domain.lifegraph.ObservationConflictException
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

abstract class RepositoryContract {
    private lateinit var db: PersonalAgentDatabase
    private lateinit var observations: RoomObservationRepository
    private lateinit var merchants: RoomMerchantRepository
    private lateinit var events: RoomMerchantEventRepository
    private lateinit var relationships: RoomRelationshipRepository
    private val now = Instant.parse("2026-10-16T09:00:00.123456789Z")

    @Test
    fun computedRelationshipAndDormantStatePersistWithProvenance() = runTest {
        merchants.save(merchant())
        val start = Instant.parse("2026-01-02T08:00:00Z")
        for (i in 0..7) {
            val at = start.plusSeconds(i * 7L * 86400)
            observations.ingest(source("routine-$i", at))
            events.record(
                MerchantEvent(
                    "routine-event-$i",
                    "merchant-a",
                    at,
                    EventType.PURCHASE_AT_MERCHANT,
                    420,
                    "EUR",
                    .98,
                    setOf("routine-$i"),
                )
            )
        }
        val history = events.history("merchant-a", start)
        val evaluation = start.plusSeconds(84L * 86400)
        val analysis =
            com.personalagent.domain.habits
                .RelationshipEngine(Clock.fixed(evaluation, ZoneOffset.UTC))
                .evaluate("merchant-a", history)!!
        relationships.replace(analysis.relationship)
        assertEquals(analysis.relationship, relationships.one("merchant-a").first())
        assertEquals(RelationshipState.LAPSED, analysis.relationship.state)
        assertEquals(8, analysis.relationship.observationIds.size)
        val dormant =
            com.personalagent.domain.habits
                .RelationshipEngine(
                    Clock.fixed(evaluation.plusSeconds(200L * 86400), ZoneOffset.UTC)
                )
                .evaluate("merchant-a", history)!!
                .relationship
        relationships.replace(dormant)
        assertEquals(analysis.relationship.id, dormant.id)
        assertEquals(RelationshipState.DORMANT, relationships.one("merchant-a").first()!!.state)
        observations.delete("routine-0")
        assertNull(relationships.one("merchant-a").first())
    }

    @Test
    fun notificationPurchaseReplayAndDeletionAreIdempotent() = runTest {
        merchants.save(merchant())
        db.merchants().insertAlias(MerchantAliasEntity("CAFE", "merchant-a", 1, true))
        val sink = RoomPurchaseSink(db, Clock.fixed(now, ZoneOffset.UTC))
        val purchase =
            com.personalagent.domain.transactions.ParsedTransaction(
                "CAFE",
                420,
                "EUR",
                com.personalagent.domain.transactions.TransactionKind.PURCHASE,
                .98,
                now,
                "com.example.bank.alpha",
            )
        sink.persist("notification-test", purchase)
        sink.persist("notification-test", purchase)
        assertEquals(1, events.history("merchant-a", now.minusSeconds(1)).size)
        assertEquals(1, db.provenance().pending().size)
        observations.delete("notification-test")
        sink.persist("notification-test", purchase)
        assertTrue(events.history("merchant-a", now.minusSeconds(1)).isEmpty())
        assertNotNull(db.observations().find("notification-test")!!.deletedAt)
        sink.persist("unresolved-test", purchase.copy(merchantDescriptor = "Unknown merchant"))
        assertNotNull(db.observations().find("unresolved-test"))
        assertTrue(events.history("merchant-a", now.minusSeconds(1)).isEmpty())
    }

    private suspend fun seedRoutine() {
        merchants.save(merchant())
        for (i in 0..7) {
            val at = now.minusSeconds((84L - i * 7L) * 86400)
            observations.ingest(source("routine-$i", at))
            events.record(
                MerchantEvent(
                    "routine-event-$i",
                    "merchant-a",
                    at,
                    EventType.PURCHASE_AT_MERCHANT,
                    420,
                    "EUR",
                    .98,
                    setOf("routine-$i"),
                )
            )
        }
    }

    @Test
    fun negativeEventsAreIdempotentAndClearedOnReturn() = runBlocking {
        seedRoutine()
        val service = RoomHabitRecomputation(db, Clock.fixed(now, ZoneOffset.UTC))
        assertEquals(listOf("merchant-a"), db.provenance().pending().map { it.merchantId })
        service.recomputePending()
        val negative = service.negativeEvents().first().single()
        assertEquals(NegativeEventSeverity.HIGH, negative.severity)
        assertEquals(8, negative.observationIds.size)
        assertEquals(RelationshipState.LAPSED, relationships.one("merchant-a").first()!!.state)
        assertTrue(db.provenance().pending().isEmpty())
        service.recomputeAll()
        assertEquals(listOf(negative), service.negativeEvents().first())
        observations.ingest(source("returned", now))
        events.record(
            MerchantEvent(
                "returned-event",
                "merchant-a",
                now,
                EventType.PURCHASE_AT_MERCHANT,
                420,
                "EUR",
                .98,
                setOf("returned"),
            )
        )
        service.recomputePending()
        assertTrue(service.negativeEvents().first().isEmpty())
        assertEquals(RelationshipState.REGULAR, relationships.one("merchant-a").first()!!.state)
        assertEquals(9, events.history("merchant-a", now.minusSeconds(100L * 86400)).size)
    }

    @Test
    fun deletionInvalidatesNegativeAndRecomputesRemainingEvidence() = runBlocking {
        seedRoutine()
        val service = RoomHabitRecomputation(db, Clock.fixed(now, ZoneOffset.UTC))
        service.recomputeAll()
        observations.delete("routine-0")
        assertTrue(service.negativeEvents().first().isEmpty())
        assertNull(relationships.one("merchant-a").first())
        service.recomputePending()
        assertEquals(7, service.negativeEvents().first().single().observationIds.size)
        for (i in 1..4) observations.delete("routine-$i")
        service.recomputePending()
        assertTrue(service.negativeEvents().first().isEmpty())
        assertEquals(RelationshipState.OCCASIONAL, relationships.one("merchant-a").first()!!.state)
    }

    @Test
    fun failedNegativeWriteRollsBackAnalysisAndKeepsQueue() = runBlocking {
        seedRoutine()
        val service = RoomHabitRecomputation(db, Clock.fixed(now, ZoneOffset.UTC))
        service.recomputeAll()
        val previous = service.negativeEvents().first()
        val previousRelationship = relationships.one("merchant-a").first()
        db.provenance().enqueue(PendingRecomputationEntity("merchant-a", now))
        val later = RoomHabitRecomputation(db, Clock.fixed(now.plusSeconds(86400), ZoneOffset.UTC))
        db.openHelper.writableDatabase.execSQL(
            "CREATE TRIGGER reject_negative BEFORE INSERT ON negative_events BEGIN SELECT RAISE(ABORT, 'test failure'); END"
        )
        rejects { later.recomputePending() }
        assertEquals(previous, service.negativeEvents().first())
        assertEquals(previousRelationship, relationships.one("merchant-a").first())
        assertEquals(1, db.provenance().pending().size)
        db.openHelper.writableDatabase.execSQL("DROP TRIGGER reject_negative")
        later.recomputePending()
        assertTrue(db.provenance().pending().isEmpty())
        assertEquals(now.plusSeconds(86400), later.negativeEvents().first().single().evaluatedAt)
    }

    @Test
    fun intelligenceSnapshotsExposeSourcesAndReactToDeletion() = runBlocking {
        seedRoutine()
        val service = RoomHabitRecomputation(db, Clock.fixed(now, ZoneOffset.UTC))
        service.recomputeAll()
        val repository = RoomIntelligenceRepository(db)
        val changes =
            Channel<List<com.personalagent.domain.lifegraph.IntelligenceEntry>>(Channel.UNLIMITED)
        val job = launch { repository.observe().collect { changes.send(it) } }
        try {
            val entry = withTimeout(10000) { changes.receive() }.single()
            assertEquals(8, entry.events.size)
            assertEquals(
                entry.relationship.observationIds,
                entry.observations.map { it.candidate.id }.toSet(),
            )
            assertEquals(entry.relationship.observationIds, entry.negativeEvent!!.observationIds)
            observations.delete("routine-0")
            withTimeout(10000) { while (changes.receive().isNotEmpty()) {} }
            service.recomputePending()
            val refreshed =
                withTimeout(10000) {
                    var rows = changes.receive()
                    while (rows.isEmpty()) rows = changes.receive()
                    rows.single()
                }
            assertEquals(7, refreshed.observations.size)
            assertFalse(refreshed.observations.any { it.candidate.id == "routine-0" })
        } finally {
            job.cancelAndJoin()
            changes.close()
        }
    }

    @Test
    fun presentationDoesNotMixPendingPurchasesWithAnOlderConclusion() = runBlocking {
        seedRoutine()
        val service = RoomHabitRecomputation(db, Clock.fixed(now, ZoneOffset.UTC))
        service.recomputeAll()
        observations.ingest(source("new-purchase", now))
        events.record(
            MerchantEvent(
                "new-event",
                "merchant-a",
                now,
                EventType.PURCHASE_AT_MERCHANT,
                420,
                "EUR",
                .98,
                setOf("new-purchase"),
            )
        )
        val repository = RoomIntelligenceRepository(db)
        val pending = repository.observe().first().single()
        assertEquals(8, pending.events.size)
        assertEquals(RelationshipState.LAPSED, pending.relationship.state)
        service.recomputePending()
        val updated = repository.observe().first().single()
        assertEquals(9, updated.events.size)
        assertEquals(RelationshipState.REGULAR, updated.relationship.state)
        assertNull(updated.negativeEvent)
    }

    @Test
    fun agentMessagesAreOrderedIdempotentAndDeletedWithTheirEvidence() = runTest {
        merchants.save(merchant())
        observations.ingest(source("source-a"))
        observations.ingest(source("source-b"))
        val ids = ArrayDeque((1..10).map { "m$it" })
        val repo =
            RoomAgentConversationRepository(db, Clock.fixed(now, ZoneOffset.UTC)) {
                ids.removeFirst()
            }
        val nudge =
            com.personalagent.domain.agent.AgentMessageDraft(
                com.personalagent.domain.agent.AgentRole.AGENT,
                com.personalagent.domain.agent.AgentMessageKind.NUDGE,
                "It's been a while.",
                "merchant-a",
                setOf("source-a"),
                "nudge:n1",
            )
        val question =
            com.personalagent.domain.agent.AgentMessageDraft(
                com.personalagent.domain.agent.AgentRole.USER,
                com.personalagent.domain.agent.AgentMessageKind.QUESTION,
                "How often do I go?",
            )
        val answer =
            nudge.copy(
                kind = com.personalagent.domain.agent.AgentMessageKind.ANSWER,
                evidence = setOf("source-b"),
                topic = null,
            )
        repo.append(listOf(question, nudge))
        repo.append(listOf(nudge, answer))
        assertEquals(
            listOf("How often do I go?", "It's been a while.", "It's been a while."),
            repo.observe().first().map { it.text },
        )
        assertEquals(1, repo.observe().first().count { it.topic == "nudge:n1" })
        // Recomputation clears relationship analysis but keeps conversation history.
        GraphTransactions(db).clearAnalysis("merchant-a")
        assertEquals(3, repo.observe().first().size)
        // Deleting the nudge's evidence deletes the nudge; the answer relies on other evidence.
        observations.delete("source-a")
        assertEquals(
            listOf("m1", "m4"),
            repo.observe().first().map { it.id.removePrefix("agent-message:") },
        )
        // Missing or deleted evidence is rejected atomically.
        try {
            repo.append(listOf(question, nudge.copy(topic = "nudge:n2")))
            fail("Deleted evidence accepted")
        } catch (_: IllegalArgumentException) {}
        assertEquals(2, repo.observe().first().size)
    }

    @Test
    fun smsOptInsAreEncryptedReceiptsAndSentMessagesAreTrackedOnce() = runTest {
        val cipher =
            object : com.personalagent.domain.privacy.SummaryCipher {
                override fun encrypt(text: String, binding: String) =
                    (binding + "|" + text.reversed()).toByteArray()

                override fun decrypt(ciphertext: ByteArray, binding: String): String {
                    val value = ciphertext.toString(Charsets.UTF_8)
                    require(value.startsWith("$binding|"))
                    return value.removePrefix("$binding|").reversed()
                }
            }
        val clock = Clock.fixed(now, ZoneOffset.UTC)
        val optIns = RoomSelfMessagingRepository(db, cipher, clock)
        assertNull(optIns.active())
        try {
            optIns.optIn("+357 99 123456")
            fail("Unnormalized number accepted")
        } catch (_: IllegalArgumentException) {}
        val first = optIns.optIn("+35799123456")
        assertEquals(first, optIns.active())
        assertFalse(
            db.smsConsents()
                .active()!!
                .phoneCiphertext
                .toString(Charsets.UTF_8)
                .contains("35799123456")
        )
        val second = optIns.optIn("+35799000000")
        assertNotEquals(first.id, second.id)
        assertEquals(second, optIns.observe().first())
        optIns.optOut()
        assertNull(optIns.active())
        db.openHelper.readableDatabase
            .query(
                "SELECT COUNT(*) FROM sms_consents WHERE length(phoneCiphertext) > 0 OR revokedAt IS NULL"
            )
            .use {
                assertTrue(it.moveToFirst())
                assertEquals(0, it.getInt(0))
            }

        val repo = RoomAgentConversationRepository(db, clock)
        repo.append(
            listOf(
                com.personalagent.domain.agent.AgentMessageDraft(
                    com.personalagent.domain.agent.AgentRole.AGENT,
                    com.personalagent.domain.agent.AgentMessageKind.DIGEST,
                    "Summary",
                ),
                com.personalagent.domain.agent.AgentMessageDraft(
                    com.personalagent.domain.agent.AgentRole.USER,
                    com.personalagent.domain.agent.AgentMessageKind.QUESTION,
                    "Hi?",
                ),
            )
        )
        val kinds =
            setOf(
                com.personalagent.domain.agent.AgentMessageKind.DIGEST,
                com.personalagent.domain.agent.AgentMessageKind.QUESTION,
            )
        val pending = repo.unsent(kinds, now)
        assertEquals(listOf("Summary"), pending.map { it.text })
        assertTrue(repo.unsent(kinds, now.plusNanos(1)).isEmpty())
        repo.markSent(pending.single().id)
        repo.markSent(pending.single().id)
        assertTrue(repo.unsent(kinds, now).isEmpty())
        assertEquals(now, db.agentMessages().find(pending.single().id)!!.smsSentAt)
    }

    @Before
    fun setUp() {
        db =
            Room.inMemoryDatabaseBuilder(
                    ApplicationProvider.getApplicationContext<Context>(),
                    PersonalAgentDatabase::class.java,
                )
                .build()
        observations = RoomObservationRepository(db, Clock.fixed(now, ZoneOffset.UTC))
        merchants = RoomMerchantRepository(db)
        events = RoomMerchantEventRepository(db)
        relationships = RoomRelationshipRepository(db)
    }

    @After
    fun tearDown() {
        db.close()
    }

    private fun source(id: String = "source-a", at: Instant = now) =
        ObservationCandidate(
            id,
            SignalSource.SYNTHETIC,
            at,
            "com.example.bank",
            mapOf("merchant" to "Fictional Coffee", "currency" to "EUR", "amount_minor" to "420"),
            0.97,
        )

    private fun merchant(id: String = "merchant-a") =
        Merchant(id, "Fictional Coffee", "FICTIONAL COFFEE", resolutionConfidence = 0.95)

    private fun event(
        id: String = "event-a",
        merchantId: String = "merchant-a",
        sources: Set<String> = setOf("source-a"),
    ) =
        MerchantEvent(
            id,
            merchantId,
            now,
            EventType.PURCHASE_AT_MERCHANT,
            420,
            "EUR",
            0.94,
            sources,
        )

    private fun relationship(
        id: String = "relationship-a",
        merchantId: String = "merchant-a",
        sources: Set<String> = setOf("source-a"),
    ) =
        MerchantRelationship(
            id,
            merchantId,
            now.minusSeconds(3600),
            now,
            RelationshipType.REGULAR,
            RelationshipState.REGULAR,
            0.96,
            now,
            RelationshipFeatures(4, 8, 9, 168.0, 3.0, 5, 0.9),
            sources,
        )

    private suspend fun seed() {
        merchants.save(merchant())
        observations.ingest(source())
    }

    private suspend fun rejects(block: suspend () -> Unit) {
        var rejected = false
        try {
            block()
        } catch (_: Exception) {
            rejected = true
        }
        assertTrue("Expected rejection", rejected)
    }

    @Test
    fun observationsRoundTripNanosecondsAndStableOrdering() = runBlocking {
        observations.ingest(source("b"))
        observations.ingest(source("a"))
        observations.ingest(source("older", now.minusNanos(1)))
        val rows = observations.recent(3).first()
        assertEquals(listOf("a", "b", "older"), rows.map { it.candidate.id })
        assertEquals(source("a"), rows.first().candidate)
        assertEquals(now, rows.first().receivedAt)
        assertEquals(1, observations.recent(1).first().size)
    }

    @Test
    fun identicalConcurrentRetriesAreIdempotentButConflictsFail() = runBlocking {
        coroutineScope {
            (1..12).map { async(Dispatchers.Default) { observations.ingest(source()) } }.awaitAll()
        }
        assertEquals(1, observations.recent(10).first().size)
        try {
            observations.ingest(source().copy(normalized = mapOf("amount_minor" to "999")))
            fail("Conflicting ID accepted")
        } catch (_: ObservationConflictException) {
            /* expected */
        }
        assertEquals(source(), observations.recent(10).first().single().candidate)
    }

    @Test
    fun aliasesAreUniqueAndForeignKeysProtectOwnership() = runBlocking {
        rejects { merchants.addAlias(MerchantAlias("CAFE", "missing")) }
        merchants.save(merchant())
        merchants.save(merchant("merchant-b"))
        val alias = MerchantAlias("CAFE", "merchant-a")
        merchants.addAlias(alias)
        merchants.addAlias(alias)
        rejects { merchants.addAlias(alias.copy(merchantId = "merchant-b")) }
        assertEquals(merchant(), merchants.findByAlias("CAFE"))
        merchants.save(merchant().copy(displayName = "Updated name"))
        assertEquals("Updated name", merchants.findByAlias("CAFE")?.displayName)
    }

    @Test
    fun eventsHaveCompleteProvenanceAndInclusiveChronologicalHistory() = runBlocking {
        seed()
        observations.ingest(source("source-b"))
        val a = event(sources = setOf("source-a", "source-b"))
        val b =
            event("event-b")
                .copy(occurredAt = now.plusNanos(1), amountMinor = null, currency = null)
        events.record(b)
        events.record(a)
        assertEquals(listOf(a, b), events.history("merchant-a", now))
        assertEquals(listOf(b), events.history("merchant-a", now.plusNanos(1)))
        assertTrue(events.history("missing", now).isEmpty())
        rejects { events.record(a) }
        assertEquals(2, events.history("merchant-a", now).size)
    }

    @Test
    fun missingProvenanceOrMerchantCannotLeavePartialRecords() = runBlocking {
        seed()
        rejects { events.record(event(sources = setOf("missing"))) }
        rejects { events.record(event(merchantId = "missing")) }
        assertNull(db.provenance().record("event-a"))
        assertTrue(db.provenance().edges("event-a").isEmpty())
        assertTrue(events.history("merchant-a", now).isEmpty())
        rejects {
            GraphTransactions(db)
                .recordEvent(
                    MerchantEventEntity(
                        "empty",
                        "merchant-a",
                        now,
                        "PURCHASE_AT_MERCHANT",
                        1,
                        "EUR",
                        1.0,
                    ),
                    emptySet(),
                )
        }
    }

    @Test
    fun relationshipFlowEmitsCompleteSnapshotsAndDeletion() = runBlocking {
        seed()
        val updates = Channel<MerchantRelationship?>(Channel.UNLIMITED)
        val job = launch { relationships.one("merchant-a").collect { updates.send(it) } }
        try {
            assertNull(withTimeout(5000) { updates.receive() })
            val first = relationship()
            relationships.replace(first)
            assertEquals(first, withTimeout(5000) { updates.receive() })
            val next =
                first.copy(
                    state = RelationshipState.LAPSED,
                    features = first.features.copy(eventCount30d = 0),
                )
            relationships.replace(next)
            assertEquals(next, withTimeout(5000) { updates.receive() })
            observations.delete("source-a")
            assertNull(withTimeout(5000) { updates.receive() })
        } finally {
            job.cancelAndJoin()
            updates.close()
        }
    }

    @Test
    fun replacementRemovesOldFeaturesAndProvenanceWithoutDeletingEvents() = runBlocking {
        seed()
        observations.ingest(source("source-b"))
        events.record(event())
        val first = relationship()
        relationships.replace(first)
        val second =
            first.copy(
                id = "relationship-b",
                observationIds = setOf("source-b"),
                features = first.features.copy(medianIntervalHours = null),
            )
        relationships.replace(second)
        assertEquals(second, relationships.all().first().single())
        assertNull(db.provenance().record(first.id))
        assertTrue(db.provenance().edges(first.id).isEmpty())
        assertEquals(1, events.history("merchant-a", now).size)
        rejects { relationships.replace(second.copy(observationIds = setOf("missing"))) }
        assertEquals(second, relationships.one("merchant-a").first())
    }

    @Test
    fun derivedIdCollisionCannotDestroyAnExistingRelationshipOrEvent() = runBlocking {
        seed()
        events.record(event())
        relationships.replace(relationship())
        rejects { relationships.replace(relationship(id = "event-a")) }
        assertEquals(relationship(), relationships.one("merchant-a").first())
        assertEquals(listOf(event()), events.history("merchant-a", now))
    }

    @Test
    fun deletionScrubsAndInvalidatesAllAffectedMerchantsOnly() = runBlocking {
        seed()
        observations.ingest(source("source-b"))
        merchants.save(merchant("merchant-b"))
        merchants.save(merchant("merchant-c"))
        events.record(event())
        events.record(event("event-b", "merchant-b", setOf("source-a", "source-b")))
        events.record(event("event-c", "merchant-c", setOf("source-b")))
        relationships.replace(relationship())
        relationships.replace(
            relationship("relationship-b", "merchant-b", setOf("source-a", "source-b"))
        )
        relationships.replace(relationship("relationship-c", "merchant-c", setOf("source-b")))
        observations.delete("source-a")
        observations.delete("source-a")
        observations.delete("unknown")
        val tombstone = db.observations().find("source-a")!!
        assertEquals(now, tombstone.deletedAt)
        assertEquals("{}", tombstone.normalizedPayloadJson)
        assertNull(tombstone.rawTextCiphertext)
        assertNull(tombstone.sourcePackage)
        assertEquals(listOf("source-b"), observations.recent(10).first().map { it.candidate.id })
        assertEquals(listOf("merchant-c"), relationships.all().first().map { it.merchantId })
        assertTrue(events.history("merchant-a", now).isEmpty())
        assertTrue(events.history("merchant-b", now).isEmpty())
        assertEquals(1, events.history("merchant-c", now).size)
        assertEquals(
            setOf("merchant-a", "merchant-b", "merchant-c"),
            db.provenance().pending().map { it.merchantId }.toSet(),
        )
        rejects { observations.ingest(source()) }
        rejects { relationships.replace(relationship()) }
        rejects { events.record(event()) }
        assertTrue(db.provenance().edges("event-a").isEmpty())
    }

    @Test
    fun relationshipOrderingUsesLastSeenAndMerchantTieBreak() = runBlocking {
        seed()
        merchants.save(merchant("merchant-b"))
        merchants.save(merchant("merchant-c"))
        relationships.replace(relationship("b", "merchant-b"))
        relationships.replace(relationship("a", "merchant-a"))
        relationships.replace(
            relationship("c", "merchant-c").copy(lastSeenAt = now.minusSeconds(1))
        )
        assertEquals(
            listOf("merchant-a", "merchant-b", "merchant-c"),
            relationships.all().first().map { it.merchantId },
        )
    }

    @Test
    fun lateSqlFailureRollsBackRelationshipReplacementAndDeletion() = runBlocking {
        seed()
        relationships.replace(relationship())
        events.record(event())
        db.openHelper.writableDatabase.execSQL(
            "CREATE TRIGGER reject_edge BEFORE INSERT ON provenance_edges BEGIN SELECT RAISE(ABORT, 'test failure'); END"
        )
        rejects { relationships.replace(relationship().copy(state = RelationshipState.LAPSED)) }
        assertEquals(relationship(), relationships.one("merchant-a").first())
        assertEquals(
            listOf("source-a"),
            db.provenance().edges("relationship-a").map { it.sourceId },
        )
        db.openHelper.writableDatabase.execSQL("DROP TRIGGER reject_edge")
        db.provenance().clearPending("merchant-a")
        db.openHelper.writableDatabase.execSQL(
            "CREATE TRIGGER reject_queue BEFORE INSERT ON pending_recomputations BEGIN SELECT RAISE(ABORT, 'test failure'); END"
        )
        rejects { observations.delete("source-a") }
        assertNull(db.observations().find("source-a")!!.deletedAt)
        assertEquals(source(), observations.recent(1).first().single().candidate)
        assertEquals(relationship(), relationships.one("merchant-a").first())
        assertEquals(listOf(event()), events.history("merchant-a", now))
        assertTrue(db.provenance().pending().isEmpty())
    }

    @Test
    fun normalizedPayloadRoundTripsEscapesUnicodeAndEmptyValues() = runBlocking {
        val input =
            source()
                .copy(
                    normalized = mapOf("merchant" to "Καφές ☕", "quote" to "a\"b\nc", "empty" to "")
                )
        observations.ingest(input)
        assertEquals(input, observations.recent(1).first().single().candidate)
    }

    @Test
    fun tombstoneDoesNotRetainOriginalSignalTiming() = runBlocking {
        observations.ingest(source(at = now.minusSeconds(86400)))
        observations.delete("source-a")
        val deleted = db.observations().find("source-a")!!
        assertEquals("DELETED", deleted.sourceType)
        assertEquals(now, deleted.occurredAt)
        assertEquals(now, deleted.receivedAt)
        assertEquals(now, deleted.deletedAt)
    }
}
