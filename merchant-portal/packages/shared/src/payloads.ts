import { isBlank } from './campaigns/model';
import { atobBytes, base64Url, canonicalJson, utf8, type Json } from './encoding';
import { sha256Hex } from './sha256';

/**
 * Wire payloads (docs/protocols.md). `lead.v1` and `deletion.v1` follow ox-agent
 * mobile/src/core/leads/payload.ts exactly; `lead.v2`, `receipt.v1` and `reply.v1` are this
 * project's proposals (decisions P3, P4, P6) and must be agreed upstream before real use.
 */

export const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const MAILBOX = /^mbx_[A-Za-z0-9_-]{22,64}$/;
export const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
export const DIGEST = /^[0-9a-f]{64}$/;
export const REPLY_ID = /^rpl_[A-Za-z0-9_-]{22,64}$/;

/** ox-agent MAX_LEAD_SUMMARY. */
export const MAX_LEAD_SUMMARY = 1000;
export const MAX_REPLY_TITLE = 80;
export const MAX_REPLY_BODY = 500;

export type LeadPayloadV1 = Readonly<{
  schema: 'lead.v1';
  partnerId: string;
  campaignId: string | null;
  summary: string;
  replyTo: string;
  createdAt: string;
}>;

/** Proposal P3: v1 plus the customer's X25519 reply key for this mailbox (raw 32 bytes, base64). */
export type LeadPayloadV2 = Readonly<Omit<LeadPayloadV1, 'schema'> & { schema: 'lead.v2'; replyKey: string }>;

export type LeadPayload = LeadPayloadV1 | LeadPayloadV2;

export type DeletionPayloadV1 = Readonly<{
  schema: 'deletion.v1';
  partnerId: string;
  leadDigest: string;
  replyTo: string;
  createdAt: string;
}>;

/** Proposal P4: what the merchant signs to say a lead arrived. */
export type ReceiptV1 = Readonly<{
  schema: 'receipt.v1';
  partnerId: string;
  leadDigest: string;
  replyTo: string;
  receivedAt: string;
}>;

/** Proposal P6: an offer sealed to the lead's reply key. */
export type ReplyV1 = Readonly<{
  schema: 'reply.v1';
  partnerId: string;
  replyTo: string;
  inReplyTo: string;
  replyId: string;
  title: string;
  body: string;
  validUntil: string | null;
  createdAt: string;
}>;

export type AnyPayload = LeadPayload | DeletionPayloadV1 | ReceiptV1 | ReplyV1;

