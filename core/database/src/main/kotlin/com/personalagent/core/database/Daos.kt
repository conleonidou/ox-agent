package com.personalagent.core.database

import androidx.room.*
import java.time.Instant
import kotlinx.coroutines.flow.Flow

@Dao
interface ObservationDao {
    @Insert(onConflict = OnConflictStrategy.ABORT) suspend fun insert(entity: ObservationEntity)

    @Query("SELECT * FROM observations WHERE id = :id")
    suspend fun find(id: String): ObservationEntity?

    @Query(
        "SELECT * FROM observations WHERE deletedAt IS NULL ORDER BY occurredAt DESC, id ASC LIMIT :limit"
    )
    fun observeRecent(limit: Int): Flow<List<ObservationEntity>>

    @Query(
        "UPDATE observations SET deletedAt = :at, occurredAt = :at, receivedAt = :at, sourceType = 'DELETED', sensitivity = 'PERSONAL', normalizedPayloadJson = '{}', rawTextCiphertext = NULL, sourcePackage = NULL, confidence = 0 WHERE id = :id AND deletedAt IS NULL"
    )
    suspend fun softDelete(id: String, at: Instant)
}

@Dao
interface MerchantDao {
    @Query("SELECT * FROM merchants ORDER BY id") suspend fun all(): List<MerchantEntity>

    @Query("SELECT * FROM merchant_aliases ORDER BY normalizedAlias")
    suspend fun aliases(): List<MerchantAliasEntity>

    @Upsert suspend fun upsertAlias(alias: MerchantAliasEntity)

    @Upsert suspend fun upsert(entity: MerchantEntity)

    @Query("SELECT * FROM merchants WHERE id = :id") suspend fun find(id: String): MerchantEntity?

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insertAlias(alias: MerchantAliasEntity)

    @Query("SELECT * FROM merchant_aliases WHERE normalizedAlias = :alias")
    suspend fun alias(alias: String): MerchantAliasEntity?
}

@Dao
interface MerchantEventDao {
    @Insert(onConflict = OnConflictStrategy.ABORT) suspend fun insert(entity: MerchantEventEntity)

    @Transaction
    @Query(
        "SELECT * FROM merchant_events WHERE merchantId = :merchantId AND occurredAt >= :since ORDER BY occurredAt, id"
    )
    suspend fun eventsForMerchantSince(merchantId: String, since: Instant): List<EventRecord>
}

@Dao
interface RelationshipDao {
    @Transaction
    @Query("SELECT * FROM relationships ORDER BY lastSeenAt DESC, merchantId")
    suspend fun snapshot(): List<RelationshipRecord>

    @Upsert suspend fun upsert(entity: MerchantRelationshipEntity)

    @Upsert suspend fun upsertFeatures(entity: RelationshipFeaturesEntity)

    @Transaction
    @Query("SELECT * FROM relationships ORDER BY lastSeenAt DESC, merchantId")
    fun observeAll(): Flow<List<RelationshipRecord>>

    @Transaction
    @Query("SELECT * FROM relationships WHERE merchantId = :merchantId")
    fun observe(merchantId: String): Flow<RelationshipRecord?>

    @Query("SELECT * FROM relationships WHERE merchantId = :merchantId")
    suspend fun find(merchantId: String): MerchantRelationshipEntity?
}

@Dao
interface ProvenanceDao {
    @Query(
        "DELETE FROM derived_records WHERE merchantId = :merchantId AND kind IN ('RELATIONSHIP', 'NEGATIVE_EVENT')"
    )
    suspend fun clearAnalysis(merchantId: String)

    @Query("DELETE FROM pending_recomputations WHERE merchantId = :merchantId")
    suspend fun clearPending(merchantId: String)

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insertRecord(record: DerivedRecordEntity)

    @Insert(onConflict = OnConflictStrategy.ABORT)
    suspend fun insertEdges(edges: List<ProvenanceEdgeEntity>)

    @Query("SELECT * FROM derived_records WHERE id = :id")
    suspend fun record(id: String): DerivedRecordEntity?

    @Query("DELETE FROM derived_records WHERE id = :id") suspend fun deleteRecord(id: String)

    @Query(
        "SELECT DISTINCT merchantId FROM derived_records JOIN provenance_edges ON derived_records.id = provenance_edges.derivedId WHERE sourceId = :sourceId"
    )
    suspend fun affectedMerchants(sourceId: String): List<String>

