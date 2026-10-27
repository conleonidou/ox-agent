package com.personalagent.data.merchants

import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.MerchantRepository

class RoomMerchantRepository(private val db: PersonalAgentDatabase) : MerchantRepository {
    override suspend fun snapshot(): MerchantCatalog {
        val (merchants, aliases) = GraphTransactions(db).merchantSnapshot()
        return MerchantCatalog(
            merchants.map { it.toDomain() },
            aliases.map {
                MerchantAlias(it.normalizedAlias, it.merchantId, it.version, it.userConfirmed)
            },
        )
    }

    override suspend fun confirmAlias(normalizedAlias: String, merchantId: String) {
        GraphTransactions(db).confirmAlias(normalizedAlias, merchantId)
    }

    override suspend fun save(merchant: Merchant) {
        db.merchants().upsert(merchant.toEntity())
    }

    override suspend fun find(id: String): Merchant? = db.merchants().find(id)?.toDomain()

    override suspend fun addAlias(alias: MerchantAlias) {
        GraphTransactions(db)
            .addAlias(
                MerchantAliasEntity(
                    alias.normalizedAlias,
                    alias.merchantId,
                    alias.version,
                    alias.userConfirmed,
                )
            )
    }

    override suspend fun findByAlias(normalizedAlias: String): Merchant? =
        db.merchants().alias(normalizedAlias)?.let { find(it.merchantId) }
}

internal fun Merchant.toEntity(): MerchantEntity =
    MerchantEntity(
        id,
        displayName,
        normalizedName,
        category,
        externalRef,
        resolutionConfidence,
        userConfirmed,
    )

internal fun MerchantEntity.toDomain(): Merchant =
    Merchant(
        id,
        displayName,
        normalizedName,
        category,
        externalRef,
        resolutionConfidence,
        userConfirmed,
    )
