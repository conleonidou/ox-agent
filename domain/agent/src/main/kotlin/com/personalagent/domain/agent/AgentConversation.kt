package com.personalagent.domain.agent

import com.personalagent.domain.lifegraph.IntelligenceEntry
import com.personalagent.domain.lifegraph.IntelligenceRepository
import java.time.Clock
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first

/** Optional model rewording of a grounded answer; returns null to keep the deterministic text. */
public fun interface AnswerPhraser {
    public suspend fun phrase(question: String, entry: IntelligenceEntry): String?
}

/**
 * The agent's conversation over one memory (personal or sample). Fully functional without a model.
 */
public class AgentConversation(
    private val messages: AgentConversationRepository,
    private val intelligence: IntelligenceRepository,
    private val clock: Clock,
    private val sample: Boolean,
    private val phraser: AnswerPhraser? = null,
) {
    public fun observe(): Flow<List<AgentMessage>> = messages.observe()

    /** Appends any nudge or digest that is due. Safe to call repeatedly. */
    public suspend fun refresh() {
        val drafts =
            AgentComposer.proactive(
                intelligence.observe().first(),
                messages.observe().first(),
                sample,
                clock.instant(),
            )
        if (drafts.isNotEmpty()) messages.append(drafts)
    }

    public suspend fun ask(question: String) {
        val text = question.trim()
        require(text.isNotEmpty() && text.length <= AgentComposer.MAX_QUESTION)
        messages.append(listOf(AgentMessageDraft(AgentRole.USER, AgentMessageKind.QUESTION, text)))
        val reply =
            when (val plan = AgentComposer.plan(text, intelligence.observe().first(), sample)) {
                is AgentComposer.AnswerPlan.Reply -> plan.draft
                is AgentComposer.AnswerPlan.About ->
                    AgentComposer.answer(
                        plan.entry,
                        clock.instant(),
                        phraser?.phrase(text, plan.entry),
                    )
            }
        messages.append(listOf(reply))
    }
}
