import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  atobBytes,
  btoaBytes,
  canonicalJson,
  deletionPayload,
  isValidLeadPayload,
  leadPayload,
  leadPayloadV2,
  mailboxId,
  parseCanonical,
  parseEnvelope,
  payloadDigest,
  receiptFor,
  replyId,
  replyPayload,
  utf8Bytes,
  wireInstant,
  type LeadPayloadV1,
} from '../src/index';

const sha256Utf8 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const NOW = Date.parse('2026-11-01T10:00:00.789Z');
const MAILBOX = mailboxId(Uint8Array.from({ length: 16 }, (_, i) => i * 17));
const KEY = btoaBytes(new Uint8Array(32).fill(7));
const lead = (overrides: Partial<Omit<LeadPayloadV1, 'schema' | 'createdAt'>> = {}) =>
  leadPayload({ partnerId: 'coffee-lab-nicosia', campaignId: null, summary: 'I’m a regular customer and would welcome offers.', replyTo: MAILBOX, ...overrides }, NOW);

describe('lead.v1 (upstream parity, ox-agent payload.test.ts)', () => {
  it('produces the exact upstream canonical bytes and digest', () => {
    const p = lead();
    const json = canonicalJson(p);
    expect(json).toBe(
      '{"campaignId":null,"createdAt":"2026-11-01T10:00:00Z","partnerId":"coffee-lab-nicosia","replyTo":"' +
        MAILBOX +
        '","schema":"lead.v1","summary":"I’m a regular customer and would welcome offers."}',
    );
    expect(payloadDigest(p)).toBe(sha256Utf8(json));
    expect(payloadDigest(lead({ summary: 'Something else.' }))).not.toBe(payloadDigest(p));
  });

  it('rejects anything outside the schema, including extra fields such as amounts', () => {
    expect(() => lead({ partnerId: 'bad id' })).toThrow(RangeError);
    expect(() => lead({ campaignId: 'bad id' })).toThrow(RangeError);
    expect(() => lead({ summary: '   ' })).toThrow(RangeError);
    expect(() => lead({ summary: 'x'.repeat(1001) })).toThrow(RangeError);
    expect(() => lead({ replyTo: 'user@example.com' })).toThrow(RangeError);
    expect(isValidLeadPayload({ ...lead(), amount: '4.20' })).toBe(false);
    expect(() => canonicalJson({ amount: 4.2 } as never)).toThrow(TypeError);
  });

  it('makes mailbox IDs and wire instants like upstream', () => {
    expect(MAILBOX).toMatch(/^mbx_[A-Za-z0-9_-]{22}$/);
    expect(() => mailboxId(new Uint8Array(15))).toThrow(RangeError);
    expect(wireInstant(NOW)).toBe('2026-11-01T10:00:00Z');
  });

  it('round-trips base64 like the platform', () => {
    for (const length of [0, 1, 2, 3, 31, 32, 64]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 255);
      const encoded = btoaBytes(bytes);
      expect(encoded).toBe(Buffer.from(bytes).toString('base64'));
      expect(atobBytes(encoded)).toEqual(bytes);
    }
    expect(atobBytes('not base64!')).toBeNull();
  });
});

describe('proposal payloads', () => {
  it('lead.v2 adds exactly a 32-byte reply key', () => {
    const v2 = leadPayloadV2({ partnerId: 'coffee-lab-nicosia', campaignId: null, summary: 'Hello.', replyTo: MAILBOX, replyKey: KEY }, NOW);
    expect(isValidLeadPayload(v2)).toBe(true);
    expect(isValidLeadPayload({ ...v2, replyKey: btoaBytes(new Uint8Array(31)) })).toBe(false);
    expect(isValidLeadPayload({ ...v2, schema: 'lead.v1' })).toBe(false);
  });

  it('deletion and receipt bind to the lead digest', () => {
    const p = lead();
    expect(deletionPayload(p, NOW).leadDigest).toBe(payloadDigest(p));
    expect(receiptFor(p, NOW).leadDigest).toBe(payloadDigest(p));
  });

  it('reply validates limits', () => {
    const base = { partnerId: 'coffee-lab-nicosia', replyTo: MAILBOX, inReplyTo: payloadDigest(lead()), replyId: replyId(new Uint8Array(16)), title: 'A treat', body: 'Your next flat white is on us.', validUntil: null };
    expect(replyPayload(base, NOW).schema).toBe('reply.v1');
    expect(() => replyPayload({ ...base, title: 'x'.repeat(81) }, NOW)).toThrow(RangeError);
  });
});

describe('canonical parsing', () => {
  it('accepts only bytes that are already canonical', () => {
    const json = canonicalJson(lead());
    expect(parseCanonical(utf8Bytes(json))).toEqual(lead());
    expect(parseCanonical(utf8Bytes(JSON.stringify(lead(), null, 1)))).toBeNull();
    expect(parseCanonical(utf8Bytes('{"b":"1","a":"2"}'))).toBeNull();
    expect(parseCanonical(Uint8Array.from([0xff, 0xfe]))).toBeNull();
  });
});

describe('sealed.v1 envelope', () => {
  const env = { schema: 'sealed.v1', kind: 'lead', partnerId: 'coffee-lab-nicosia', mailbox: MAILBOX, enc: KEY, ct: btoaBytes(new Uint8Array(40)), sentAt: '2026-11-01T10:00:05Z' };
  it('accepts routing fields only', () => {
    expect(parseEnvelope(env)).not.toBeNull();
    expect(parseEnvelope({ ...env, ip: '1.2.3.4' })).toBeNull();
    expect(parseEnvelope({ ...env, replyId: replyId(new Uint8Array(16)) })).toBeNull();
    expect(parseEnvelope({ ...env, kind: 'reply' })).toBeNull();
    expect(parseEnvelope({ ...env, ct: btoaBytes(new Uint8Array(9000)) })).toBeNull();
  });
});
