package com.personalagent.data.relationships

import com.personalagent.core.database.AgentMessageEntity
import com.personalagent.core.database.GraphTransactions
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.domain.agent.*
import java.time.Clock
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

/**
 * Local conversation store. Merchant-bound agent messages are provenance-backed derived records, so
 * deleting a supporting observation or the merchant removes them.
 */
class RoomAgentConversationRepository(
    private val db: PersonalAgentDatabase,
    private val clock: Clock,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) : AgentConversationRepository {
    override fun observe(): Flow<List<AgentMessage>> =
        db.agentMessages()
            .observe()
            .map { rows -> rows.map { it.toDomain() } }
            .flowOn(Dispatchers.IO)

    override suspend fun unnotified(kinds: Set<AgentMessageKind>, since: Instant) =
        db.agentMessages().unnotified(kinds.map { it.name }, since).map { it.toDomain() }

    override suspend fun markNotified(id: String) {
        db.agentMessages().markNotified(id, clock.instant())
    }

    override suspend fun recent(limit: Int) =
        db.agentMessages().latest(limit).reversed().map { it.toDomain() }

    private fun AgentMessageEntity.toDomain() =
        AgentMessage(
            id,
            AgentRole.valueOf(role),
            AgentMessageKind.valueOf(kind),
            text,
            merchantId,
            topic,
            modelPhrased,
            createdAt,
        )

    override suspend fun append(drafts: List<AgentMessageDraft>) {
        val now = clock.instant()
        GraphTransactions(db)
            .appendAgentMessages(
                drafts.map { d ->
                    val id = "agent-message:${newId()}"
                    AgentMessageEntity(
                        id,
                        if (d.merchantId != null) id else null,
                        d.role.name,
                        d.kind.name,
                        d.text,
                        d.merchantId,
                        d.topic,
                        d.modelPhrased,
                        now,
                    ) to d.evidence
                }
            )
    }
}
