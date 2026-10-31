package com.personalagent.core.database

import androidx.room.*
import java.time.Instant

@Entity(tableName = "observations", indices = [Index("occurredAt"), Index("sourceType")])
data class ObservationEntity(
    @PrimaryKey val id: String,
    val sourceType: String,
    val occurredAt: Instant,
    val receivedAt: Instant,
    val sourcePackage: String?,
    val rawTextCiphertext: ByteArray? = null,
    val normalizedPayloadJson: String,
    val confidence: Double,
    val sensitivity: String,
    val deletedAt: Instant? = null,
)

@Entity(tableName = "merchants", indices = [Index("normalizedName")])
data class MerchantEntity(
    @PrimaryKey val id: String,
    val displayName: String,
    val normalizedName: String,
    val category: String?,
    val externalRef: String?,
    val resolutionConfidence: Double,
    val userConfirmed: Boolean,
)

@Entity(
    tableName = "merchant_aliases",
    indices = [Index("merchantId")],
    foreignKeys =
        [
            ForeignKey(
                entity = MerchantEntity::class,
                parentColumns = ["id"],
                childColumns = ["merchantId"],
                onDelete = ForeignKey.CASCADE,
            )
        ],
)
data class MerchantAliasEntity(
    @PrimaryKey val normalizedAlias: String,
    val merchantId: String,
    val version: Int,
    val userConfirmed: Boolean,
)

@Entity(
    tableName = "derived_records",
    indices = [Index("merchantId")],
    foreignKeys =
        [
            ForeignKey(
                entity = MerchantEntity::class,
                parentColumns = ["id"],
                childColumns = ["merchantId"],
                onDelete = ForeignKey.CASCADE,
            )
        ],
)
data class DerivedRecordEntity(
    @PrimaryKey val id: String,
    val kind: String,
    val merchantId: String,
)

@Entity(
    tableName = "merchant_events",
    indices = [Index("merchantId"), Index("occurredAt")],
    foreignKeys =
        [
            ForeignKey(
                entity = DerivedRecordEntity::class,
                parentColumns = ["id"],
                childColumns = ["id"],
                onDelete = ForeignKey.CASCADE,
            ),
            ForeignKey(
                entity = MerchantEntity::class,
                parentColumns = ["id"],
                childColumns = ["merchantId"],
                onDelete = ForeignKey.CASCADE,
            ),
        ],
)
data class MerchantEventEntity(
    @PrimaryKey val id: String,
    val merchantId: String,
    val occurredAt: Instant,
    val eventType: String,
    val amountMinor: Long?,
    val currency: String?,
    val confidence: Double,
)

@Entity(
    tableName = "relationships",
    indices = [Index(value = ["id"], unique = true), Index("lastSeenAt")],
    foreignKeys =
        [
            ForeignKey(
                entity = DerivedRecordEntity::class,
                parentColumns = ["id"],
                childColumns = ["id"],
                onDelete = ForeignKey.CASCADE,
            ),
            ForeignKey(
                entity = MerchantEntity::class,
                parentColumns = ["id"],
                childColumns = ["merchantId"],
                onDelete = ForeignKey.CASCADE,
            ),
        ],
)
data class MerchantRelationshipEntity(
    @PrimaryKey val merchantId: String,
    val id: String,
    val firstSeenAt: Instant,
    val lastSeenAt: Instant,
    val relationshipType: String,
    val relationshipState: String,
    val confidence: Double,
    val updatedAt: Instant,
)

@Entity(
    tableName = "relationship_features",
    foreignKeys =
        [
            ForeignKey(
                entity = MerchantRelationshipEntity::class,
                parentColumns = ["merchantId"],
                childColumns = ["merchantId"],
                onDelete = ForeignKey.CASCADE,
            )
        ],
)
data class RelationshipFeaturesEntity(
    @PrimaryKey val merchantId: String,
    val eventCount30d: Int,
    val eventCount90d: Int,
    val eventCount365d: Int,
    val medianIntervalHours: Double?,
    val intervalMadHours: Double?,
    val dominantDayOfWeek: Int?,
    val regularityScore: Double,
)

