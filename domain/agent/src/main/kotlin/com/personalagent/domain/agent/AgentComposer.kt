package com.personalagent.domain.agent

import com.personalagent.core.model.NegativeEventSeverity
import com.personalagent.core.model.RelationshipState
import com.personalagent.domain.lifegraph.IntelligenceEntry
import com.personalagent.domain.offers.LocalEvidence
import java.time.Duration
import java.time.Instant
import java.time.ZoneOffset
import java.util.Locale
import kotlin.math.roundToLong

/**
 * Deterministic decisions about what the agent says and when. A model may only rephrase an answer
 * this composer has already grounded; it never decides to speak or what to conclude.
 */
public object AgentComposer {
    public val NUDGE_SPACING: Duration = Duration.ofHours(24)
    public val DIGEST_SPACING: Duration = Duration.ofDays(7)
    public const val DIGEST_MAX_MERCHANTS: Int = 5
    public const val MAX_QUESTION: Int = 500

    private val DIGEST_ORDER =
        listOf(
            RelationshipState.AT_RISK,
            RelationshipState.LAPSED,
            RelationshipState.RETURNED,
            RelationshipState.REGULAR,
            RelationshipState.OCCASIONAL,
            RelationshipState.NEW,
            RelationshipState.DORMANT,
        )

    /** Proactive messages due at [now]: at most one nudge, and a digest when one is due. */
    public fun proactive(
        entries: List<IntelligenceEntry>,
        history: List<AgentMessage>,
        sample: Boolean,
        now: Instant,
    ): List<AgentMessageDraft> {
        val reliable = entries.filter { LocalEvidence.check(it, sample) == null }
        return listOfNotNull(nudge(reliable, history, now)) + digest(reliable, history, now)
    }

    private fun nudge(
        reliable: List<IntelligenceEntry>,
        history: List<AgentMessage>,
        now: Instant,
    ): AgentMessageDraft? {
        if (recent(history, AgentMessageKind.NUDGE, now, NUDGE_SPACING)) return null
        val topics = history.mapNotNull { it.topic }.toSet()
        val entry =
            reliable
                .filter { e ->
                    val n = e.negativeEvent
                    n != null &&
                        n.merchantId == e.merchant.id &&
                        n.severity >= NegativeEventSeverity.MEDIUM &&
                        "nudge:${n.id}" !in topics
                }
                .sortedWith(
                    compareByDescending<IntelligenceEntry> { it.negativeEvent!!.severity }
                        .thenBy { it.negativeEvent!!.expectedAt }
                        .thenBy { it.merchant.id }
                )
                .firstOrNull() ?: return null
        val negative = requireNotNull(entry.negativeEvent)
        val days = daysSince(entry, now)
        val usual = (negative.expectedIntervalHours / 24).roundToLong()
        val cadence = if (usual >= 1) " You usually buy there about every $usual days." else ""
        return AgentMessageDraft(
            AgentRole.AGENT,
            AgentMessageKind.NUDGE,
            "It's been $days days since your last ${entry.merchant.displayName} purchase.$cadence",
            entry.merchant.id,
            entry.relationship.observationIds + negative.observationIds,
            "nudge:${negative.id}",
        )
    }

    private fun digest(
        reliable: List<IntelligenceEntry>,
        history: List<AgentMessage>,
        now: Instant,
    ): List<AgentMessageDraft> {
        if (reliable.isEmpty() || recent(history, AgentMessageKind.DIGEST, now, DIGEST_SPACING)) {
            return emptyList()
        }
        val key = "digest:${now.atZone(ZoneOffset.UTC).toLocalDate()}"
        val chosen =
            reliable
                .sortedWith(
                    compareBy<IntelligenceEntry> { DIGEST_ORDER.indexOf(it.relationship.state) }
                        .thenBy { it.merchant.displayName }
                        .thenBy { it.merchant.id }
                )
                .take(DIGEST_MAX_MERCHANTS)
        val routines = if (chosen.size == 1) "routine" else "routines"
        val header =
            AgentMessageDraft(
                AgentRole.AGENT,
                AgentMessageKind.DIGEST,
                "Your weekly summary: ${chosen.size} $routines I'm following.",
                topic = key,
            )
        return listOf(header) +
            chosen.map { e ->
                val f = e.relationship.features
                AgentMessageDraft(
                    AgentRole.AGENT,
                    AgentMessageKind.DIGEST,
                    "${e.merchant.displayName}: ${label(e.relationship.state)}, ${f.eventCount30d} " +
                        "purchases in the last 30 days.",
                    e.merchant.id,
                    e.relationship.observationIds,
                    "$key:${e.merchant.id}",
                )
            }
    }

