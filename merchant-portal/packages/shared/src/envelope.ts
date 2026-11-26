import { atobBytes } from './encoding';
import { ID, INSTANT, MAILBOX, REPLY_ID } from './payloads';

/**
 * `sealed.v1` (decision P1): what the relay sees and stores. Only routing fields and ciphertext;
 * the relay can't read or link what is inside.
 */
export type EnvelopeKind = 'lead' | 'deletion' | 'reply';

export type SealedEnvelope = Readonly<{
  schema: 'sealed.v1';
  kind: EnvelopeKind;
  partnerId: string;
  mailbox: string;
  /** HPKE encapsulated key, base64 (32 bytes for X25519). */
  enc: string;
  /** HPKE ciphertext with its 16-byte tag, base64. */
  ct: string;
  sentAt: string;
  /** Present only on replies, so the merchant can withdraw one. */
  replyId?: string;
}>;

/** HPKE `info` per payload kind (docs/protocols.md §3; lead is upstream, the others P2 and P6). */
export const HPKE_INFO: Readonly<Record<EnvelopeKind, string>> = {
  lead: 'OX lead.v1',
  deletion: 'OX deletion.v1',
  reply: 'OX reply.v1',
};

/** Upper bound on ciphertext: a 1000-character summary is at most ~4 KB of UTF-8 plus JSON. */
export const MAX_CIPHERTEXT_BYTES = 8192;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseEnvelope(v: unknown): SealedEnvelope | null {
  if (!isObject(v)) return null;
  const allowed = ['schema', 'kind', 'partnerId', 'mailbox', 'enc', 'ct', 'sentAt', 'replyId'];
  if (Object.keys(v).some((k) => !allowed.includes(k))) return null;
  const { schema, kind, partnerId, mailbox, enc, ct, sentAt, replyId } = v;
  if (schema !== 'sealed.v1' || (kind !== 'lead' && kind !== 'deletion' && kind !== 'reply')) return null;
  if (typeof partnerId !== 'string' || !ID.test(partnerId)) return null;
  if (typeof mailbox !== 'string' || !MAILBOX.test(mailbox)) return null;
  if (typeof enc !== 'string' || atobBytes(enc)?.length !== 32) return null;
  if (typeof ct !== 'string') return null;
  const ctBytes = atobBytes(ct);
  if (ctBytes === null || ctBytes.length < 17 || ctBytes.length > MAX_CIPHERTEXT_BYTES) return null;
  if (typeof sentAt !== 'string' || !INSTANT.test(sentAt)) return null;
  if (kind === 'reply') {
    if (typeof replyId !== 'string' || !REPLY_ID.test(replyId)) return null;
    return { schema, kind, partnerId, mailbox, enc, ct, sentAt, replyId };
  }
  if (replyId !== undefined) return null;
  return { schema, kind, partnerId, mailbox, enc, ct, sentAt };
}
