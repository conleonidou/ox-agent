import { deny, type EgressDecision, type EgressRequest, type PrivacyGate } from './egress';

/**
 * Append-only record of gate decisions. Implementations persist request metadata (purpose,
 * destination, payload class, decision, reason, campaign ID) and never payload contents, digests or
 * consent receipts. Each call appends exactly one new record.
 */
export interface EgressAuditLog {
  record(request: EgressRequest, decision: EgressDecision): Promise<void>;
}

/** Every decision is audited; an unauditable decision fails closed. */
export class AuditedPrivacyGate {
  constructor(
    private readonly gate: PrivacyGate,
    private readonly audit: EgressAuditLog,
  ) {}

  async authorize(request: EgressRequest): Promise<EgressDecision> {
    const decision = this.gate.evaluate(request);
    try {
      await this.audit.record(request, decision);
    } catch {
      return deny('AUDIT_UNAVAILABLE');
    }
    return decision;
  }
}
