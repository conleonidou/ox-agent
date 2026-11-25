import {
  ed25519PublicKey,
  generateEd25519,
  generateX25519,
  open,
  randomBytes,
  seal,
  sign,
  unwrapSecret,
  wrapSecret,
  x25519PublicKey,
  type WrappedSecret,
} from '@ox-portal/crypto';
import {
  atobBytes,
  btoaBytes,
  canonicalBytes,
  isValidDeletionPayload,
  isValidLeadPayload,
  parseCanonical,
  payloadDigest,
  receiptFor,
  replyId,
  replyPayload,
  wireInstant,
  type DeletionPayloadV1,
  type LeadPayload,
  type ReceiptV1,
  type ReplyV1,
  type SealedEnvelope,
} from '@ox-portal/shared';

/**
 * The merchant's side of the protocol, run only where the private keys are (the browser, and tests).
 * Opening follows docs/protocols.md §3: open → canonical → valid → ours → digest.
 */

export type PartnerKeys = Readonly<{ partnerId: string; leadPrivateKey: Uint8Array; receiptPrivateKey: Uint8Array }>;
export type WrappedKeys = Readonly<{ lead: WrappedSecret; receipt: WrappedSecret }>;

export type NewKeys = Readonly<{ leadKey: string; receiptKey: string; leadPrivateKey: Uint8Array; receiptPrivateKey: Uint8Array }>;

/** FR-3: both key pairs, generated here; only the public halves and a wrapped copy leave. */
export function createPartnerKeys(): NewKeys {
  const lead = generateX25519();
  const receipt = generateEd25519();
  return { leadKey: btoaBytes(lead.publicKey), receiptKey: btoaBytes(receipt.publicKey), leadPrivateKey: lead.privateKey, receiptPrivateKey: receipt.privateKey };
}

export const MIN_PASSPHRASE = 12;

