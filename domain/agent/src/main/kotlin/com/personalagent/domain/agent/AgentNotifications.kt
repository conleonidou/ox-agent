package com.personalagent.domain.agent

import java.time.Clock
import java.time.Instant
import kotlinx.coroutines.CancellationException

/** Shows the conversation thread as one notification; [newest] is the message being announced. */
public fun interface MessagePoster {
    public suspend fun post(thread: List<AgentMessage>, newest: AgentMessage)
}

/** When the user turned agent notifications on, or null while they are off. */
public fun interface NotificationOptIn {
    public suspend fun enabledSince(): Instant?
}

/**
 * The agent's on-device notification channel. Only messages created after the opt-in are shown,
 * each once; replies typed into the notification are asked like in-app questions. Nothing leaves
 * the phone, so no Privacy Gate protocol is involved.
 */
public class AgentNotifications(
    private val conversation: AgentConversation,
    private val messages: AgentConversationRepository,
    private val optIn: NotificationOptIn,
    private val poster: MessagePoster,
    private val clock: Clock,
) {
    /** Shows pending nudges, digest lines and notes. Stops at the first failure to retry later. */
    public suspend fun postPending(): Int {
        val since = optIn.enabledSince() ?: return 0
        return postAll(messages.unnotified(PROACTIVE, since))
    }

    /** Called right after the user turns notifications on: a short welcome, then anything due. */
    public suspend fun welcome() {
        val since = optIn.enabledSince() ?: return
        messages.append(
            listOf(
                AgentMessageDraft(
                    AgentRole.AGENT,
                    AgentMessageKind.NOTE,
                    "I'll message you here when a routine changes, plus a weekly summary. " +
                        "Reply to this notification to ask me about any merchant.",
                    topic = "notifications-on:$since",
                )
            )
        )
        postPending()
    }

    /** A reply typed into the notification. Ignored while notifications are off. */
    public suspend fun onReply(text: String) {
        optIn.enabledSince() ?: return
        val question = text.trim()
        if (question.isEmpty()) return
        val before = clock.instant()
        conversation.ask(question.take(AgentComposer.MAX_QUESTION))
        postAll(messages.unnotified(setOf(AgentMessageKind.ANSWER), before))
    }

    private suspend fun postAll(pending: List<AgentMessage>): Int {
        var posted = 0
        for (message in pending) {
            try {
                poster.post(messages.recent(THREAD), message)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                break
            }
            messages.markNotified(message.id)
            posted++
        }
        return posted
    }

    public companion object {
        /** Messages shown in the notification thread. */
        public const val THREAD: Int = 6
        private val PROACTIVE =
            setOf(AgentMessageKind.NUDGE, AgentMessageKind.DIGEST, AgentMessageKind.NOTE)
    }
}
