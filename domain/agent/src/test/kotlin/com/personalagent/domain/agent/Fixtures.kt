package com.personalagent.domain.agent

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.IntelligenceEntry
import java.time.Duration
import java.time.Instant
import kotlinx.coroutines.flow.MutableStateFlow

internal val NOW: Instant = Instant.parse("2026-03-27T08:00:00Z")

internal fun entry(
    id: String,
    name: String,
    state: RelationshipState = RelationshipState.REGULAR,
    severity: NegativeEventSeverity? = null,
    confidence: Double = .9,
    daysAgo: Long = 35,
    source: SignalSource = SignalSource.SYNTHETIC,
): IntelligenceEntry {
    val last = NOW.minus(Duration.ofDays(daysAgo))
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
            NOW,
            RelationshipFeatures(0, 8, 8, 168.0, 6.0, 5, .8),
            obs.toSet(),
        ),
        emptyList(),
        obs.map { Observation(ObservationCandidate(it, source, last, null, emptyMap(), .9), last) },
        severity?.let {
            NegativeEvent(
                "neg-$id",
                id,
                last.plus(Duration.ofDays(7)),
                NOW,
                168.0,
                672.0,
                .9,
                it,
                setOf("$id-neg"),
            )
        },
    )
}

internal class Store : AgentConversationRepository {
    val flow = MutableStateFlow<List<AgentMessage>>(emptyList())
    var at = NOW

    val notified = mutableSetOf<String>()

    override fun observe() = flow

    override suspend fun unnotified(kinds: Set<AgentMessageKind>, since: Instant) =
        flow.value.filter {
            it.role == AgentRole.AGENT &&
                it.kind in kinds &&
                it.id !in notified &&
                it.createdAt >= since
        }

    override suspend fun markNotified(id: String) {
        check(notified.add(id)) { "notified twice" }
    }

    override suspend fun recent(limit: Int) = flow.value.takeLast(limit)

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