export async function wrapPartnerKeys(keys: Pick<NewKeys, 'leadPrivateKey' | 'receiptPrivateKey'>, passphrase: string, iterations?: number): Promise<WrappedKeys> {
  if (passphrase.length < MIN_PASSPHRASE) throw new RangeError(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  return { lead: await wrapSecret(keys.leadPrivateKey, passphrase, iterations), receipt: await wrapSecret(keys.receiptPrivateKey, passphrase, iterations) };
}

/** Unlocks the inbox; null if the passphrase is wrong or the keys don't match the published ones. */
export async function unlockPartnerKeys(partnerId: string, wrapped: WrappedKeys, passphrase: string, published: { leadKey: string; receiptKey: string }): Promise<PartnerKeys | null> {
  const lead = await unwrapSecret(wrapped.lead, passphrase);
  const receipt = await unwrapSecret(wrapped.receipt, passphrase);
  if (lead === null || receipt === null) return null;
  if (btoaBytes(x25519PublicKey(lead)) !== published.leadKey || btoaBytes(ed25519PublicKey(receipt)) !== published.receiptKey) return null;
  return { partnerId, leadPrivateKey: lead, receiptPrivateKey: receipt };
}

export type RejectReason = 'CANNOT_OPEN' | 'NOT_CANONICAL' | 'INVALID_PAYLOAD' | 'WRONG_PARTNER' | 'UNKNOWN_CAMPAIGN' | 'MAILBOX_MISMATCH';

export type OpenedLead =
  | Readonly<{ ok: true; lead: LeadPayload; digest: string; replyable: boolean }>
  | Readonly<{ ok: false; reason: RejectReason }>;

type SealedFields = Pick<SealedEnvelope, 'enc' | 'ct' | 'mailbox'>;

const sealedOf = (e: SealedFields) => ({ enc: atobBytes(e.enc) ?? new Uint8Array(0), ct: atobBytes(e.ct) ?? new Uint8Array(0) });

/** Opens and checks one sealed lead. `campaigns` are this partner's catalog campaign IDs. */
export async function openLead(envelope: SealedFields, keys: PartnerKeys, campaigns: readonly string[]): Promise<OpenedLead> {
  const plaintext = await open('lead', sealedOf(envelope), keys.leadPrivateKey, keys.partnerId);
  if (plaintext === null) return { ok: false, reason: 'CANNOT_OPEN' };
  const value = parseCanonical(plaintext);
  if (value === null) return { ok: false, reason: 'NOT_CANONICAL' };
  if (!isValidLeadPayload(value)) return { ok: false, reason: 'INVALID_PAYLOAD' };
  if (value.partnerId !== keys.partnerId) return { ok: false, reason: 'WRONG_PARTNER' };
  if (value.campaignId !== null && !campaigns.includes(value.campaignId)) return { ok: false, reason: 'UNKNOWN_CAMPAIGN' };
  if (value.replyTo !== envelope.mailbox) return { ok: false, reason: 'MAILBOX_MISMATCH' };
  return { ok: true, lead: value, digest: payloadDigest(value), replyable: value.schema === 'lead.v2' };
}

export type OpenedDeletion = Readonly<{ ok: true; deletion: DeletionPayloadV1 }> | Readonly<{ ok: false; reason: RejectReason }>;

export async function openDeletion(envelope: SealedFields, keys: PartnerKeys): Promise<OpenedDeletion> {
  const plaintext = await open('deletion', sealedOf(envelope), keys.leadPrivateKey, keys.partnerId);
  if (plaintext === null) return { ok: false, reason: 'CANNOT_OPEN' };
  const value = parseCanonical(plaintext);
  if (value === null) return { ok: false, reason: 'NOT_CANONICAL' };
  if (!isValidDeletionPayload(value)) return { ok: false, reason: 'INVALID_PAYLOAD' };
  if (value.partnerId !== keys.partnerId) return { ok: false, reason: 'WRONG_PARTNER' };
  if (value.replyTo !== envelope.mailbox) return { ok: false, reason: 'MAILBOX_MISMATCH' };
  return { ok: true, deletion: value };
}

export type SignedReceipt = Readonly<{ receipt: ReceiptV1; signature: string }>;

export function signReceipt(lead: LeadPayload, keys: PartnerKeys, receivedAtMillis: number): SignedReceipt {
  const receipt = receiptFor(lead, receivedAtMillis);
  return { receipt, signature: btoaBytes(sign(canonicalBytes(receipt), keys.receiptPrivateKey)) };
}

export type SealedReply = Readonly<{ reply: ReplyV1; envelope: SealedEnvelope }>;

/** FR-12/15: an offer sealed to the customer's reply key from a lead.v2. */
export async function sealReply(lead: LeadPayload, offer: { title: string; body: string; validUntil: string | null }, keys: PartnerKeys, nowMillis: number): Promise<SealedReply> {
  if (lead.schema !== 'lead.v2') throw new Error('This lead has no reply key, so a reply can’t be sealed to the customer.');
  const reply = replyPayload(
    { partnerId: keys.partnerId, replyTo: lead.replyTo, inReplyTo: payloadDigest(lead), replyId: replyId(randomBytes(16)), title: offer.title, body: offer.body, validUntil: offer.validUntil },
    nowMillis,
  );
  const sealed = await seal('reply', canonicalBytes(reply), atobBytes(lead.replyKey)!, keys.partnerId);
  return {
    reply,
    envelope: { schema: 'sealed.v1', kind: 'reply', partnerId: keys.partnerId, mailbox: lead.replyTo, enc: btoaBytes(sealed.enc), ct: btoaBytes(sealed.ct), sentAt: wireInstant(nowMillis), replyId: reply.replyId },
  };
}

/** The recovery kit (FR-3): the wrapped keys and public halves, safe to store, useless without the passphrase. */
export function recoveryKit(partnerId: string, wrapped: WrappedKeys, published: { leadKey: string; receiptKey: string }, createdAtMillis: number) {
  return { schema: 'ox-portal-recovery.v1', partnerId, createdAt: wireInstant(createdAtMillis), leadKey: published.leadKey, receiptKey: published.receiptKey, wrapped };
}
