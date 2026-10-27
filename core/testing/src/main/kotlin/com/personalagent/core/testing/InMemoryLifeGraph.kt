package com.personalagent.core.testing

import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.*
import java.time.Clock
import java.time.Instant
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Atomic, deterministic repository fake; production uses Room. No fixture ingestion or inference.
 */
public class InMemoryLifeGraph(private val clock: Clock) {
    private data class State(
        val observations: Map<String, Observation> = emptyMap(),
        val deleted: Set<String> = emptySet(),
        val merchants: Map<String, Merchant> = emptyMap(),
        val aliases: Map<String, MerchantAlias> = emptyMap(),
        val events: Map<String, MerchantEvent> = emptyMap(),
        val relationships: Map<String, MerchantRelationship> = emptyMap(),
        val pending: Set<String> = emptySet(),
    )

    private val mutex = Mutex()
    private val state = MutableStateFlow(State())
    public val pendingRecomputations: Flow<Set<String>> =
        state.map { it.pending }.distinctUntilChanged()
    public val observations: ObservationRepository =
        object : ObservationRepository {
            override suspend fun ingest(candidate: ObservationCandidate): String =
                mutex.withLock {
                    val s = state.value
                    val copy = candidate.copy(normalized = candidate.normalized.toMap())
                    if (
                        copy.id in s.deleted ||
                            (s.observations[copy.id]?.candidate?.let { it != copy } == true)
                    )
                        throw ObservationConflictException(copy.id)
                    if (copy.id !in s.observations) {
                        val received = clock.instant()
                        validateInstant(received)
                        state.value =
                            s.copy(
                                observations =
                                    s.observations + (copy.id to Observation(copy, received))
                            )
                    }
                    copy.id
                }

            override suspend fun delete(id: String) {
                mutex.withLock {
                    val s = state.value
                    if (id in s.observations) {
                        val affected =
                            s.events.values
                                .filter { id in it.observationIds }
                                .map { it.merchantId } +
                                s.relationships.values
                                    .filter { id in it.observationIds }
                                    .map { it.merchantId }
                        state.value =
                            s.copy(
                                observations = s.observations - id,
                                deleted = s.deleted + id,
                                events = s.events.filterValues { id !in it.observationIds },
                                relationships =
                                    s.relationships.filterValues { id !in it.observationIds },
                                pending = s.pending + affected,
                            )
                    }
                }
            }

            override fun recent(limit: Int): Flow<List<Observation>> {
                require(limit in 1..1000)
                return state
                    .map { s ->
                        s.observations.values
                            .sortedWith(
                                compareByDescending<Observation> { it.candidate.occurredAt }
                                    .thenBy { it.candidate.id }
                            )
                            .take(limit)
                    }
                    .distinctUntilChanged()
            }
        }
    public val merchants: MerchantRepository =
        object : MerchantRepository {
            override suspend fun snapshot(): MerchantCatalog {
                val s = state.value
                return MerchantCatalog(
                    s.merchants.values.sortedBy { it.id },
                    s.aliases.values.sortedBy { it.normalizedAlias },
                )
            }

            override suspend fun confirmAlias(normalizedAlias: String, merchantId: String) {
                mutex.withLock {
                    require(normalizedAlias.isNotBlank())
                    val s = state.value
                    val merchant = requireNotNull(s.merchants[merchantId])
                    val existing = s.aliases[normalizedAlias]
                    val version =
                        if (existing == null) 1
                        else if (existing.merchantId == merchantId && existing.userConfirmed)
                            existing.version
                        else Math.addExact(existing.version, 1)
                    state.value =
                        s.copy(
                            merchants =
                                s.merchants + (merchantId to merchant.copy(userConfirmed = true)),
                            aliases =
                                s.aliases +
                                    (normalizedAlias to
                                        MerchantAlias(normalizedAlias, merchantId, version, true)),
                        )
                }
            }

            override suspend fun save(merchant: Merchant) {
                mutex.withLock {
                    state.value =
                        state.value.copy(
                            merchants = state.value.merchants + (merchant.id to merchant)
                        )
                }
            }

            override suspend fun find(id: String): Merchant? = state.value.merchants[id]

            override suspend fun addAlias(alias: MerchantAlias) {
                mutex.withLock {
                    val s = state.value
                    require(alias.merchantId in s.merchants)
                    require(
                        s.aliases[alias.normalizedAlias] == null ||
                            s.aliases[alias.normalizedAlias] == alias
                    )
                    state.value = s.copy(aliases = s.aliases + (alias.normalizedAlias to alias))
                }
            }

            override suspend fun findByAlias(normalizedAlias: String): Merchant? {
                val s = state.value
                return s.aliases[normalizedAlias]?.let { s.merchants[it.merchantId] }
            }
        }
    public val events: MerchantEventRepository =
        object : MerchantEventRepository {
            override suspend fun record(event: MerchantEvent) {
                mutex.withLock {
                    val s = state.value
                    val copy = event.copy(observationIds = event.observationIds.toSet())
                    requireSources(s, copy.merchantId, copy.observationIds)
                    require(
                        copy.id !in s.events && s.relationships.values.none { it.id == copy.id }
                    )
                    state.value = s.copy(events = s.events + (copy.id to copy))
                }
            }

            override suspend fun history(merchantId: String, since: Instant): List<MerchantEvent> {
                validateInstant(since)
                return state.value.events.values
                    .filter { it.merchantId == merchantId && it.occurredAt >= since }
                    .sortedWith(compareBy<MerchantEvent> { it.occurredAt }.thenBy { it.id })
            }
        }
    public val relationships: RelationshipRepository =
        object : RelationshipRepository {
            override fun all(): Flow<List<MerchantRelationship>> =
                state
                    .map { s ->
                        s.relationships.values.sortedWith(
                            compareByDescending<MerchantRelationship> { it.lastSeenAt }
                                .thenBy { it.merchantId }
                        )
                    }
                    .distinctUntilChanged()

            override fun one(merchantId: String): Flow<MerchantRelationship?> =
                state.map { it.relationships[merchantId] }.distinctUntilChanged()

            override suspend fun replace(relationship: MerchantRelationship) {
                mutex.withLock {
                    val s = state.value
                    val copy =
                        relationship.copy(observationIds = relationship.observationIds.toSet())
                    requireSources(s, copy.merchantId, copy.observationIds)
                    require(
                        copy.id !in s.events &&
                            s.relationships.values.none {
                                it.id == copy.id && it.merchantId != copy.merchantId
                            }
                    )
                    state.value =
                        s.copy(relationships = s.relationships + (copy.merchantId to copy))
                }
            }
        }

    private fun requireSources(s: State, merchant: String, sources: Set<String>) {
        require(
            merchant in s.merchants && sources.isNotEmpty() && sources.all { it in s.observations }
        )
    }
}
