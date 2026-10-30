package com.personalagent.domain.agent

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.IntelligenceEntry
import com.personalagent.domain.lifegraph.IntelligenceRepository
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AgentConversationTest {
    private val now = Instant.parse("2026-03-27T08:00:00Z")

    private fun entry(
        id: String,
        name: String,
        state: RelationshipState = RelationshipState.REGULAR,
        severity: NegativeEventSeverity? = null,
        confidence: Double = .9,
        daysAgo: Long = 35,
    ): IntelligenceEntry {
        val last = now.minus(Duration.ofDays(daysAgo))
        val obs = (1..3).map { "$id-obs-$it" }
        return IntelligenceEntry(
            Merchant(id, name, name.uppercase(), resolutionConfidence = .9),
            MerchantRelationship(
                "rel-$id",
                id,
                last.minus(Duration.ofDays(60)),
                last,
                RelationshipType.REGULAR,
                state,
                confidence,
                now,
                RelationshipFeatures(0, 8, 8, 168.0, 6.0, 5, .8),
                obs.toSet(),
            ),
            emptyList(),
            obs.map {
                Observation(
                    ObservationCandidate(it, SignalSource.SYNTHETIC, last, null, emptyMap(), .9),
                    last,
                )
            },
            severity?.let {
                NegativeEvent(
                    "neg-$id",
                    id,
                    last.plus(Duration.ofDays(7)),
                    now,
                    168.0,
                    672.0,
                    .9,
                    it,
                    setOf("$id-neg"),
                )
            },
        )
    }

    private class Store : AgentConversationRepository {
        val flow = MutableStateFlow<List<AgentMessage>>(emptyList())
        var at = Instant.parse("2026-03-27T08:00:00Z")

        override fun observe() = flow

        override suspend fun append(drafts: List<AgentMessageDraft>) {
            val topics = flow.value.mapNotNull { it.topic }.toMutableSet()
            flow.value +=
                drafts
                    .filter { it.topic == null || topics.add(it.topic) }
                    .mapIndexed { i, d ->
                        AgentMessage(
                            "m${flow.value.size + i}",
                            d.role,
                            d.kind,
                            d.text,
                            d.merchantId,
                            d.topic,
                            d.modelPhrased,
                            at,
                        )
                    }
        }
    }

    private fun conversation(
        entries: List<IntelligenceEntry>,
        store: Store = Store(),
        clock: Instant = now,
        phraser: AnswerPhraser? = null,
    ) =
        AgentConversation(
            store,
            object : IntelligenceRepository {
                override fun observe() = flowOf(entries)
            },
            Clock.fixed(clock, ZoneOffset.UTC),
            sample = true,
            phraser = phraser,
        )

    @Test
    fun nudgesFollowSeverityDedupeAndSpacing() = runBlocking {
        val store = Store()
        val entries =
            listOf(
                entry("a", "Alpha Bakery", RelationshipState.AT_RISK, NegativeEventSeverity.MEDIUM),
                entry("b", "Coffee Lab", RelationshipState.LAPSED, NegativeEventSeverity.HIGH),
                entry("c", "Corner Shop", RelationshipState.AT_RISK, NegativeEventSeverity.LOW),
            )
        conversation(entries, store).refresh()
        val nudges = store.flow.value.filter { it.kind == AgentMessageKind.NUDGE }
        assertEquals(1, nudges.size)
        assertEquals(
            "It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.",
            nudges.single().text,
        )
        assertEquals("nudge:neg-b", nudges.single().topic)
        // Same day: spacing blocks a second nudge; the digest is not repeated either.
        val before = store.flow.value.size
        conversation(entries, store, now.plus(Duration.ofHours(23))).refresh()
        assertEquals(before, store.flow.value.size)
        // Next day: the next most severe nudge; never the same negative event, never LOW.
        store.at = now.plus(Duration.ofHours(25))
        conversation(entries, store, now.plus(Duration.ofHours(25))).refresh()
        conversation(entries, store, now.plus(Duration.ofHours(50))).refresh()
        assertEquals(
            listOf("nudge:neg-b", "nudge:neg-a"),
            store.flow.value.filter { it.kind == AgentMessageKind.NUDGE }.map { it.topic },
        )
    }

    @Test
    fun unreliableEvidenceProducesNoProactiveMessages() = runBlocking {
        val store = Store()
        conversation(
                listOf(
                    entry(
                        "a",
                        "Alpha Bakery",
                        severity = NegativeEventSeverity.HIGH,
                        confidence = .5,
                    )
                ),
                store,
            )
            .refresh()
        assertTrue(store.flow.value.isEmpty())
    }

    @Test
    fun weeklyDigestIsOrderedLimitedAndOneMerchantPerMessage() = runBlocking {
        val store = Store()
        val entries =
            listOf(
                entry("r", "Regular Deli"),
                entry("l", "Lapsed Gym", RelationshipState.LAPSED),
                entry("k", "Risky Cafe", RelationshipState.AT_RISK),
                entry("n", "New Books", RelationshipState.NEW),
                entry("o", "Odd Florist", RelationshipState.OCCASIONAL),
                entry("d", "Dormant Bar", RelationshipState.DORMANT),
            )
        conversation(entries, store).refresh()
        val digest = store.flow.value.filter { it.kind == AgentMessageKind.DIGEST }
        assertEquals("Your weekly summary: 5 routines I'm following.", digest.first().text)
        assertNull(digest.first().merchantId)
        assertEquals(listOf("k", "l", "r", "o", "n"), digest.drop(1).map { it.merchantId })
        assertEquals("Risky Cafe: at risk, 0 purchases in the last 30 days.", digest[1].text)
        conversation(entries, store, now.plus(Duration.ofDays(6))).refresh()
        assertEquals(6, store.flow.value.count { it.kind == AgentMessageKind.DIGEST })
        store.at = now.plus(Duration.ofDays(7))
        conversation(entries, store, now.plus(Duration.ofDays(7))).refresh()
        assertEquals(12, store.flow.value.count { it.kind == AgentMessageKind.DIGEST })
    }

    @Test
    fun questionsAreGroundedBeforeAnyModelIsAsked() = runBlocking {
        val asked = mutableListOf<String>()
        val phraser = AnswerPhraser { q, e ->
            asked += "${e.merchant.id}:$q"
            null
        }
        val entries =
            listOf(
                entry("b", "Coffee Lab", RelationshipState.LAPSED),
                entry("c", "Coffee Lab Annex"),
                entry("w", "Weak Shop", confidence = .5),
            )
        val store = Store()
        val agent = conversation(entries, store, phraser = phraser)
        agent.ask("How often do I go to the gym?")
        agent.ask("what about coffee lab annex")
        agent.ask("Tell me about Coffee")
        agent.ask("And weak shop?")
        val replies = store.flow.value.filter { it.role == AgentRole.AGENT }.map { it.text }
        assertEquals(
            "Which merchant do you mean? Use its name as it appears in your timeline.",
            replies[0],
        )
        assertEquals(
            "Coffee Lab Annex: regular. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.",
            replies[1],
        )
        assertEquals(
            "Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.",
            replies[2],
        )
        assertEquals("I don't have enough reliable evidence about Weak Shop yet.", replies[3])
        // The most specific full name wins; the model is asked only after grounding, never for
        // unmatched or weak-evidence questions.
        assertEquals(listOf("c:what about coffee lab annex", "b:Tell me about Coffee"), asked)
        assertTrue(
            store.flow.value.filter { it.role == AgentRole.USER }.all { it.merchantId == null }
        )
    }

    @Test
    fun ambiguousNamesAskForClarificationAndPhrasedAnswersAreLabelled() = runBlocking {
        val store = Store()
        val agent =
            conversation(
                listOf(entry("b", "Coffee Lab"), entry("x", "Coffee Lab")),
                store,
                phraser = { _, e -> "You're a regular at ${e.merchant.displayName}." },
            )
        agent.ask("coffee lab?")
        val reply = store.flow.value.last()
        assertEquals("That matches more than one merchant. Use the full name, please.", reply.text)
        val single = Store()
        conversation(
                listOf(entry("b", "Coffee Lab")),
                single,
                phraser = { _, e -> "You're a regular at ${e.merchant.displayName}." },
            )
            .ask("Coffee Lab?")
        assertEquals("You're a regular at Coffee Lab.", single.flow.value.last().text)
        assertTrue(single.flow.value.last().modelPhrased)
        assertEquals("b", single.flow.value.last().merchantId)
    }

    @Test
    fun draftsEnforceEvidenceAndBounds() {
        assertThrows(IllegalArgumentException::class.java) {
            AgentMessageDraft(AgentRole.AGENT, AgentMessageKind.NUDGE, "x", merchantId = "m")
        }
        assertThrows(IllegalArgumentException::class.java) {
            AgentMessageDraft(AgentRole.USER, AgentMessageKind.QUESTION, "x", "m", setOf("o"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            AgentMessageDraft(AgentRole.AGENT, AgentMessageKind.NOTE, " ")
        }
        assertThrows(IllegalArgumentException::class.java) {
            runBlocking { conversation(emptyList()).ask("x".repeat(501)) }
        }
    }
}
