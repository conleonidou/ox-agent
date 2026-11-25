import { sha256Utf8 } from '../../../test/node-crypto';
import { fixedClock } from '../time';
import { DeterministicPrivacyGate, type EgressConsent } from '../privacy';
import {
  atobBytes,
  btoaBytes,
  canonicalJson,
  deletionPayload,
  deletionRequest,
  deliveryRequest,
  leadPayload,
  mailboxId,
  payloadDigest,
  wireInstant,
  type LeadPayloadV1,
} from './payload';

const NOW = Date.parse('2026-11-01T10:00:00.789Z');
const MAILBOX = mailboxId(Uint8Array.from({ length: 16 }, (_, i) => i * 17));
const lead = (overrides: Partial<Omit<LeadPayloadV1, 'schema' | 'createdAt'>> = {}) =>
  leadPayload({ partnerId: 'coffee-lab-nicosia', campaignId: null, summary: 'I’m a regular customer and would welcome offers.', replyTo: MAILBOX, ...overrides }, NOW);

describe('lead.v1 payload', () => {
  it('is canonical JSON with sorted keys and whole-second UTC time, digested over its exact bytes', () => {
    const p = lead();
    const json = canonicalJson(p);
    expect(json).toBe(
      '{"campaignId":null,"createdAt":"2026-11-01T10:00:00Z","partnerId":"coffee-lab-nicosia","replyTo":"' +
        MAILBOX +
        '","schema":"lead.v1","summary":"I’m a regular customer and would welcome offers."}',
    );
    expect(payloadDigest(p)).toBe(sha256Utf8(json));
    // Key order in the object never changes the digest.
    expect(payloadDigest({ ...p, summary: p.summary } as LeadPayloadV1)).toBe(payloadDigest(p));
    expect(payloadDigest(lead({ summary: 'Something else.' }))).not.toBe(payloadDigest(p));
  });

  it('rejects anything outside the schema', () => {
    expect(() => lead({ partnerId: 'bad id' })).toThrow(RangeError);
    expect(() => lead({ campaignId: 'bad id' })).toThrow(RangeError);
    expect(() => lead({ summary: '   ' })).toThrow(RangeError);
    expect(() => lead({ summary: 'x'.repeat(1001) })).toThrow(RangeError);
    expect(() => lead({ replyTo: 'user@example.com' })).toThrow(RangeError);
    expect(() => canonicalJson({ amount: 4.2 } as never)).toThrow(TypeError);
  });

  it('makes base64url mailbox IDs from at least 16 random bytes', () => {
    expect(MAILBOX).toMatch(/^mbx_[A-Za-z0-9_-]{22}$/);
    expect(() => mailboxId(new Uint8Array(15))).toThrow(RangeError);
    expect(wireInstant(NOW)).toBe('2026-11-01T10:00:00Z');
  });

  it('round-trips base64 like the platform', () => {
    for (const length of [0, 1, 2, 3, 31, 32, 64]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 255);
      const encoded = btoaBytes(bytes);
      expect(encoded).toBe(btoa(String.fromCharCode(...bytes)));
      expect(atobBytes(encoded)).toEqual(bytes);
    }
    expect(atobBytes('not base64!')).toBeNull();
    expect(atobBytes('QQ')).toBeNull();
  });
});

describe('delivery and deletion through the Privacy Gate', () => {
  const clock = fixedClock(NOW);
  const enabled = new DeterministicPrivacyGate(clock, ['REVIEWED_SUMMARY_DELIVERY_V1', 'DELETION_REQUEST_V1']);
  const production = new DeterministicPrivacyGate(clock);
  const p = lead();
  const approval: EgressConsent = {
    receiptId: 'r1',
    scope: 'EXACT_DELIVERY',
    purpose: 'MERCHANT_DELIVERY',
    destination: 'MERCHANT',
    payloadClass: 'REVIEWED_SUMMARY',
    payloadDigest: payloadDigest(p),
    campaignId: null,
    grantedAtMillis: NOW - 60_000,
    revokedAtMillis: null,
  };

  it('delivers only with a fresh approval of this exact payload, and never in production', () => {
    expect(enabled.evaluate(deliveryRequest(p, approval))).toEqual({ kind: 'ALLOW', reason: 'EXACT_USER_CONSENT' });
    expect(enabled.evaluate(deliveryRequest(lead({ summary: 'Edited after approval.' }), approval))).toEqual({ kind: 'DENY', reason: 'CONSENT_MISMATCH' });
    expect(enabled.evaluate(deliveryRequest(p, null))).toEqual({ kind: 'ASK_USER', reason: 'EXACT_CONSENT_REQUIRED' });
    expect(production.evaluate(deliveryRequest(p, approval))).toEqual({ kind: 'DENY', reason: 'PROTOCOL_NOT_ENABLED' });
  });

  it('asks for deletion of a delivered lead, even long after and once withdrawn', () => {
    const deletion = deletionPayload(p, NOW + 30 * 86_400_000);
    expect(deletion).toEqual({ schema: 'deletion.v1', partnerId: p.partnerId, leadDigest: payloadDigest(p), replyTo: MAILBOX, createdAt: '2026-12-01T10:00:00Z' });
    const withdrawn = { ...approval, grantedAtMillis: NOW - 30 * 86_400_000, revokedAtMillis: NOW };
    expect(enabled.evaluate(deletionRequest(p, deletion, withdrawn))).toEqual({ kind: 'ALLOW', reason: 'DELETION_OF_DELIVERED_DATA' });
    expect(enabled.evaluate(deletionRequest(p, deletion, null))).toEqual({ kind: 'DENY', reason: 'PRIOR_DELIVERY_REQUIRED' });
    expect(production.evaluate(deletionRequest(p, deletion, withdrawn))).toEqual({ kind: 'DENY', reason: 'PROTOCOL_NOT_ENABLED' });
  });
});
