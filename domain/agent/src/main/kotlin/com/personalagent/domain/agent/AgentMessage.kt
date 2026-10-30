package com.personalagent.domain.agent

import java.time.Instant
import kotlinx.coroutines.flow.Flow

public enum class AgentRole {
    AGENT,
    USER,
}

public enum class AgentMessageKind {
    NUDGE,
    DIGEST,
    ANSWER,
    QUESTION,
    NOTE,
}

/** A stored conversation message. Agent messages concern at most one merchant. */
public data class AgentMessage(
    val id: String,
    val role: AgentRole,
    val kind: AgentMessageKind,
    val text: String,
    val merchantId: String?,
    val topic: String?,
    val modelPhrased: Boolean,
    val createdAt: Instant,
)

/**
 * A message to append. A merchant-bound message must carry the observation IDs it relies on, so
 * deleting that evidence deletes the message. [topic] makes proactive messages idempotent.
 */
public data class AgentMessageDraft(
    val role: AgentRole,
    val kind: AgentMessageKind,
    val text: String,
    val merchantId: String? = null,
    val evidence: Set<String> = emptySet(),
    val topic: String? = null,
    val modelPhrased: Boolean = false,
) {
    init {
        require(text.isNotBlank() && text.length <= MAX_TEXT)
        require((merchantId == null) == evidence.isEmpty())
        require(role == AgentRole.AGENT || (merchantId == null && !modelPhrased))
        require(topic == null || (topic.isNotBlank() && topic.length <= 200))
    }

    public companion object {
        public const val MAX_TEXT: Int = 1000
    }
}

public interface AgentConversationRepository {
    public fun observe(): Flow<List<AgentMessage>>

    /** Appends atomically; drafts whose topic already exists are skipped. */
    public suspend fun append(drafts: List<AgentMessageDraft>)

    /** Agent messages of [kinds] created at or after [since] never shown as a notification. */
    public suspend fun unnotified(kinds: Set<AgentMessageKind>, since: Instant): List<AgentMessage>

    /** Records that [id] was shown as a notification; a message is never marked twice. */
    public suspend fun markNotified(id: String)

    /** The newest [limit] messages, oldest first, for rendering a notification thread. */
    public suspend fun recent(limit: Int): List<AgentMessage>
}
