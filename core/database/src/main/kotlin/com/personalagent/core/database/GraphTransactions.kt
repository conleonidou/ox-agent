package com.personalagent.core.database

import androidx.room.withTransaction
import java.time.Instant

/** Atomic persistence constraints, not merchant scoring or behavioral inference. */
class GraphTransactions(private val db: PersonalAgentDatabase) {
    suspend fun <T> atomic(block: suspend () -> T): T = db.withTransaction { block() }

    suspend fun recomputeMerchant(merchantId: String, block: suspend () -> Unit) =
        db.withTransaction {
            requireNotNull(db.merchants().find(merchantId))
            block()
            db.provenance().clearPending(merchantId)
        }

    suspend fun clearAnalysis(merchantId: String) {
        db.provenance().clearAnalysis(merchantId)
    }

    suspend fun replaceNegative(event: NegativeEventEntity, sources: Set<String>) =
        db.withTransaction {
            requireSources(sources)
            db.provenance()
                .insertRecord(DerivedRecordEntity(event.id, "NEGATIVE_EVENT", event.merchantId))
            db.negatives().insert(event)
            db.provenance().insertEdges(sources.map { ProvenanceEdgeEntity(event.id, it) })
        }

    suspend fun merchantSnapshot(): Pair<List<MerchantEntity>, List<MerchantAliasEntity>> =
        db.withTransaction { db.merchants().all() to db.merchants().aliases() }

    suspend fun confirmAlias(normalizedAlias: String, merchantId: String) =
        db.withTransaction {
            require(normalizedAlias.isNotBlank())
            val merchant = requireNotNull(db.merchants().find(merchantId))
            val existing = db.merchants().alias(normalizedAlias)
            val version =
                if (existing == null) 1
                else if (existing.merchantId == merchantId && existing.userConfirmed)
                    existing.version
                else Math.addExact(existing.version, 1)
            db.merchants().upsert(merchant.copy(userConfirmed = true))
            db.merchants()
                .upsertAlias(MerchantAliasEntity(normalizedAlias, merchantId, version, true))
        }

    suspend fun ingest(entity: ObservationEntity): Boolean =
        db.withTransaction {
            require(entity.rawTextCiphertext == null && entity.deletedAt == null)
            val existing = db.observations().find(entity.id)
            if (existing == null) {
                db.observations().insert(entity)
                true
            } else
                existing.deletedAt == null &&
                    existing.copy(receivedAt = entity.receivedAt) == entity
        }

    suspend fun deleteObservation(id: String, at: Instant) =
        db.withTransaction {
            val existing = db.observations().find(id)
            if (existing != null && existing.deletedAt == null) {
                val merchants = db.provenance().affectedMerchants(id)
                db.provenance().invalidate(id)
                db.observations().softDelete(id, at)
                merchants.forEach { db.provenance().enqueue(PendingRecomputationEntity(it, at)) }
            }
        }

    suspend fun addAlias(alias: MerchantAliasEntity) =
        db.withTransaction {
            val existing = db.merchants().alias(alias.normalizedAlias)
            require(existing == null || existing == alias) {
                "Alias already exists; explicit corrections must use confirmAlias"
            }
            if (existing == null) db.merchants().insertAlias(alias)
        }

    suspend fun recordEvent(
        event: MerchantEventEntity,
        sources: Set<String>,
        requestedAt: Instant? = null,
    ) =
        db.withTransaction {
            requireSources(sources)
            db.provenance().insertRecord(DerivedRecordEntity(event.id, "EVENT", event.merchantId))
            db.events().insert(event)
            db.provenance().insertEdges(sources.map { ProvenanceEdgeEntity(event.id, it) })
            if (requestedAt != null)
                db.provenance().enqueue(PendingRecomputationEntity(event.merchantId, requestedAt))
        }

    suspend fun replaceRelationship(
        relationship: MerchantRelationshipEntity,
        features: RelationshipFeaturesEntity,
        sources: Set<String>,
    ) =
        db.withTransaction {
            require(relationship.merchantId == features.merchantId)
            requireSources(sources)
            val previous = db.relationships().find(relationship.merchantId)
            val claimed = db.provenance().record(relationship.id)
            require(
                claimed == null ||
                    (previous?.id == relationship.id && claimed.kind == "RELATIONSHIP")
            ) {
                "Derived ID already used"
            }
            if (previous != null) db.provenance().deleteRecord(previous.id)
            db.provenance()
                .insertRecord(
                    DerivedRecordEntity(relationship.id, "RELATIONSHIP", relationship.merchantId)
                )
            db.relationships().upsert(relationship)
            db.relationships().upsertFeatures(features)
            db.provenance().insertEdges(sources.map { ProvenanceEdgeEntity(relationship.id, it) })
        }

    /**
     * Appends conversation messages atomically. A message whose topic already exists is skipped, so
     * proactive sends are idempotent. Merchant-bound messages become derived records with
     * provenance edges to live observations; their deletion propagates through [deleteObservation].
     */
    suspend fun appendAgentMessages(messages: List<Pair<AgentMessageEntity, Set<String>>>) =
        db.withTransaction {
            for ((message, sources) in messages) {
                if (message.topic != null && db.agentMessages().hasTopic(message.topic)) continue
                if (message.merchantId != null) {
                    require(message.derivedId == message.id)
                    requireNotNull(db.merchants().find(message.merchantId))
                    requireSources(sources)
                    db.provenance()
                        .insertRecord(
                            DerivedRecordEntity(message.id, "AGENT_MESSAGE", message.merchantId)
                        )
                } else {
                    require(message.derivedId == null && sources.isEmpty())
                }
                db.agentMessages().insert(message)
                if (message.merchantId != null) {
                    db.provenance()
                        .insertEdges(sources.map { ProvenanceEdgeEntity(message.id, it) })
                }
            }
        }

    private suspend fun requireSources(sources: Set<String>) {
        require(sources.isNotEmpty()) { "Derived records require provenance" }
        sources.forEach { id ->
            val source = db.observations().find(id)
            require(source != null && source.deletedAt == null) {
                "Missing or deleted source observation"
            }
        }
    }
}
