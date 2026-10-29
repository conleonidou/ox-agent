package com.personalagent.data.campaigns

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.personalagent.core.database.PersonalAgentDatabase
import com.personalagent.domain.privacy.*
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class RoomEgressAuditLogTest {
    private val now = Instant.parse("2026-10-29T10:00:00Z")
    private val clock = Clock.fixed(now, ZoneOffset.UTC)
    private val db =
        Room.inMemoryDatabaseBuilder(
                ApplicationProvider.getApplicationContext(),
                PersonalAgentDatabase::class.java,
            )
            .build()
    private val digest = "d".repeat(64)
    private val consent =
        EgressConsent(
            "receipt-secret",
            ConsentScope.EXACT_DELIVERY,
            EgressPurpose.MERCHANT_DELIVERY,
            DestinationClass.MERCHANT,
            PayloadClass.REVIEWED_SUMMARY,
            digest,
            "campaign-1",
            now,
            null,
        )
    private val request =
        EgressRequest(
            EgressPurpose.MERCHANT_DELIVERY,
            DestinationClass.MERCHANT,
            PayloadClass.REVIEWED_SUMMARY,
            "campaign-1",
            true,
            digest,
            consent,
        )

    @After fun close() = db.close()

    @Test
    fun recordsOnlyPolicyMetadata() = runBlocking {
        val ids = ArrayDeque(listOf("a1", "a2"))
        val log = RoomEgressAuditLog(db, clock) { ids.removeFirst() }
        val gate = AuditedPrivacyGate(DeterministicPrivacyGate(clock), log)
        assertEquals(
            EgressDecision.Deny(EgressReason.PROTOCOL_NOT_ENABLED),
            gate.authorize(request),
        )
        val row = db.audit().recent(10).first().single()
        assertEquals("a1", row.id)
        assertEquals(now, row.occurredAt)
        assertEquals("MERCHANT_DELIVERY", row.purpose)
        assertEquals("MERCHANT", row.destinationClass)
        assertEquals("REVIEWED_SUMMARY", row.payloadClass)
        assertEquals("DENY", row.decision)
        assertEquals("PROTOCOL_NOT_ENABLED", row.reasonCode)
        assertEquals("campaign-1", row.campaignId)
        assertFalse(row.toString().contains(digest))
        assertFalse(row.toString().contains("receipt-secret"))
        db.openHelper.readableDatabase.query("SELECT * FROM egress_audit").use { cursor ->
            assertTrue(cursor.moveToFirst())
            for (i in 0 until cursor.columnCount) {
                val value = cursor.getString(i) ?: continue
                assertFalse(value.contains(digest) || value.contains("receipt-secret"))
            }
        }
        val ask =
            AuditedPrivacyGate(
                    DeterministicPrivacyGate(
                        clock,
                        setOf(EgressProtocol.REVIEWED_SUMMARY_DELIVERY_V1),
                    ),
                    log,
                )
                .authorize(request.copy(consent = null))
        assertEquals(EgressDecision.AskUser(EgressReason.EXACT_CONSENT_REQUIRED), ask)
        assertEquals("ASK_USER", db.audit().recent(10).first().first { it.id == "a2" }.decision)
    }

    @Test
    fun duplicateIdIsRejectedAndNeverOverwritesAnEarlierDecision() = runBlocking {
        val log = RoomEgressAuditLog(db, clock) { "fixed" }
        log.record(request, EgressDecision.Deny(EgressReason.PROTOCOL_NOT_ENABLED))
        try {
            log.record(request, EgressDecision.Allow(EgressReason.EXACT_USER_CONSENT))
            fail("Duplicate audit ID accepted")
        } catch (_: android.database.sqlite.SQLiteException) {}
        assertEquals("DENY", db.audit().recent(10).first().single().decision)
        // Through the gate, the same failure fails closed rather than surfacing an allow.
        val allowAll = DeterministicPrivacyGate(clock, EgressProtocol.entries.toSet())
        assertEquals(
            EgressDecision.Allow(EgressReason.EXACT_USER_CONSENT),
            allowAll.evaluate(request),
        )
        assertEquals(
            EgressDecision.Deny(EgressReason.AUDIT_UNAVAILABLE),
            AuditedPrivacyGate(allowAll, log).authorize(request),
        )
        assertEquals(1, db.audit().recent(10).first().size)
    }

    @Test
    fun auditStorageFailureDeniesAndWritesNothing() = runBlocking {
        db.openHelper.writableDatabase.execSQL(
            "CREATE TRIGGER fail_audit BEFORE INSERT ON egress_audit BEGIN SELECT RAISE(ABORT, 'test'); END"
        )
        val gate =
            AuditedPrivacyGate(
                DeterministicPrivacyGate(clock, EgressProtocol.entries.toSet()),
                RoomEgressAuditLog(db, clock),
            )
        assertEquals(EgressDecision.Deny(EgressReason.AUDIT_UNAVAILABLE), gate.authorize(request))
        assertTrue(db.audit().recent(10).first().isEmpty())
    }
}
