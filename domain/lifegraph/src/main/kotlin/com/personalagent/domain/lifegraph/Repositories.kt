package com.personalagent.domain.lifegraph

import com.personalagent.core.model.*
import java.time.Instant
import kotlinx.coroutines.flow.Flow

public class ObservationConflictException(id: String) :
    IllegalStateException("Observation ID conflict: $id")

public interface ObservationRepository {
    public suspend fun ingest(candidate: ObservationCandidate): String

    public suspend fun delete(id: String)

    public fun recent(limit: Int): Flow<List<Observation>>
}

public interface MerchantRepository {
    public suspend fun snapshot(): MerchantCatalog

    /** Explicit user correction, atomically confirms the target and replaces the alias. */
    public suspend fun confirmAlias(normalizedAlias: String, merchantId: String)

    public suspend fun save(merchant: Merchant)

    public suspend fun find(id: String): Merchant?

    public suspend fun addAlias(alias: MerchantAlias)

    public suspend fun findByAlias(normalizedAlias: String): Merchant?
}

public interface MerchantEventRepository {
    public suspend fun record(event: MerchantEvent)

    public suspend fun history(merchantId: String, since: Instant): List<MerchantEvent>
}

public interface RelationshipRepository {
    public fun all(): Flow<List<MerchantRelationship>>

    public fun one(merchantId: String): Flow<MerchantRelationship?>

    public suspend fun replace(relationship: MerchantRelationship)
}

public interface HabitRecomputation {
    public suspend fun recompute(merchantId: String)

    public suspend fun recomputeAll()

    public suspend fun recomputePending()

    public fun negativeEvents(): Flow<List<NegativeEvent>>
}

/** One consistent, observation-backed snapshot for explainable presentation. */
public data class IntelligenceEntry(
    val merchant: Merchant,
    val relationship: MerchantRelationship,
    val events: List<MerchantEvent>,
    val observations: List<Observation>,
    val negativeEvent: NegativeEvent?,
)

public interface IntelligenceRepository {
    public fun observe(): Flow<List<IntelligenceEntry>>
}
