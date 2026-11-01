package com.personalagent.domain.agent

import com.personalagent.core.model.Merchant
import com.personalagent.core.model.MerchantRelationship
import com.personalagent.core.model.NegativeEvent
import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.Observation
import com.personalagent.core.model.ObservationCandidate
import com.personalagent.core.model.RelationshipFeatures
import com.personalagent.core.model.RelationshipState
import com.personalagent.core.model.RelationshipType
import com.personalagent.core.model.SignalSource
import com.personalagent.core.testing.GoldenFixtures
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.Instant
import java.util.Random
import org.junit.Test

/** Golden fixtures for the TypeScript agent composer (mobile/src/core/agent). */
class AgentGoldenExport {
    private val hour = 3_600_000L
    private val day = 24 * hour
    private val base = Instant.parse("2026-03-27T08:00:00Z").toEpochMilli()

    /** The fields of an [IntelligenceEntry] the composer reads, as written to the fixture. */
    private data class Spec(
        val id: String,
        val name: String,
        val state: RelationshipState,
        val confidence: Double,
        val lastSeenMillis: Long,
        val counts: List<Int>,
        val observations: List<Pair<String, SignalSource>>,
        val relationshipObservations: List<String>,
        val negative: Neg?,
    )

    private data class Neg(
        val id: String,
        val merchantId: String,
        val severity: NegativeEventSeverity,
        val expectedAtMillis: Long,
        val expectedIntervalHours: Double,
        val observationIds: List<String>,
    )

    private fun build(s: Spec): IntelligenceEntry {
        val last = Instant.ofEpochMilli(s.lastSeenMillis)
        val updated = Instant.ofEpochMilli(maxOf(s.lastSeenMillis, base))
        return IntelligenceEntry(
            Merchant(s.id, s.name, s.name.uppercase(), resolutionConfidence = .9),
            MerchantRelationship(
                "rel-${s.id}",
                s.id,
                last.minusMillis(60 * day),
                last,
                RelationshipType.REGULAR,
                s.state,
                s.confidence,
                updated,
                RelationshipFeatures(s.counts[0], s.counts[1], s.counts[2], 168.0, 6.0, 5, .8),
                s.relationshipObservations.toSet(),
            ),
            emptyList(),
            s.observations.map { (id, source) ->
                Observation(ObservationCandidate(id, source, last, null, emptyMap(), .9), last)
            },
            s.negative?.let {
                NegativeEvent(
                    it.id,
                    it.merchantId,
                    Instant.ofEpochMilli(it.expectedAtMillis),
                    Instant.ofEpochMilli(maxOf(it.expectedAtMillis, base)),
                    it.expectedIntervalHours,
                    1.0,
                    .9,
                    it.severity,
                    it.observationIds.toSet(),
                )
            },
        )
    }

    private fun spec(
        id: String,
        name: String,
        state: RelationshipState = RelationshipState.REGULAR,
        severity: NegativeEventSeverity? = null,
        confidence: Double = .9,
        daysAgo: Long = 35,
        source: SignalSource = SignalSource.SYNTHETIC,
        intervalHours: Double = 168.0,
        counts: List<Int> = listOf(0, 8, 8),
    ): Spec {
        val obs = (1..3).map { "$id-obs-$it" }
        val last = base - daysAgo * day
        return Spec(
            id,
            name,
            state,
            confidence,
            last,
            counts,
            obs.map { it to source },
            obs,
            severity?.let {
                Neg("neg-$id", id, it, last + 7 * day, intervalHours, listOf("$id-neg"))
            },
        )
    }

    private val named =
        listOf(
            spec("b", "Coffee Lab", RelationshipState.LAPSED, NegativeEventSeverity.HIGH),
            spec("c", "Coffee Lab Annex"),
            spec("x", "Coffee Lab"),
            spec("w", "Weak Shop", confidence = .5),
            spec("e", "Edge Cafe", confidence = .8, severity = NegativeEventSeverity.MEDIUM),
            spec("f", "Floor Cafe", confidence = .79, severity = NegativeEventSeverity.HIGH),
            spec("a", "Alpha Bakery", RelationshipState.AT_RISK, NegativeEventSeverity.MEDIUM),
            spec("l", "Low Corner", RelationshipState.AT_RISK, NegativeEventSeverity.LOW),
            spec("t", "Tea Room", source = SignalSource.TRANSACTION_NOTIFICATION),
            spec("u", "Café Ñandú", RelationshipState.RETURNED),
            spec("s", "ΣΟΦΙΑ Taverna", RelationshipState.OCCASIONAL),
            spec("p", "The Pub & Grill", RelationshipState.NEW, counts = listOf(2, 3, 4)),
            spec("m", "Mercado 24", RelationshipState.DORMANT),
            spec("z", "Bar"),
            spec("h", "Half Day", severity = NegativeEventSeverity.HIGH, intervalHours = 12.0),
            spec("q", "Quick Stop", severity = NegativeEventSeverity.HIGH, intervalHours = 11.9),
            spec("y", "Future Shop", severity = NegativeEventSeverity.HIGH, daysAgo = -2),
            spec("o", "Odd Merchant", severity = NegativeEventSeverity.HIGH).let {
                it.copy(negative = it.negative!!.copy(merchantId = "other"))
            },
            spec("v", "Vague Records").let {
                it.copy(relationshipObservations = it.relationshipObservations.drop(1))
            },
            spec("g", "Green Grocer", severity = NegativeEventSeverity.MEDIUM, daysAgo = 10),
            spec("k", "Kiosk", RelationshipState.AT_RISK, NegativeEventSeverity.HIGH, daysAgo = 60),
        )

