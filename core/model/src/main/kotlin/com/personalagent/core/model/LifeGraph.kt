package com.personalagent.core.model

import java.time.Instant
import java.util.UUID

public fun newLocalId(): String = UUID.randomUUID().toString()

public fun validateInstant(value: Instant) {
    require(
        value >= Instant.parse("0001-01-01T00:00:00Z") &&
            value < Instant.parse("+10000-01-01T00:00:00Z")
    )
}

private fun confidence(value: Double) {
    require(value.isFinite() && value in 0.0..1.0)
}

public enum class SignalSource {
    SYNTHETIC,
    TRANSACTION_NOTIFICATION,
    USER_CONFIRMED,
}

public enum class Sensitivity {
    PUBLIC,
    PERSONAL,
    SENSITIVE,
}

public enum class RelationshipType {
    NEW,
    OCCASIONAL,
    REGULAR,
}

public enum class RelationshipState {
    NEW,
    OCCASIONAL,
    REGULAR,
    AT_RISK,
    LAPSED,
    RETURNED,
    DORMANT,
}

public enum class EventType {
    PURCHASE_AT_MERCHANT,
    VISIT_AND_PURCHASE,
    POSSIBLE_VISIT,
}

/** A normalized observation only. Raw notification text is deliberately not an input. */
public data class ObservationCandidate(
    val id: String = newLocalId(),
    val source: SignalSource,
    val occurredAt: Instant,
    val sourcePackage: String? = null,
    val normalized: Map<String, String>,
    val confidence: Double,
    val sensitivity: Sensitivity = Sensitivity.PERSONAL,
) {
    init {
        require(id.isNotBlank())
        validateInstant(occurredAt)
        confidence(confidence)
    }
}

public data class Observation(val candidate: ObservationCandidate, val receivedAt: Instant)

public data class Merchant(
    val id: String = newLocalId(),
    val displayName: String,
    val normalizedName: String,
    val category: String? = null,
    val externalRef: String? = null,
    val resolutionConfidence: Double,
    val userConfirmed: Boolean = false,
) {
    init {
        require(id.isNotBlank() && displayName.isNotBlank() && normalizedName.isNotBlank())
        confidence(resolutionConfidence)
    }
}

/** Matching/normalization is performed by a later resolver, never by storage. */
public data class MerchantAlias(
    val normalizedAlias: String,
    val merchantId: String,
    val version: Int = 1,
    val userConfirmed: Boolean = false,
) {
    init {
        require(normalizedAlias.isNotBlank() && merchantId.isNotBlank() && version > 0)
    }
}

public data class MerchantEvent(
    val id: String = newLocalId(),
    val merchantId: String,
    val occurredAt: Instant,
    val eventType: EventType,
    val amountMinor: Long? = null,
    val currency: String? = null,
    val confidence: Double,
    val observationIds: Set<String>,
) {
    init {
        require(id.isNotBlank() && merchantId.isNotBlank())
        validateInstant(occurredAt)
        confidence(confidence)
        require(observationIds.isNotEmpty() && observationIds.none { it.isBlank() })
        require((amountMinor == null) == (currency == null))
        require(amountMinor == null || amountMinor >= 0)
        require(currency == null || currency.matches(Regex("[A-Z]{3}")))
    }
}

public data class RelationshipFeatures(
    val eventCount30d: Int,
    val eventCount90d: Int,
    val eventCount365d: Int,
    val medianIntervalHours: Double?,
    val intervalMadHours: Double?,
    val dominantDayOfWeek: Int?,
    val regularityScore: Double,
) {
    init {
        require(
            eventCount30d >= 0 && eventCount90d >= eventCount30d && eventCount365d >= eventCount90d
        )
        require(
            medianIntervalHours == null ||
                (medianIntervalHours.isFinite() && medianIntervalHours > 0)
        )
        require(intervalMadHours == null || (intervalMadHours.isFinite() && intervalMadHours >= 0))
        require(dominantDayOfWeek == null || dominantDayOfWeek in 1..7)
        confidence(regularityScore)
    }
}

public data class MerchantRelationship(
    val id: String = newLocalId(),
    val merchantId: String,
    val firstSeenAt: Instant,
    val lastSeenAt: Instant,
    val relationshipType: RelationshipType,
    val state: RelationshipState,
    val confidence: Double,
    val updatedAt: Instant,
    val features: RelationshipFeatures,
    val observationIds: Set<String>,
) {
    init {
        require(id.isNotBlank() && merchantId.isNotBlank())
        listOf(firstSeenAt, lastSeenAt, updatedAt).forEach(::validateInstant)
        require(firstSeenAt <= lastSeenAt && updatedAt >= lastSeenAt)
        confidence(confidence)
        require(observationIds.isNotEmpty() && observationIds.none { it.isBlank() })
    }
}

/** Atomic snapshot used for local merchant candidate generation. */
public data class MerchantCatalog(val merchants: List<Merchant>, val aliases: List<MerchantAlias>)

public enum class NegativeEventSeverity {
    LOW,
    MEDIUM,
    HIGH,
}

/** Absence of an observed purchase, not proof that no real-world purchase occurred. */
public data class NegativeEvent(
    val id: String,
    val merchantId: String,
    val expectedAt: Instant,
    val evaluatedAt: Instant,
    val expectedIntervalHours: Double,
    val gapHours: Double,
    val confidence: Double,
    val severity: NegativeEventSeverity,
    val observationIds: Set<String>,
) {
    init {
        require(id.isNotBlank() && merchantId.isNotBlank())
        validateInstant(expectedAt)
        validateInstant(evaluatedAt)
        require(expectedAt <= evaluatedAt)
        require(expectedIntervalHours.isFinite() && expectedIntervalHours > 0)
        require(gapHours.isFinite() && gapHours >= 0)
        confidence(confidence)
        require(observationIds.isNotEmpty() && observationIds.none { it.isBlank() })
    }
}
