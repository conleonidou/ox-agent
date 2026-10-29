package com.personalagent.data.campaigns

import com.personalagent.core.database.EgressAuditEntity
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.domain.privacy.EgressAuditLog
import com.personalagent.domain.privacy.EgressDecision
import com.personalagent.domain.privacy.EgressRequest
import java.time.Clock
import java.util.UUID

/**
 * Persists gate decisions to `egress_audit`. Only policy metadata is written: payload digests and
 * consent receipt IDs stay out of the audit so it cannot be joined back to a reviewed summary. Each
 * record gets a fresh ID; the table rejects ID reuse, so rows are never overwritten.
 */
class RoomEgressAuditLog(
    private val db: PersonalAgentDatabase,
    private val clock: Clock,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) : EgressAuditLog {
    override suspend fun record(request: EgressRequest, decision: EgressDecision) {
        db.audit()
            .insert(
                EgressAuditEntity(
                    id = newId(),
                    occurredAt = clock.instant(),
                    purpose = request.purpose.name,
                    destinationClass = request.destination.name,
                    payloadClass = request.payloadClass.name,
                    decision = decision.code(),
                    reasonCode = decision.reason.name,
                    campaignId = request.campaignId,
                )
            )
    }

    private fun EgressDecision.code() =
        when (this) {
            is EgressDecision.Allow -> "ALLOW"
            is EgressDecision.AskUser -> "ASK_USER"
            is EgressDecision.Deny -> "DENY"
        }
}
