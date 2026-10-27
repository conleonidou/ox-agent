package com.personalagent.domain.privacy

import java.security.MessageDigest
import java.time.Instant
import kotlinx.coroutines.flow.Flow

public data class LeadConsent(
    val id: String,
    val merchantId: String,
    val recipientId: String,
    val recipientName: String,
    val purpose: String,
    val summary: String,
    val payloadHash: String,
    val consentedAt: Instant,
    val revokedAt: Instant?,
    val sample: Boolean,
)

public data class LeadReview(
    val merchantId: String,
    val recipientId: String,
    val recipientName: String,
    val purpose: String,
    val summary: String,
    val sample: Boolean,
) {
    init {
        require(
            listOf(merchantId, recipientId, recipientName, purpose).all {
                it.isNotBlank() && it.length <= 256
            }
        )
        require(summary.isNotBlank() && summary.length <= 1000)
    }

    public fun hash(): String {
        val data =
            listOf(
                    "LOCAL_PREVIEW_ONLY_V1",
                    merchantId,
                    recipientId,
                    recipientName,
                    purpose,
                    summary,
                    sample.toString(),
                )
                .joinToString("") { "${it.length}:$it" }
        return MessageDigest.getInstance("SHA-256")
            .digest(data.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }
    }
}

public interface SummaryCipher {
    public fun encrypt(text: String, binding: String): ByteArray

    public fun decrypt(ciphertext: ByteArray, binding: String): String
}

public interface LeadConsentRepository {
    public fun observe(): Flow<List<LeadConsent>>

    public suspend fun optIn(review: LeadReview, reviewedHash: String): LeadConsent

    public suspend fun withdraw(id: String)
}

/** Local preview consent cannot authorize a future network transport. */
public object LeadPrivacyGate {
    public fun permitsLocalConsent(review: LeadReview, reviewedHash: String): Boolean =
        review.hash() == reviewedHash

    public fun permitsDelivery(consent: LeadConsent, review: LeadReview): Boolean = false
}