    @Query(
        "DELETE FROM derived_records WHERE id IN (SELECT derivedId FROM provenance_edges WHERE sourceId = :sourceId)"
    )
    suspend fun invalidate(sourceId: String)

    @Upsert suspend fun enqueue(pending: PendingRecomputationEntity)

    @Query("SELECT * FROM pending_recomputations ORDER BY requestedAt, merchantId")
    suspend fun pending(): List<PendingRecomputationEntity>

    @Query("SELECT * FROM provenance_edges WHERE derivedId = :id ORDER BY sourceId")
    suspend fun edges(id: String): List<ProvenanceEdgeEntity>
}

@Dao
interface AgentMessageDao {
    @Query("SELECT * FROM agent_messages ORDER BY createdAt, rowid")
    fun observe(): Flow<List<AgentMessageEntity>>

    @Insert(onConflict = OnConflictStrategy.ABORT) suspend fun insert(entity: AgentMessageEntity)

    @Query("SELECT EXISTS(SELECT 1 FROM agent_messages WHERE topic = :topic)")
    suspend fun hasTopic(topic: String): Boolean

    @Query(
        "SELECT * FROM agent_messages WHERE role = 'AGENT' AND kind IN (:kinds) AND smsSentAt IS NULL AND createdAt >= :since ORDER BY createdAt, rowid"
    )
    suspend fun unsent(kinds: List<String>, since: Instant): List<AgentMessageEntity>

    @Query("SELECT * FROM agent_messages WHERE id = :id")
    suspend fun find(id: String): AgentMessageEntity?

    @Query("UPDATE agent_messages SET smsSentAt = :at WHERE id = :id AND smsSentAt IS NULL")
    suspend fun markSent(id: String, at: Instant): Int
}

@Dao
interface SmsConsentDao {
    @Insert(onConflict = OnConflictStrategy.ABORT) suspend fun insert(entity: SmsConsentEntity)

    @Query("SELECT * FROM sms_consents WHERE revokedAt IS NULL ORDER BY grantedAt DESC, id LIMIT 1")
    suspend fun active(): SmsConsentEntity?

    @Query("SELECT * FROM sms_consents WHERE revokedAt IS NULL ORDER BY grantedAt DESC, id LIMIT 1")
    fun observeActive(): Flow<SmsConsentEntity?>

    @Query("UPDATE sms_consents SET revokedAt = :at, phoneCiphertext = X'' WHERE revokedAt IS NULL")
    suspend fun revokeAll(at: Instant)
}

@Dao
interface EgressAuditDao {
    @Insert(onConflict = OnConflictStrategy.ABORT) suspend fun insert(entity: EgressAuditEntity)

    @Query("SELECT * FROM egress_audit ORDER BY occurredAt DESC, id LIMIT :limit")
    fun recent(limit: Int): Flow<List<EgressAuditEntity>>
}

@Dao
interface NegativeEventDao {
    @Transaction
    @Query("SELECT * FROM negative_events WHERE merchantId = :merchantId")
    suspend fun find(merchantId: String): NegativeEventRecord?

    @Insert suspend fun insert(event: NegativeEventEntity)

    @Transaction
    @Query("SELECT * FROM negative_events ORDER BY merchantId")
    fun observe(): Flow<List<NegativeEventRecord>>
}

@Dao
interface LeadConsentDao {
    @Query(
        "SELECT * FROM lead_consents WHERE merchantId = :merchantId AND recipientId = :recipientId AND revokedAt IS NULL"
    )
    suspend fun activeForRecipient(merchantId: String, recipientId: String): List<LeadConsentEntity>

    @Query(
        "SELECT * FROM lead_consents WHERE payloadHash = :hash AND revokedAt IS NULL ORDER BY consentedAt DESC LIMIT 1"
    )
    suspend fun active(hash: String): LeadConsentEntity?

    @Query("SELECT * FROM lead_consents ORDER BY consentedAt DESC, id")
    fun observe(): Flow<List<LeadConsentEntity>>

    @Query("SELECT * FROM lead_consents WHERE id = :id")
    suspend fun find(id: String): LeadConsentEntity?

    @Insert suspend fun insert(entity: LeadConsentEntity)

    @Query(
        "UPDATE lead_consents SET revokedAt = :at, ciphertext = X'' WHERE id = :id AND revokedAt IS NULL"
    )
    suspend fun revoke(id: String, at: Instant)
}