@Entity(
    tableName = "provenance_edges",
    primaryKeys = ["derivedId", "sourceId"],
    indices = [Index("sourceId")],
    foreignKeys =
        [
            ForeignKey(
                entity = DerivedRecordEntity::class,
                parentColumns = ["id"],
                childColumns = ["derivedId"],
                onDelete = ForeignKey.CASCADE,
            ),
            ForeignKey(
                entity = ObservationEntity::class,
                parentColumns = ["id"],
                childColumns = ["sourceId"],
                onDelete = ForeignKey.RESTRICT,
            ),
        ],
)
data class ProvenanceEdgeEntity(
    val derivedId: String,
    val sourceId: String,
    val sourceKind: String = "OBSERVATION",
)

@Entity(
    tableName = "pending_recomputations",
    foreignKeys =
        [
            ForeignKey(
                entity = MerchantEntity::class,
                parentColumns = ["id"],
                childColumns = ["merchantId"],
                onDelete = ForeignKey.CASCADE,
            )
        ],
)
data class PendingRecomputationEntity(@PrimaryKey val merchantId: String, val requestedAt: Instant)

@Entity(tableName = "egress_audit", indices = [Index("occurredAt")])
data class EgressAuditEntity(
    @PrimaryKey val id: String,
    val occurredAt: Instant,
    val purpose: String,
    val destinationClass: String,
    val payloadClass: String,
    val decision: String,
    val reasonCode: String,
    val campaignId: String?,
)

/**
 * A conversation message. Agent messages about a merchant are derived records ([derivedId] = [id])
 * with provenance edges to their supporting observations, so deleting that evidence deletes the
 * message. User messages and merchant-free agent messages have no [derivedId].
 */
@Entity(
    tableName = "agent_messages",
    indices = [Index("derivedId"), Index(value = ["topic"], unique = true), Index("createdAt")],
    foreignKeys =
        [
            ForeignKey(
                entity = DerivedRecordEntity::class,
                parentColumns = ["id"],
                childColumns = ["derivedId"],
                onDelete = ForeignKey.CASCADE,
            )
        ],
)
data class AgentMessageEntity(
    @PrimaryKey val id: String,
    val derivedId: String?,
    val role: String,
    val kind: String,
    val text: String,
    val merchantId: String?,
    val topic: String?,
    val modelPhrased: Boolean,
    val createdAt: Instant,
    /** When this message was shown as an OX Agent notification (PR-016); null if never. */
    val notifiedAt: Instant? = null,
)

/** Read as a single Room transaction: no mixed generations of features/provenance. */
data class RelationshipRecord(
    @Embedded val relationship: MerchantRelationshipEntity,
    @Relation(parentColumn = "merchantId", entityColumn = "merchantId")
    val features: RelationshipFeaturesEntity,
    @Relation(parentColumn = "id", entityColumn = "derivedId")
    val provenance: List<ProvenanceEdgeEntity>,
)

data class EventRecord(
    @Embedded val event: MerchantEventEntity,
    @Relation(parentColumn = "id", entityColumn = "derivedId")
    val provenance: List<ProvenanceEdgeEntity>,
)

@Entity(
    tableName = "negative_events",
    indices = [Index(value = ["merchantId"], unique = true)],
    foreignKeys =
        [
            ForeignKey(
                entity = DerivedRecordEntity::class,
                parentColumns = ["id"],
                childColumns = ["id"],
                onDelete = ForeignKey.CASCADE,
            )
        ],
)
data class NegativeEventEntity(
    @PrimaryKey val id: String,
    val merchantId: String,
    val expectedAt: Instant,
    val evaluatedAt: Instant,
    val expectedIntervalHours: Double,
    val gapHours: Double,
    val confidence: Double,
    val severity: String,
)

data class NegativeEventRecord(
    @Embedded val event: NegativeEventEntity,
    @Relation(parentColumn = "id", entityColumn = "derivedId")
    val provenance: List<ProvenanceEdgeEntity>,
)

@Entity(tableName = "lead_consents")
data class LeadConsentEntity(
    @PrimaryKey val id: String,
    val merchantId: String,
    val recipientId: String,
    val recipientName: String,
    val purpose: String,
    val ciphertext: ByteArray,
    val payloadHash: String,
    val consentedAt: Instant,
    val revokedAt: Instant?,
    val sample: Boolean,
)