    private fun randomSpecs(random: Random): List<Spec> {
        val words = listOf("Coffee", "Lab", "Book", "Shop", "Deli", "Gym", "Bar", "Cafe", "Kiosk")
        return List(30) { i ->
            val name =
                List(1 + random.nextInt(3)) { words[random.nextInt(words.size)] }.joinToString(" ")
            val severity =
                if (random.nextInt(3) == 0) null
                else NegativeEventSeverity.entries[random.nextInt(3)]
            spec(
                "r$i",
                name,
                RelationshipState.entries[random.nextInt(RelationshipState.entries.size)],
                severity,
                listOf(.5, .79, .8, .9, .98)[random.nextInt(5)],
                (random.nextInt(80) - 5).toLong(),
                if (random.nextInt(4) == 0) SignalSource.TRANSACTION_NOTIFICATION
                else SignalSource.SYNTHETIC,
                listOf(24.0, 36.0, 168.0, 100.5, 11.0)[random.nextInt(5)],
                listOf(random.nextInt(3), 3 + random.nextInt(3), 6 + random.nextInt(3)),
            )
        }
    }

    private fun draftRow(d: AgentMessageDraft) =
        listOf(
            d.role.name,
            d.kind.name,
            d.text,
            d.merchantId,
            d.evidence.sorted(),
            d.topic,
            d.modelPhrased,
        )