    /** How a question will be answered; resolved before any model is involved. */
    public sealed interface AnswerPlan {
        public data class About(val entry: IntelligenceEntry) : AnswerPlan

        public data class Reply(val draft: AgentMessageDraft) : AnswerPlan
    }

    public fun plan(
        question: String,
        entries: List<IntelligenceEntry>,
        sample: Boolean,
    ): AnswerPlan {
        val matches = match(question, entries)
        if (matches.size != 1) {
            val reply =
                when {
                    entries.isEmpty() -> "I'm not following any purchase routines yet."
                    matches.isEmpty() ->
                        "Which merchant do you mean? Use its name as it appears in your timeline."
                    else -> "That matches more than one merchant. Use the full name, please."
                }
            return AnswerPlan.Reply(
                AgentMessageDraft(AgentRole.AGENT, AgentMessageKind.ANSWER, reply)
            )
        }
        val entry = matches.single()
        if (LocalEvidence.check(entry, sample) != null) {
            return AnswerPlan.Reply(
                AgentMessageDraft(
                    AgentRole.AGENT,
                    AgentMessageKind.ANSWER,
                    "I don't have enough reliable evidence about ${entry.merchant.displayName} yet.",
                    entry.merchant.id,
                    entry.relationship.observationIds,
                )
            )
        }
        return AnswerPlan.About(entry)
    }

    /** The grounded answer; [phrased] is a validated model rewording of these same facts. */
    public fun answer(entry: IntelligenceEntry, now: Instant, phrased: String?): AgentMessageDraft {
        val f = entry.relationship.features
        val deterministic =
            "${entry.merchant.displayName}: ${label(entry.relationship.state)}. " +
                "${f.eventCount30d} purchases in the last 30 days, ${f.eventCount90d} in 90 and " +
                "${f.eventCount365d} in 365. Last purchase ${daysSince(entry, now)} days ago."
        return AgentMessageDraft(
            AgentRole.AGENT,
            AgentMessageKind.ANSWER,
            phrased ?: deterministic,
            entry.merchant.id,
            entry.relationship.observationIds,
            modelPhrased = phrased != null,
        )
    }

    /**
     * Full display-name mentions win, keeping only the most specific ("Coffee Lab Annex" over
     * "Coffee Lab"). Otherwise every significant word (4+ letters) of a name must appear.
     */
    private fun match(question: String, entries: List<IntelligenceEntry>): List<IntelligenceEntry> {
        val text = question.lowercase(Locale.ROOT)
        fun name(e: IntelligenceEntry) = e.merchant.displayName.lowercase(Locale.ROOT)
        val full = entries.filter { name(it) in text }
        if (full.isNotEmpty()) {
            return full.filter { e -> full.none { o -> name(o) != name(e) && name(e) in name(o) } }
        }
        val words = text.split(WORD).toSet()
        return entries.filter { e ->
            val significant = name(e).split(WORD).filter { it.length >= 4 }
            significant.isNotEmpty() && significant.all(words::contains)
        }
    }

    private val WORD = Regex("[^\\p{L}\\p{N}]+")

    private fun recent(
        history: List<AgentMessage>,
        kind: AgentMessageKind,
        now: Instant,
        gap: Duration,
    ) =
        history.any {
            it.kind == kind && it.role == AgentRole.AGENT && it.createdAt > now.minus(gap)
        }

    private fun daysSince(entry: IntelligenceEntry, now: Instant): Long =
        Duration.between(entry.relationship.lastSeenAt, now).toDays().coerceAtLeast(0)

    private fun label(state: RelationshipState) =
        state.name.lowercase(Locale.ROOT).replace('_', ' ')
}
