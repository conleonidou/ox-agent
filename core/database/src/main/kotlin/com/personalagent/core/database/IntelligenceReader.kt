package com.personalagent.core.database

import androidx.room.withTransaction
import java.time.Instant
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

data class IntelligenceRecord(
    val merchant: MerchantEntity,
    val relationship: RelationshipRecord,
    val events: List<EventRecord>,
    val observations: List<ObservationEntity>,
    val negative: NegativeEventRecord?,
)

class IntelligenceReader(private val db: PersonalAgentDatabase) {
    fun observe(): Flow<List<IntelligenceRecord>> =
        db.invalidationTracker
            .createFlow(
                "merchants",
                "relationships",
                "relationship_features",
                "merchant_events",
                "observations",
                "provenance_edges",
                "negative_events",
            )
            .map {
                db.withTransaction {
                    db.relationships().snapshot().map { relationship ->
                        val id = relationship.relationship.merchantId
                        val sourceIds = relationship.provenance.map { it.sourceId }.toSet()
                        val observations =
                            relationship.provenance.mapNotNull { edge ->
                                db.observations().find(edge.sourceId)?.takeIf {
                                    it.deletedAt == null
                                }
                            }
                        IntelligenceRecord(
                            requireNotNull(db.merchants().find(id)),
                            relationship,
                            db.events()
                                .eventsForMerchantSince(id, Instant.parse("0001-01-01T00:00:00Z"))
                                .filter { event ->
                                    event.provenance.any { it.sourceId in sourceIds }
                                },
                            observations,
                            db.negatives().find(id),
                        )
                    }
                }
            }
}
