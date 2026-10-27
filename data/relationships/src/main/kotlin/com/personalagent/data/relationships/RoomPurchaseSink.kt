package com.personalagent.data.relationships

import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.data.merchants.RoomMerchantRepository
import com.personalagent.data.observations.RoomObservationRepository
import com.personalagent.domain.merchantresolver.*
import com.personalagent.domain.transactions.*
import java.time.Clock

class RoomPurchaseSink(
    private val db: PersonalAgentDatabase,
    private val clock: Clock,
    private val onRecorded: (String) -> Unit = {},
) : ParsedPurchaseSink {
    override suspend fun persist(observationId: String, transaction: ParsedTransaction) {
        val affected =
            GraphTransactions(db).atomic {
                val old = db.observations().find(observationId)
                if (old?.deletedAt != null) return@atomic null
                val descriptor = requireNotNull(transaction.merchantDescriptor)
                RoomObservationRepository(db, clock)
                    .ingest(
                        ObservationCandidate(
                            observationId,
                            SignalSource.TRANSACTION_NOTIFICATION,
                            transaction.occurredAt,
                            transaction.sourcePackage,
                            mapOf(
                                "type" to "TRANSACTION",
                                "merchant_descriptor" to descriptor,
                                "amount_minor" to
                                    requireNotNull(transaction.amountMinor).toString(),
                                "currency" to requireNotNull(transaction.currency),
                            ),
                            transaction.confidence,
                        )
                    )
                val resolved =
                    DeterministicMerchantResolver(RoomMerchantRepository(db))
                        .resolve(descriptor, ResolutionContext())
                val merchant = resolved.merchant ?: return@atomic null
                val eventId = "event:$observationId"
                if (db.provenance().record(eventId) == null)
                    RoomMerchantEventRepository(db, clock)
                        .record(
                            MerchantEvent(
                                eventId,
                                merchant.id,
                                transaction.occurredAt,
                                EventType.PURCHASE_AT_MERCHANT,
                                transaction.amountMinor,
                                transaction.currency,
                                minOf(transaction.confidence, resolved.confidence),
                                setOf(observationId),
                            )
                        )
                merchant.id
            }
        if (affected != null) onRecorded(affected)
    }
}
