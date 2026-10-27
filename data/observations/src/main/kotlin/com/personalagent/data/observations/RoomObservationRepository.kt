package com.personalagent.data.observations

import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.*
import java.time.Clock
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

class RoomObservationRepository(
    private val db: PersonalAgentDatabase,
    private val clock: Clock,
    private val onDeleted: () -> Unit = {},
) : ObservationRepository {
    private val transactions = GraphTransactions(db)

    override suspend fun ingest(candidate: ObservationCandidate): String {
        val entity =
            ObservationEntity(
                candidate.id,
                candidate.source.name,
                candidate.occurredAt,
                clock.instant(),
                candidate.sourcePackage,
                normalizedPayloadJson = NormalizedPayloadCodec.encode(candidate.normalized),
                confidence = candidate.confidence,
                sensitivity = candidate.sensitivity.name,
            )
        if (!transactions.ingest(entity)) throw ObservationConflictException(candidate.id)
        return candidate.id
    }

    override suspend fun delete(id: String) {
        transactions.deleteObservation(id, clock.instant())
        onDeleted()
    }

    override fun recent(limit: Int): Flow<List<Observation>> {
        require(limit in 1..1000)
        return db.observations().observeRecent(limit).map { rows ->
            rows.map { row ->
                Observation(
                    ObservationCandidate(
                        row.id,
                        SignalSource.valueOf(row.sourceType),
                        row.occurredAt,
                        row.sourcePackage,
                        NormalizedPayloadCodec.decode(row.normalizedPayloadJson),
                        row.confidence,
                        Sensitivity.valueOf(row.sensitivity),
                    ),
                    row.receivedAt,
                )
            }
        }
    }
}
