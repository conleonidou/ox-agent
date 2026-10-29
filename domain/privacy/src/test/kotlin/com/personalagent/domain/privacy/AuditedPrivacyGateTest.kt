package com.personalagent.domain.privacy

import com.personalagent.domain.privacy.EgressDecision.*
import com.personalagent.domain.privacy.EgressReason.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class AuditedPrivacyGateTest {
    private val request =
        EgressRequest(
            EgressPurpose.LOCAL_PREVIEW,
            DestinationClass.LOCAL_ONLY,
            PayloadClass.REVIEWED_SUMMARY,
        )

    private class Log(val failure: Exception? = null) : EgressAuditLog {
        val records = mutableListOf<Pair<EgressRequest, EgressDecision>>()

        override suspend fun record(request: EgressRequest, decision: EgressDecision) {
            failure?.let { throw it }
            records += request to decision
        }
    }

    private fun gate(decision: EgressDecision) =
        object : PrivacyGate {
            override fun evaluate(request: EgressRequest) = decision
        }

    @Test
    fun everyDecisionIsRecordedExactlyOnce() = runBlocking {
        for (decision in
            listOf(
                Allow(LOCAL_ONLY_PROCESSING),
                AskUser(EXACT_CONSENT_REQUIRED),
                Deny(UNSUPPORTED_COMBINATION),
            )) {
            val log = Log()
            val audited = AuditedPrivacyGate(gate(decision), log)
            assertEquals(decision, audited.authorize(request))
            assertEquals(decision, audited.authorize(request))
            assertEquals(listOf(request to decision, request to decision), log.records)
        }
    }

    @Test
    fun auditFailureNeverAllowsOrAsks() = runBlocking {
        for (decision in
            listOf(
                Allow(LOCAL_ONLY_PROCESSING),
                AskUser(EXACT_CONSENT_REQUIRED),
                Deny(UNSUPPORTED_COMBINATION),
            )) {
            val audited =
                AuditedPrivacyGate(gate(decision), Log(IllegalStateException("disk full")))
            assertEquals(Deny(AUDIT_UNAVAILABLE), audited.authorize(request))
        }
    }

    @Test
    fun cancellationIsNotSwallowed() {
        val audited =
            AuditedPrivacyGate(gate(Allow(LOCAL_ONLY_PROCESSING)), Log(CancellationException("x")))
        assertThrows(CancellationException::class.java) {
            runBlocking { audited.authorize(request) }
        }
    }
}