    @Test
    fun goldenFixtureMatchesTheKotlinComposer() {
        val random = Random(20261101)
        val specs = named + randomSpecs(random)
        val entries = specs.map(::build)
        val kinds = AgentMessageKind.entries
        val proactive = mutableListOf<Map<String, Any?>>()

        fun proactiveCase(
            chosen: List<Int>,
            history: List<AgentMessage>,
            sample: Boolean,
            now: Long,
        ) {
            val drafts =
                AgentComposer.proactive(
                    chosen.map { entries[it] },
                    history,
                    sample,
                    Instant.ofEpochMilli(now),
                )
            proactive +=
                linkedMapOf(
                    "entries" to chosen,
                    "history" to
                        history.map {
                            listOf(
                                it.role.name,
                                it.kind.name,
                                it.topic,
                                it.createdAt.toEpochMilli(),
                            )
                        },
                    "sample" to sample,
                    "nowMillis" to now,
                    "drafts" to drafts.map(::draftRow),
                )
        }

        fun message(role: AgentRole, kind: AgentMessageKind, topic: String?, at: Long) =
            AgentMessage("h", role, kind, "text", null, topic, false, Instant.ofEpochMilli(at))

        // Every named entry alone, in both memories.
        named.indices.forEach { i ->
            proactiveCase(listOf(i), emptyList(), true, base)
            proactiveCase(listOf(i), emptyList(), false, base)
        }
        // Spacing boundaries for nudges (24 hours) and digests (7 days), by role and kind.
        val all = named.indices.toList()
        for (offset in listOf(0L, 1L, hour, day - 1, day, day + 1, 7 * day - 1, 7 * day)) {
            for (kind in listOf(AgentMessageKind.NUDGE, AgentMessageKind.DIGEST)) {
                for (role in AgentRole.entries) {
                    proactiveCase(all, listOf(message(role, kind, null, base - offset)), true, base)
                }
            }
        }
        // Topics already used: the nudge moves on to the next negative event.
        proactiveCase(
            all,
            listOf(message(AgentRole.AGENT, AgentMessageKind.NOTE, "nudge:neg-b", 0)),
            true,
            base,
        )
        proactiveCase(
            all,
            listOf(
                message(AgentRole.USER, AgentMessageKind.QUESTION, "nudge:neg-b", 0),
                message(AgentRole.AGENT, AgentMessageKind.ANSWER, "nudge:neg-k", 0),
            ),
            true,
            base,
        )
        proactiveCase(emptyList(), emptyList(), true, base)
        // Random memories, histories and times.
        repeat(160) {
            val chosen =
                (0 until 1 + random.nextInt(8)).map { random.nextInt(specs.size) }.distinct()
            val now = base + (random.nextInt(20) - 5) * day + random.nextInt(24) * hour
            val history =
                List(random.nextInt(5)) {
                    val topic =
                        when (random.nextInt(4)) {
                            0 -> "nudge:neg-${specs[random.nextInt(specs.size)].id}"
                            1 -> "digest:2026-03-2${random.nextInt(10)}"
                            else -> null
                        }
                    message(
                        AgentRole.entries[random.nextInt(2)],
                        kinds[random.nextInt(kinds.size)],
                        topic,
                        now - random.nextInt(10 * 24) * hour,
                    )
                }
            proactiveCase(chosen, history, random.nextBoolean(), now)
        }

        val questions =
            listOf(
                "How often do I go to the gym?",
                "what about coffee lab annex",
                "Tell me about Coffee",
                "Tell me about Coffee Lab",
                "coffee lab?",
                "COFFEE-LAB annex!!",
                "And weak shop?",
                "edge cafe",
                "floor cafe",
                "How is Tea Room?",
                "café ñandú",
                "CAFÉ ÑANDÚ please",
                "σοφια taverna",
                "ΣΟΦΙΑ TAVERNA",
                "the pub",
                "pub & grill",
                "grill pub",
                "mercado",
                "Mercado 24",
                "bar",
                "barista",
                "Quick stop",
                "future shop",
                "vague records",
                "odd merchant",
                "kiosk",
                "coffee shop book",
                "lab coffee",
                "",
            )
        val subsets =
            listOf(all, listOf(0, 1), listOf(0, 2), listOf(1), emptyList()) +
                List(12) {
                    (0 until 1 + random.nextInt(10)).map { random.nextInt(specs.size) }.distinct()
                }
        val answers = mutableListOf<Map<String, Any?>>()
        for (subset in subsets) {
            for (question in questions) {
                for (sample in listOf(true, false)) {
                    val now = base + random.nextInt(3) * day
                    val phrased = if (random.nextInt(5) == 0) "You're a regular." else null
                    val result =
                        when (
                            val plan =
                                AgentComposer.plan(question, subset.map { entries[it] }, sample)
                        ) {
                            is AgentComposer.AnswerPlan.Reply ->
                                linkedMapOf("plan" to "reply", "draft" to draftRow(plan.draft))
                            is AgentComposer.AnswerPlan.About ->
                                linkedMapOf(
                                    "plan" to "about",
                                    "merchantId" to plan.entry.merchant.id,
                                    "draft" to
                                        draftRow(
                                            AgentComposer.answer(
                                                plan.entry,
                                                Instant.ofEpochMilli(now),
                                                phrased,
                                            )
                                        ),
                                )
                        }
                    answers +=
                        linkedMapOf(
                            "entries" to subset,
                            "question" to question,
                            "sample" to sample,
                            "nowMillis" to now,
                            "phrased" to phrased,
                        ) + result
                }
            }
        }

        GoldenFixtures.check(
            "agent.json",
            linkedMapOf(
                "comment" to
                    "Generated from the Kotlin reference by AgentGoldenExport (domain:agent). Do not edit; regenerate with OX_EXPORT_GOLDEN=1.",
                "version" to 1,
                "draftFields" to
                    listOf(
                        "role",
                        "kind",
                        "text",
                        "merchantId",
                        "evidence",
                        "topic",
                        "modelPhrased",
                    ),
                "entries" to
                    specs.map { s ->
                        linkedMapOf(
                            "id" to s.id,
                            "name" to s.name,
                            "state" to s.state.name,
                            "confidence" to s.confidence,
                            "lastSeenMillis" to s.lastSeenMillis,
                            "updatedAtMillis" to maxOf(s.lastSeenMillis, base),
                            "counts" to s.counts,
                            "observations" to
                                s.observations.map { listOf(it.first, it.second.name) },
                            "relationshipObservations" to s.relationshipObservations,
                            "negative" to
                                s.negative?.let {
                                    linkedMapOf(
                                        "id" to it.id,
                                        "merchantId" to it.merchantId,
                                        "severity" to it.severity.name,
                                        "expectedAtMillis" to it.expectedAtMillis,
                                        "evaluatedAtMillis" to maxOf(it.expectedAtMillis, base),
                                        "expectedIntervalHours" to it.expectedIntervalHours,
                                        "observationIds" to it.observationIds,
                                    )
                                },
                        )
                    },
                "proactive" to proactive,
                "answers" to answers,
            ),
        )
    }
}
