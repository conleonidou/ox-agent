package com.personalagent.data.campaigns

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.domain.privacy.*
import java.time.Clock
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class LeadConsentTest {
    // Test double; production uses Android Keystore authenticated encryption.
    private val cipher =
        object : SummaryCipher {
            override fun encrypt(text: String, binding: String) =
                (binding + ":" + text.reversed()).toByteArray()

            override fun decrypt(ciphertext: ByteArray, binding: String): String {
                val value = ciphertext.toString(Charsets.UTF_8)
                require(value.startsWith("$binding:"))
                return value.removePrefix("$binding:").reversed()
            }
        }
    private val review =
        LeadReview(
            "merchant",
            "partner",
            "Test partner",
            "Relevant offers",
            "My reviewed summary",
            true,
        )

    @Test
    fun consentIsIdempotentAndEditedReviewScrubsPreviousGrant() = runBlocking {
        val db =
            Room.inMemoryDatabaseBuilder(
                    ApplicationProvider.getApplicationContext(),
                    PersonalAgentDatabase::class.java,
                )
                .build()
        try {
            val repo = RoomLeadConsentRepository(db, cipher, Clock.systemUTC())
            val first = repo.optIn(review, review.hash())
            assertEquals(first, repo.optIn(review, review.hash()))
            assertFalse(
                db.leadConsents()
                    .find(first.id)!!
                    .ciphertext
                    .toString(Charsets.UTF_8)
                    .contains(review.summary)
            )
            val edited = review.copy(summary = "Updated reviewed summary")
            val second = repo.optIn(edited, edited.hash())
            assertNotEquals(first.id, second.id)
            assertEquals(0, db.leadConsents().find(first.id)!!.ciphertext.size)
            assertNotNull(db.leadConsents().find(first.id)!!.revokedAt)
            repo.withdraw(second.id)
            repo.withdraw(second.id)
            assertTrue(repo.observe().first().all { it.summary.isEmpty() && it.revokedAt != null })
            val fresh = repo.optIn(edited, edited.hash())
            assertNotEquals(second.id, fresh.id)
            assertEquals(fresh, repo.optIn(edited, edited.hash()))
            // Even with every protocol enabled, a local preview receipt cannot authorize delivery.
            val delivery =
                EgressRequest(
                    EgressPurpose.MERCHANT_DELIVERY,
                    DestinationClass.MERCHANT,
                    PayloadClass.REVIEWED_SUMMARY,
                    userInitiated = true,
                    payloadDigest = edited.hash(),
                    consent = fresh.toEgressConsent(),
                )
            assertEquals(
                EgressDecision.Deny(EgressReason.LOCAL_PREVIEW_CONSENT_NOT_DELIVERY),
                DeterministicPrivacyGate(Clock.systemUTC(), EgressProtocol.entries.toSet())
                    .evaluate(delivery),
            )
            val audit = db.audit().recent(100).first()
            // Three recorded opt-ins and one withdrawal; idempotent repeats add no audit rows.
            assertEquals(
                listOf(
                    "DENY:CONSENT_WITHDRAWN",
                    "ALLOW:LOCAL_ONLY_PROCESSING",
                    "ALLOW:LOCAL_ONLY_PROCESSING",
                    "ALLOW:LOCAL_ONLY_PROCESSING",
                ),
                audit.map { "${it.decision}:${it.reasonCode}" }.sortedDescending(),
            )
            for (row in audit) {
                assertEquals("LOCAL_PREVIEW", row.purpose)
                assertEquals("LOCAL_ONLY", row.destinationClass)
                assertEquals("REVIEWED_SUMMARY", row.payloadClass)
                val text = row.toString()
                for (secret in
                    listOf(
                        review.summary,
                        edited.summary,
                        review.hash(),
                        edited.hash(),
                    )) assertFalse(text.contains(secret))
            }
        } finally {
            db.close()
        }
    }

    @Test
    fun changedRecipientOrSummaryCannotReuseReviewAndMetadataTamperingFails() = runBlocking {
        val db =
            Room.inMemoryDatabaseBuilder(
                    ApplicationProvider.getApplicationContext(),
                    PersonalAgentDatabase::class.java,
                )
                .build()
        try {
            val repo = RoomLeadConsentRepository(db, cipher, Clock.systemUTC())
            for (changed in
                listOf(
                    review.copy(recipientId = "other"),
                    review.copy(summary = "Other text"),
                    review.copy(purpose = "Other purpose"),
                )) {
                try {
                    repo.optIn(changed, review.hash())
                    fail("Changed review accepted")
                } catch (_: IllegalArgumentException) {}
            }
            assertTrue(repo.observe().first().isEmpty())
            val receipt = repo.optIn(review, review.hash())
            db.openHelper.writableDatabase.execSQL(
                "UPDATE lead_consents SET recipientName = 'Changed' WHERE id = ?",
                arrayOf(receipt.id),
            )
            try {
                repo.observe().first()
                fail("Tampered recipient accepted")
            } catch (_: IllegalArgumentException) {}
        } finally {
            db.close()
        }
    }

    @Test
    fun auditFailureRollsBackConsent() = runBlocking {
        val db =
            Room.inMemoryDatabaseBuilder(
                    ApplicationProvider.getApplicationContext(),
                    PersonalAgentDatabase::class.java,
                )
                .build()
        try {
            db.openHelper.writableDatabase.execSQL(
                "CREATE TRIGGER fail_audit BEFORE INSERT ON egress_audit BEGIN SELECT RAISE(ABORT, 'test'); END"
            )
            val repo = RoomLeadConsentRepository(db, cipher, Clock.systemUTC())
            try {
                repo.optIn(review, review.hash())
                fail("Expected rollback")
            } catch (_: IllegalStateException) {}
            assertTrue(repo.observe().first().isEmpty())
            assertTrue(db.leadConsents().activeForRecipient("merchant", "partner").isEmpty())
        } finally {
            db.close()
        }
    }
}
