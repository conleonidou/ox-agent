package com.personalagent.data.campaigns

import com.personalagent.core.database.*
import com.personalagent.domain.privacy.*
import java.time.Clock
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

class RoomLeadConsentRepository(
    private val db: PersonalAgentDatabase,
    private val cipher: SummaryCipher,
    private val clock: Clock,
) : LeadConsentRepository {
    override fun observe() =
        db.leadConsents()
            .observe()
            .map { rows -> rows.map { it.toDomain() } }
            .flowOn(Dispatchers.IO)

    override suspend fun optIn(review: LeadReview, reviewedHash: String): LeadConsent =
        GraphTransactions(db).atomic {
            require(LeadPrivacyGate.permitsLocalConsent(review, reviewedHash)) {
                "Review changed; consent required again"
            }
            val now = clock.instant()
            val id = "local-consent:${review.hash()}"
            val active = db.leadConsents().active(review.hash())
            if (active != null) return@atomic active.toDomain()
            val existing = db.leadConsents().find(id)
            if (existing != null && existing.revokedAt == null) return@atomic existing.toDomain()
            // Withdrawn grants are never silently reactivated; a fresh explicit click creates a new
            // receipt.
            val receiptId = if (existing == null) id else "$id:${UUID.randomUUID()}"
            val entity =
                LeadConsentEntity(
                    receiptId,
                    review.merchantId,
                    review.recipientId,
                    review.recipientName,
                    review.purpose,
                    cipher.encrypt(review.summary, review.hash()),
                    review.hash(),
                    now,
                    null,
                    review.sample,
                )
            db.leadConsents().activeForRecipient(review.merchantId, review.recipientId).forEach {
                db.leadConsents().revoke(it.id, now)
            }
            db.leadConsents().insert(entity)
            db.audit()
                .insert(
                    EgressAuditEntity(
                        UUID.randomUUID().toString(),
                        now,
                        "LEAD_PREVIEW",
                        "LOCAL_ONLY",
                        "PERSONAL",
                        "DENY",
                        "CONSENT_RECORDED_NO_DELIVERY",
                        null,
                    )
                )
            entity.toDomain()
        }

    override suspend fun withdraw(id: String) =
        GraphTransactions(db).atomic {
            val row = db.leadConsents().find(id) ?: return@atomic
            if (row.revokedAt != null) return@atomic
            val now = clock.instant()
            db.leadConsents().revoke(id, now)
            db.audit()
                .insert(
                    EgressAuditEntity(
                        UUID.randomUUID().toString(),
                        now,
                        "LEAD_PREVIEW",
                        "LOCAL_ONLY",
                        "PERSONAL",
                        "DENY",
                        "CONSENT_WITHDRAWN",
                        null,
                    )
                )
        }

    private fun LeadConsentEntity.toDomain(): LeadConsent {
        val summary = if (revokedAt == null) cipher.decrypt(ciphertext, payloadHash) else ""
        if (revokedAt == null) {
            require(
                LeadReview(merchantId, recipientId, recipientName, purpose, summary, sample)
                    .hash() == payloadHash
            ) {
                "Consent integrity check failed"
            }
        }
        return LeadConsent(
            id,
            merchantId,
            recipientId,
            recipientName,
            purpose,
            summary,
            payloadHash,
            consentedAt,
            revokedAt,
            sample,
        )
    }
}
