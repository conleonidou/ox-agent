package com.personalagent.data.relationships

import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.*
import java.time.Clock
import java.time.Instant
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

class RoomMerchantEventRepository(
    private val db: PersonalAgentDatabase,
    private val clock: Clock = Clock.systemUTC(),
    private val onRecorded: (String) -> Unit = {},
) : MerchantEventRepository {
    override suspend fun record(event: MerchantEvent) {
        GraphTransactions(db)
            .recordEvent(
                MerchantEventEntity(
                    event.id,
                    event.merchantId,
                    event.occurredAt,
                    event.eventType.name,
                    event.amountMinor,
                    event.currency,
                    event.confidence,
                ),
                event.observationIds.toSet(),
                clock.instant(),
            )
        onRecorded(event.merchantId)
    }

    override suspend fun history(merchantId: String, since: Instant): List<MerchantEvent> =
        db.events().eventsForMerchantSince(merchantId, since).map { record ->
            record.event.let { e ->
                MerchantEvent(
                    e.id,
                    e.merchantId,
                    e.occurredAt,
                    EventType.valueOf(e.eventType),
                    e.amountMinor,
                    e.currency,
                    e.confidence,
                    record.provenance.map { it.sourceId }.toSet(),
                )
            }
        }
}

class RoomRelationshipRepository(private val db: PersonalAgentDatabase) : RelationshipRepository {
    override fun all(): Flow<List<MerchantRelationship>> =
        db.relationships().observeAll().map { rows -> rows.map { it.toDomain() } }

    override fun one(merchantId: String): Flow<MerchantRelationship?> =
        db.relationships().observe(merchantId).map { it?.toDomain() }

    override suspend fun replace(relationship: MerchantRelationship) {
        val r = relationship
        val f = r.features
        GraphTransactions(db)
            .replaceRelationship(
                MerchantRelationshipEntity(
                    r.merchantId,
                    r.id,
                    r.firstSeenAt,
                    r.lastSeenAt,
                    r.relationshipType.name,
                    r.state.name,
                    r.confidence,
                    r.updatedAt,
                ),
                RelationshipFeaturesEntity(
                    r.merchantId,
                    f.eventCount30d,
                    f.eventCount90d,
                    f.eventCount365d,
                    f.medianIntervalHours,
                    f.intervalMadHours,
                    f.dominantDayOfWeek,
                    f.regularityScore,
                ),
                r.observationIds.toSet(),
            )
    }
}

internal fun RelationshipRecord.toDomain(): MerchantRelationship {
    val r = relationship
    val f = features
    return MerchantRelationship(
        r.id,
        r.merchantId,
        r.firstSeenAt,
        r.lastSeenAt,
        RelationshipType.valueOf(r.relationshipType),
        RelationshipState.valueOf(r.relationshipState),
        r.confidence,
        r.updatedAt,
        RelationshipFeatures(
            f.eventCount30d,
            f.eventCount90d,
            f.eventCount365d,
            f.medianIntervalHours,
            f.intervalMadHours,
            f.dominantDayOfWeek,
            f.regularityScore,
        ),
        provenance.map { it.sourceId }.toSet(),
    )
}
