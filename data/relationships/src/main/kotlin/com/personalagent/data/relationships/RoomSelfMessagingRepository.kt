package com.personalagent.data.relationships

import com.personalagent.core.database.GraphTransactions
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.core.database.SmsConsentEntity
import com.personalagent.domain.agent.PhoneNumbers
import com.personalagent.domain.agent.SelfMessagingConsent
import com.personalagent.domain.agent.SelfMessagingRepository
import com.personalagent.domain.privacy.SummaryCipher
import java.time.Clock
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

/**
 * SMS opt-in receipts. The phone number is encrypted and bound to the receipt ID; opting out clears
 * it and keeps the receipt. Opting in again always creates a new receipt.
 */
class RoomSelfMessagingRepository(
    private val db: PersonalAgentDatabase,
    private val cipher: SummaryCipher,
    private val clock: Clock,
) : SelfMessagingRepository {
    override fun observe(): Flow<SelfMessagingConsent?> =
        db.smsConsents().observeActive().map { it?.toDomain() }.flowOn(Dispatchers.IO)

    override suspend fun active(): SelfMessagingConsent? = db.smsConsents().active()?.toDomain()

    override suspend fun optIn(phoneNumber: String): SelfMessagingConsent {
        require(PhoneNumbers.normalize(phoneNumber) == phoneNumber) { "Normalize the number first" }
        val now = clock.instant()
        val id = "sms-consent:${UUID.randomUUID()}"
        GraphTransactions(db).atomic {
            db.smsConsents().revokeAll(now)
            db.smsConsents()
                .insert(SmsConsentEntity(id, cipher.encrypt(phoneNumber, id), now, null))
        }
        return SelfMessagingConsent(id, phoneNumber, now)
    }

    override suspend fun optOut() {
        db.smsConsents().revokeAll(clock.instant())
    }

    private fun SmsConsentEntity.toDomain() =
        SelfMessagingConsent(id, cipher.decrypt(phoneCiphertext, id), grantedAt)
}
