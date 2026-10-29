package com.personalagent.domain.privacy

import kotlinx.coroutines.CancellationException

/**
 * Append-only record of gate decisions. Implementations persist request metadata (purpose,
 * destination, payload class, decision, reason, campaign ID) and never payload contents, digests or
 * consent receipts. Each call appends exactly one new record.
 */
public interface EgressAuditLog {
    public suspend fun record(request: EgressRequest, decision: EgressDecision)
}

/** Every decision is audited; an unauditable decision fails closed. */
public class AuditedPrivacyGate(private val gate: PrivacyGate, private val audit: EgressAuditLog) {
    public suspend fun authorize(request: EgressRequest): EgressDecision {
        val decision = gate.evaluate(request)
        try {
            audit.record(request, decision)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            return EgressDecision.Deny(EgressReason.AUDIT_UNAVAILABLE)
        }
        return decision
    }
}
