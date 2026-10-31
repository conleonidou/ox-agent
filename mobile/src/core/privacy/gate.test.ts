import { fixedClock } from '../time';
import { AuditedPrivacyGate, type EgressAuditLog } from './audit';
import { allow, askUser, deny, type EgressDecision, type EgressRequest } from './egress';
import { DeterministicPrivacyGate } from './gate';

const now = Date.UTC(2026, 9, 29, 10);
const request: EgressRequest = {
  purpose: 'LOCAL_PREVIEW',
  destination: 'LOCAL_ONLY',
  payloadClass: 'REVIEWED_SUMMARY',
};
const fixed = (decision: EgressDecision) => ({ evaluate: () => decision });

class Log implements EgressAuditLog {
  records: EgressDecision[] = [];
  constructor(private readonly failure?: Error) {}
  async record(_: EgressRequest, decision: EgressDecision) {
    if (this.failure) throw this.failure;
    this.records.push(decision);
  }
}

describe('AuditedPrivacyGate', () => {
  const decisions = [allow('LOCAL_ONLY_PROCESSING'), askUser('EXACT_CONSENT_REQUIRED'), deny('UNSUPPORTED_COMBINATION')];

  it.each(decisions)('records every decision exactly once (%o)', async (decision) => {
    const log = new Log();
    const gate = new AuditedPrivacyGate(fixed(decision), log);
    expect(await gate.authorize(request)).toEqual(decision);
    expect(await gate.authorize(request)).toEqual(decision);
    expect(log.records).toEqual([decision, decision]);
  });

  it.each(decisions)('fails closed when the audit cannot be written (%o)', async (decision) => {
    const gate = new AuditedPrivacyGate(fixed(decision), new Log(new Error('disk full')));
    expect(await gate.authorize(request)).toEqual(deny('AUDIT_UNAVAILABLE'));
  });
});

describe('DeterministicPrivacyGate', () => {
  it('cannot widen consent freshness beyond 15 minutes', () => {
    expect(() => new DeterministicPrivacyGate(fixedClock(now), [], 15 * 60 * 1000 + 1)).toThrow(RangeError);
    expect(() => new DeterministicPrivacyGate(fixedClock(now), [], -1)).toThrow(RangeError);
    expect(() => new DeterministicPrivacyGate(fixedClock(now), [], Number.NaN)).toThrow(RangeError);
  });

  it('production enables nothing remote', () => {
    const gate = new DeterministicPrivacyGate(fixedClock(now));
    expect(
      gate.evaluate({ purpose: 'ANALYTICS', destination: 'ANALYTICS', payloadClass: 'PRIVACY_SAFE_METRIC' }),
    ).toEqual(deny('PROTOCOL_NOT_ENABLED'));
    expect(gate.evaluate(request)).toEqual(allow('LOCAL_ONLY_PROCESSING'));
  });

  it('rejects campaign IDs with a trailing newline (whole-string match, like Kotlin)', () => {
    const gate = new DeterministicPrivacyGate(fixedClock(now), ['ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1']);
    const eligibility = {
      purpose: 'CAMPAIGN_ELIGIBILITY',
      destination: 'CAMPAIGN_SERVICE',
      payloadClass: 'ANONYMOUS_CAMPAIGN_RESULT',
    } as const;
    expect(gate.evaluate({ ...eligibility, campaignId: 'c\n' })).toEqual(deny('INVALID_CAMPAIGN_ID'));
    expect(gate.evaluate({ ...eligibility, campaignId: 'c' })).toEqual(allow('SUPPORTED_ANONYMOUS_PROTOCOL'));
  });
});
