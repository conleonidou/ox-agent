package com.personalagent.data.relationships

import com.personalagent.core.database.*
import com.personalagent.core.model.*
import com.personalagent.domain.lifegraph.*
import kotlinx.coroutines.flow.map

class RoomIntelligenceRepository(db: PersonalAgentDatabase) : IntelligenceRepository {
    private val reader = IntelligenceReader(db)

    override fun observe() =
        reader.observe().map { rows ->
            rows.map { row ->
                val m = row.merchant
                IntelligenceEntry(
                    Merchant(
                        m.id,
                        m.displayName,
                        m.normalizedName,
                        m.category,
                        m.externalRef,
                        m.resolutionConfidence,
                        m.userConfirmed,
                    ),
                    row.relationship.toDomain(),
                    row.events.map { record ->
                        val e = record.event
                        MerchantEvent(
                            e.id,
                            e.merchantId,
                            e.occurredAt,
                            EventType.valueOf(e.eventType),
                            e.amountMinor,
                            e.currency,
                            e.confidence,
                            record.provenance.map { it.sourceId }.toSet(),
                        )
                    },
                    row.observations.map { o ->
                        Observation(
                            ObservationCandidate(
                                o.id,
                                SignalSource.valueOf(o.sourceType),
                                o.occurredAt,
                                o.sourcePackage,
                                NormalizedPayloadCodec.decode(o.normalizedPayloadJson),
                                o.confidence,
                                Sensitivity.valueOf(o.sensitivity),
                            ),
                            o.receivedAt,
                        )
                    },
                    row.negative?.let { record ->
                        val n = record.event
                        NegativeEvent(
                            n.id,
                            n.merchantId,
                            n.expectedAt,
                            n.evaluatedAt,
                            n.expectedIntervalHours,
                            n.gapHours,
                            n.confidence,
                            NegativeEventSeverity.valueOf(n.severity),
                            record.provenance.map { it.sourceId }.toSet(),
                        )
                    },
                )
            }
        }
}