/** Whole seconds in UTC, e.g. "2026-11-01T10:00:00Z". */
export const wireInstant = (millis: number) => new Date(Math.floor(millis / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/** A mailbox ID from 16 to 48 fresh random bytes, base64url without padding. */
export function mailboxId(random: Uint8Array): string {
  if (random.length < 16 || random.length > 48) throw new RangeError('A mailbox needs 16 to 48 random bytes');
  return `mbx_${base64Url(random)}`;
}

export function replyId(random: Uint8Array): string {
  if (random.length < 16 || random.length > 48) throw new RangeError('A reply ID needs 16 to 48 random bytes');
  return `rpl_${base64Url(random)}`;
}

const exactKeys = (v: object, keys: readonly string[]) => {
  const own = Object.keys(v).sort();
  return own.length === keys.length && [...keys].sort().every((k, i) => own[i] === k);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string';
const key32 = (v: unknown) => str(v) && atobBytes(v)?.length === 32;

const LEAD_V1_KEYS = ['schema', 'partnerId', 'campaignId', 'summary', 'replyTo', 'createdAt'] as const;

function leadCore(p: Record<string, unknown>): boolean {
  return (
    str(p.partnerId) &&
    ID.test(p.partnerId) &&
    (p.campaignId === null || (str(p.campaignId) && ID.test(p.campaignId))) &&
    str(p.summary) &&
    !isBlank(p.summary) &&
    p.summary.length <= MAX_LEAD_SUMMARY &&
    str(p.replyTo) &&
    MAILBOX.test(p.replyTo) &&
    str(p.createdAt) &&
    INSTANT.test(p.createdAt)
  );
}

/** ox-agent isValidLeadPayload, plus exact keys since the portal receives untrusted JSON. */
export function isValidLeadPayload(v: unknown): v is LeadPayload {
  if (!isObject(v)) return false;
  if (v.schema === 'lead.v1') return exactKeys(v, LEAD_V1_KEYS) && leadCore(v);
  if (v.schema === 'lead.v2') return exactKeys(v, [...LEAD_V1_KEYS, 'replyKey']) && leadCore(v) && key32(v.replyKey);
  return false;
}

export function isValidDeletionPayload(v: unknown): v is DeletionPayloadV1 {
  return (
    isObject(v) &&
    exactKeys(v, ['schema', 'partnerId', 'leadDigest', 'replyTo', 'createdAt']) &&
    v.schema === 'deletion.v1' &&
    str(v.partnerId) &&
    ID.test(v.partnerId) &&
    str(v.leadDigest) &&
    DIGEST.test(v.leadDigest) &&
    str(v.replyTo) &&
    MAILBOX.test(v.replyTo) &&
    str(v.createdAt) &&
    INSTANT.test(v.createdAt)
  );
}

export function isValidReceipt(v: unknown): v is ReceiptV1 {
  return (
    isObject(v) &&
    exactKeys(v, ['schema', 'partnerId', 'leadDigest', 'replyTo', 'receivedAt']) &&
    v.schema === 'receipt.v1' &&
    str(v.partnerId) &&
    ID.test(v.partnerId) &&
    str(v.leadDigest) &&
    DIGEST.test(v.leadDigest) &&
    str(v.replyTo) &&
    MAILBOX.test(v.replyTo) &&
    str(v.receivedAt) &&
    INSTANT.test(v.receivedAt)
  );
}

export function isValidReply(v: unknown): v is ReplyV1 {
  return (
    isObject(v) &&
    exactKeys(v, ['schema', 'partnerId', 'replyTo', 'inReplyTo', 'replyId', 'title', 'body', 'validUntil', 'createdAt']) &&
    v.schema === 'reply.v1' &&
    str(v.partnerId) &&
    ID.test(v.partnerId) &&
    str(v.replyTo) &&
    MAILBOX.test(v.replyTo) &&
    str(v.inReplyTo) &&
    DIGEST.test(v.inReplyTo) &&
    str(v.replyId) &&
    REPLY_ID.test(v.replyId) &&
    str(v.title) &&
    !isBlank(v.title) &&
    v.title.length <= MAX_REPLY_TITLE &&
    str(v.body) &&
    !isBlank(v.body) &&
    v.body.length <= MAX_REPLY_BODY &&
    (v.validUntil === null || (str(v.validUntil) && INSTANT.test(v.validUntil))) &&
    str(v.createdAt) &&
    INSTANT.test(v.createdAt)
  );
}

/** SHA-256 over the exact canonical bytes: what the gate, receipts and deletions bind to. */
export const payloadDigest = (p: AnyPayload) => sha256Hex(utf8(canonicalJson(p as unknown as Json)));

export function leadPayload(fields: Omit<LeadPayloadV1, 'schema' | 'createdAt'>, createdAtMillis: number): LeadPayloadV1 {
  const p: LeadPayloadV1 = { schema: 'lead.v1', ...fields, createdAt: wireInstant(createdAtMillis) };
  if (!isValidLeadPayload(p)) throw new RangeError('Invalid lead payload');
  return p;
}

export function leadPayloadV2(fields: Omit<LeadPayloadV2, 'schema' | 'createdAt'>, createdAtMillis: number): LeadPayloadV2 {
  const p: LeadPayloadV2 = { schema: 'lead.v2', ...fields, createdAt: wireInstant(createdAtMillis) };
  if (!isValidLeadPayload(p)) throw new RangeError('Invalid lead payload');
  return p;
}

export function deletionPayload(lead: LeadPayload, createdAtMillis: number): DeletionPayloadV1 {
  const p: DeletionPayloadV1 = {
    schema: 'deletion.v1',
    partnerId: lead.partnerId,
    leadDigest: payloadDigest(lead),
    replyTo: lead.replyTo,
    createdAt: wireInstant(createdAtMillis),
  };
  if (!isValidDeletionPayload(p)) throw new RangeError('Invalid deletion payload');
  return p;
}

export function receiptFor(lead: LeadPayload, receivedAtMillis: number): ReceiptV1 {
  const p: ReceiptV1 = {
    schema: 'receipt.v1',
    partnerId: lead.partnerId,
    leadDigest: payloadDigest(lead),
    replyTo: lead.replyTo,
    receivedAt: wireInstant(receivedAtMillis),
  };
  if (!isValidReceipt(p)) throw new RangeError('Invalid receipt');
  return p;
}

export function replyPayload(fields: Omit<ReplyV1, 'schema' | 'createdAt'>, createdAtMillis: number): ReplyV1 {
  const p: ReplyV1 = { schema: 'reply.v1', ...fields, createdAt: wireInstant(createdAtMillis) };
  if (!isValidReply(p)) throw new RangeError('Invalid reply');
  return p;
}

export const canonicalBytes = (p: AnyPayload) => Uint8Array.from(utf8(canonicalJson(p as unknown as Json)));
