package com.personalagent.data.relationships

import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.domain.habits.*
import com.personalagent.domain.lifegraph.HabitRecomputation
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

class RoomHabitRecomputation(private val db: PersonalAgentDatabase, private val clock: Clock) :
    HabitRecomputation {
    override suspend fun recompute(merchantId: String) {
        val tx = GraphTransactions(db)
        tx.recomputeMerchant(merchantId) {
            val now = clock.instant()
            val history =
                RoomMerchantEventRepository(db)
                    .history(merchantId, Instant.parse("0001-01-01T00:00:00Z"))
            val analysis =
                RelationshipEngine(Clock.fixed(now, ZoneOffset.UTC)).evaluate(merchantId, history)
            val negative = NegativeEventEngine().evaluate(analysis)
            tx.clearAnalysis(merchantId)
            if (analysis != null) RoomRelationshipRepository(db).replace(analysis.relationship)
            if (negative != null)
                tx.replaceNegative(
                    NegativeEventEntity(
                        negative.id,
                        merchantId,
                        negative.expectedAt,
                        negative.evaluatedAt,
                        negative.expectedIntervalHours,
                        negative.gapHours,
                        negative.confidence,
                        negative.severity.name,
                    ),
                    negative.observationIds,
                )
        }
    }

    override suspend fun recomputeAll() {
        db.merchants().all().forEach { recompute(it.id) }
    }

    override suspend fun recomputePending() {
        db.provenance().pending().forEach { recompute(it.merchantId) }
    }

    override fun negativeEvents(): Flow<List<NegativeEvent>> =
        db.negatives().observe().map { rows ->
            rows.map { row ->
                val e = row.event
                NegativeEvent(
                    e.id,
                    e.merchantId,
                    e.expectedAt,
                    e.evaluatedAt,
                    e.expectedIntervalHours,
                    e.gapHours,
                    e.confidence,
                    NegativeEventSeverity.valueOf(e.severity),
                    row.provenance.map { it.sourceId }.toSet(),
                )
            }
        }
}
