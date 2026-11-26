import {
  ed25519PublicKey,
  generateEd25519,
  generateX25519,
  open,
  openWithInfo,
  randomBytes,
  seal,
  sealWithInfo,
  sign,
  unwrapSecret,
  unwrapWithPrf,
  wrapSecret,
  wrapWithPrf,
  x25519PublicKey,
  type PrfWrappedSecret,
  type WrappedSecret,
} from '@ox-portal/crypto';
import {
  atobBytes,
  btoaBytes,
  canonicalBytes,
  decodeUtf8,
  generateRedemptionCode,
  ID,
  INSTANT,
  utf8Bytes,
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

/** A key version that was replaced ("Replace inbox key") but is kept for the 30-day overlap. */
export type PreviousKeys = Readonly<{ version: number; leadPrivateKey: Uint8Array; receiptPrivateKey: Uint8Array }>;

export type PartnerKeys = Readonly<{
  partnerId: string;
  leadPrivateKey: Uint8Array;
  receiptPrivateKey: Uint8Array;
  /** Server-assigned version of the current key pair (1 for the first). */
  version?: number;
  /** Earlier, not yet retired key versions; opening tries them when the current key can't open. */
  previous?: readonly PreviousKeys[];
  /** Previous versions that exist on the server but could not be opened (e.g. another passphrase). */
  unopenedPrevious?: readonly number[];
}>;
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
/** Opens with the current lead key, then each previous one (the 30-day overlap after a key change). */
async function openAnyKey(kind: 'lead' | 'deletion', envelope: SealedFields, keys: PartnerKeys): Promise<Uint8Array | null> {
  const sealed = sealedOf(envelope);
  for (const key of [keys.leadPrivateKey, ...(keys.previous ?? []).map((p) => p.leadPrivateKey)]) {
    const plaintext = await open(kind, sealed, key, keys.partnerId);
    if (plaintext !== null) return plaintext;
  }
  return null;
}

export async function openLead(envelope: SealedFields, keys: PartnerKeys, campaigns: readonly string[]): Promise<OpenedLead> {
  const plaintext = await openAnyKey('lead', envelope, keys);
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
  const plaintext = await openAnyKey('deletion', envelope, keys);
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
export function recoveryKit(
  partnerId: string,
  wrapped: WrappedKeys,
  published: { leadKey: string; receiptKey: string; keyVersion?: number; previous?: readonly WrappedPrevious[] },
  createdAtMillis: number,
): RecoveryKit {
  const kit: RecoveryKit = { schema: 'ox-portal-recovery.v1', partnerId, createdAt: wireInstant(createdAtMillis), leadKey: published.leadKey, receiptKey: published.receiptKey, wrapped };
  // Optional additions (still v1): the key version and earlier keys kept for the overlap period.
  if (published.keyVersion !== undefined) kit.keyVersion = published.keyVersion;
  const previous = (published.previous ?? []).filter((p): p is WrappedPrevious & { wrappedKeys: WrappedKeys } => p.wrappedKeys !== null);
  if (previous.length > 0) kit.previous = previous.map((p) => ({ version: p.version, leadKey: p.leadKey, receiptKey: p.receiptKey, wrappedKeys: p.wrappedKeys }));
  return kit;
}

// ---- Key versions and the passphrase fallback ---------------------------------------------------

/** A previous key version as GET /api/partner/keys/wrapped returns it (`wrappedKeys` null once retired). */
export type WrappedPrevious = Readonly<{ version: number; leadKey: string; receiptKey: string; wrappedKeys: WrappedKeys | null }>;

/** GET /api/partner/keys/wrapped. */
export type WrappedKeysResponse = Readonly<{ wrappedKeys: WrappedKeys; leadKey: string; receiptKey: string; keyVersion?: number; previous?: readonly WrappedPrevious[] }>;

const matches = (lead: Uint8Array, receipt: Uint8Array, pub: { leadKey: string; receiptKey: string }) =>
  btoaBytes(x25519PublicKey(lead)) === pub.leadKey && btoaBytes(ed25519PublicKey(receipt)) === pub.receiptKey;

/**
 * Passphrase fallback that also opens the previous key versions. Null if the passphrase doesn't
 * open the current keys. Previous versions wrapped under another passphrase are listed in
 * `unopenedPrevious` (they were wrapped before a passphrase change and not re-wrapped).
 */
export async function unlockKeyring(partnerId: string, w: WrappedKeysResponse, passphrase: string): Promise<PartnerKeys | null> {
  const current = await unlockPartnerKeys(partnerId, w.wrappedKeys, passphrase, w);
  if (current === null) return null;
  const previous: PreviousKeys[] = [];
  const unopenedPrevious: number[] = [];
  for (const p of w.previous ?? []) {
    if (p.wrappedKeys === null) continue;
    const lead = await unwrapSecret(p.wrappedKeys.lead, passphrase);
    const receipt = await unwrapSecret(p.wrappedKeys.receipt, passphrase);
    if (lead !== null && receipt !== null && matches(lead, receipt, p)) previous.push({ version: p.version, leadPrivateKey: lead, receiptPrivateKey: receipt });
    else unopenedPrevious.push(p.version);
  }
  return { ...current, version: w.keyVersion ?? 1, previous, unopenedPrevious };
}

/** Wraps each previous key version under a (new) passphrase, for PUT /api/partner/keys `previousWrapped`. */
export async function wrapPreviousKeys(keys: PartnerKeys, passphrase: string, iterations?: number): Promise<{ version: number; wrappedKeys: WrappedKeys }[]> {
  const out: { version: number; wrappedKeys: WrappedKeys }[] = [];
  for (const p of keys.previous ?? []) out.push({ version: p.version, wrappedKeys: await wrapPartnerKeys(p, passphrase, iterations) });
  return out;
}

/**
 * After "Replace inbox key": the new current keys, with the old current version moved into
 * `previous` so leads sealed to it during the overlap can still be opened.
 */
export function rotateKeyring(old: PartnerKeys, next: Pick<NewKeys, 'leadPrivateKey' | 'receiptPrivateKey'>, newVersion: number): PartnerKeys {
  const previous: PreviousKeys[] = [{ version: old.version ?? 1, leadPrivateKey: old.leadPrivateKey, receiptPrivateKey: old.receiptPrivateKey }, ...(old.previous ?? [])];
  return { partnerId: old.partnerId, leadPrivateKey: next.leadPrivateKey, receiptPrivateKey: next.receiptPrivateKey, version: newVersion, previous };
}

// ---- Personal access keys and grants (passkey unlock, decision B10 item 1) ----------------------

/** HKDF `info` (and AES-GCM AAD) for wrapping an access key under a passkey's PRF output. */
export const ACCESS_KEY_INFO = 'OX portal access key v1';
/** HPKE `info` for grants; AAD is `partnerId \n userId`, so a grant can't be moved to someone else. */
export const GRANT_INFO = 'OX portal grant v1';

export type AccessKey = Readonly<{ publicKey: string; privateKey: Uint8Array }>;
export type WrappedAccessKey = PrfWrappedSecret;

/** A person's own X25519 key pair. Only the public half and a PRF-wrapped copy leave the browser. */
export function createAccessKey(): AccessKey {
  const k = generateX25519();
  return { publicKey: btoaBytes(k.publicKey), privateKey: k.privateKey };
}

/** Wraps the access key's private half under the passkey's 32-byte PRF output (HKDF-SHA256 → AES-256-GCM). */
export const wrapAccessKey = (privateKey: Uint8Array, prfOutput: Uint8Array): Promise<WrappedAccessKey> => wrapWithPrf(privateKey, prfOutput, ACCESS_KEY_INFO);

/** Null when the PRF output belongs to another passkey or salt, or the key doesn't match `publicKey`. */
export async function unwrapAccessKey(wrapped: WrappedAccessKey, prfOutput: Uint8Array, publicKey: string): Promise<Uint8Array | null> {
  if (wrapped.info !== ACCESS_KEY_INFO) return null;
  const key = await unwrapWithPrf(wrapped, prfOutput);
  if (key === null || key.length !== 32 || btoaBytes(x25519PublicKey(key)) !== publicKey) return null;
  return key;
}

/** What PUT /api/team/:userId/grant stores: sealed key bundle, plus which key versions it holds. */
export type Grant = Readonly<{ schema: 'grant.v1'; accessKey: string; enc: string; ct: string; keyVersions: readonly number[] }>;

const grantAad = (partnerId: string, userId: string) => utf8Bytes(`${partnerId}\n${userId}`);

type KeyringJson = { schema: 'keyring.v1'; partnerId: string; keys: { version: number; lead: string; receipt: string }[] };

/** Seals the partner's private keys (current first, then every non-retired previous version) to a member's access key. */
export async function sealGrant(keys: PartnerKeys, to: { userId: string; accessPublicKey: string }): Promise<Grant> {
  const pub = atobBytes(to.accessPublicKey);
  if (pub === null || pub.length !== 32) throw new RangeError('Not an access public key.');
  const all = [{ version: keys.version ?? 1, leadPrivateKey: keys.leadPrivateKey, receiptPrivateKey: keys.receiptPrivateKey }, ...(keys.previous ?? [])];
  const ring: KeyringJson = { schema: 'keyring.v1', partnerId: keys.partnerId, keys: all.map((k) => ({ version: k.version, lead: btoaBytes(k.leadPrivateKey), receipt: btoaBytes(k.receiptPrivateKey) })) };
  const sealed = await sealWithInfo(GRANT_INFO, utf8Bytes(JSON.stringify(ring)), pub, grantAad(keys.partnerId, to.userId));
  return { schema: 'grant.v1', accessKey: to.accessPublicKey, enc: btoaBytes(sealed.enc), ct: btoaBytes(sealed.ct), keyVersions: all.map((k) => k.version) };
}

/**
 * Opens a grant with the member's unwrapped access key. Null unless it opens, belongs to this
 * partner and user, and its first key pair matches the published current keys.
 */
export async function openGrant(
  grant: Grant,
  accessPrivateKey: Uint8Array,
  ctx: { partnerId: string; userId: string; published: { leadKey: string; receiptKey: string } },
): Promise<PartnerKeys | null> {
  const enc = atobBytes(grant.enc);
  const ct = atobBytes(grant.ct);
  if (grant.schema !== 'grant.v1' || enc === null || ct === null) return null;
  const pt = await openWithInfo(GRANT_INFO, { enc, ct }, accessPrivateKey, grantAad(ctx.partnerId, ctx.userId));
  if (pt === null) return null;
  let ring: KeyringJson;
  try {
    ring = JSON.parse(decodeUtf8(pt) ?? '') as KeyringJson;
  } catch {
    return null;
  }
  if (ring?.schema !== 'keyring.v1' || ring.partnerId !== ctx.partnerId || !Array.isArray(ring.keys) || ring.keys.length === 0) return null;
  const decoded = ring.keys.map((k) => ({ version: k.version, leadPrivateKey: atobBytes(String(k.lead)), receiptPrivateKey: atobBytes(String(k.receipt)) }));
  if (decoded.some((k) => !Number.isInteger(k.version) || k.leadPrivateKey?.length !== 32 || k.receiptPrivateKey?.length !== 32)) return null;
  const [cur, ...prev] = decoded as PreviousKeys[];
  if (!matches(cur!.leadPrivateKey, cur!.receiptPrivateKey, ctx.published)) return null;
  return { partnerId: ctx.partnerId, leadPrivateKey: cur!.leadPrivateKey, receiptPrivateKey: cur!.receiptPrivateKey, version: cur!.version, previous: prev };
}

// ---- Recovery file: parse, validate, prove possession for a restore ------------------------------

export type RecoveryKit = {
  schema: 'ox-portal-recovery.v1';
  partnerId: string;
  createdAt: string;
  leadKey: string;
  receiptKey: string;
  wrapped: WrappedKeys;
  keyVersion?: number;
  previous?: { version: number; leadKey: string; receiptKey: string; wrappedKeys: WrappedKeys }[];
};

export type RecoveryProblem = 'NOT_JSON' | 'NOT_A_RECOVERY_FILE' | 'INVALID_PARTNER' | 'INVALID_KEYS' | 'INVALID_WRAPPING' | 'WRONG_PARTNER';

const isKey32 = (v: unknown) => typeof v === 'string' && atobBytes(v)?.length === 32;
const isWrappedSecret = (w: unknown): w is WrappedSecret => {
  const x = w as Record<string, unknown> | null;
  return (
    typeof x === 'object' &&
    x !== null &&
    x.schema === 'wrapped.v1' &&
    x.kdf === 'PBKDF2-SHA256' &&
    typeof x.iterations === 'number' &&
    Number.isInteger(x.iterations) &&
    x.iterations >= 100_000 &&
    x.iterations <= 10_000_000 &&
    atobBytes(String(x.salt))?.length === 16 &&
    atobBytes(String(x.iv))?.length === 12 &&
    (atobBytes(String(x.data))?.length ?? 0) > 16
  );
};
export const isWrappedKeys = (w: unknown): w is WrappedKeys => typeof w === 'object' && w !== null && isWrappedSecret((w as WrappedKeys).lead) && isWrappedSecret((w as WrappedKeys).receipt);

/**
 * Reads a recovery file (the text of the downloaded JSON). Checks structure only; whether the
 * passphrase opens it is checked by `unlockKeyring`. Pass `expectedPartnerId` to refuse another
 * business's file.
 */
export function parseRecoveryFile(text: string, expectedPartnerId?: string): { ok: true; kit: RecoveryKit } | { ok: false; problem: RecoveryProblem } {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { ok: false, problem: 'NOT_JSON' };
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v) || v.schema !== 'ox-portal-recovery.v1') return { ok: false, problem: 'NOT_A_RECOVERY_FILE' };
  if (typeof v.partnerId !== 'string' || !ID.test(v.partnerId) || typeof v.createdAt !== 'string' || !INSTANT.test(v.createdAt)) return { ok: false, problem: 'INVALID_PARTNER' };
  if (!isKey32(v.leadKey) || !isKey32(v.receiptKey)) return { ok: false, problem: 'INVALID_KEYS' };
  if (!isWrappedKeys(v.wrapped)) return { ok: false, problem: 'INVALID_WRAPPING' };
  if (v.keyVersion !== undefined && (!Number.isInteger(v.keyVersion) || (v.keyVersion as number) < 1)) return { ok: false, problem: 'INVALID_KEYS' };
  if (v.previous !== undefined) {
    if (!Array.isArray(v.previous) || v.previous.length > 16) return { ok: false, problem: 'INVALID_KEYS' };
    for (const p of v.previous as Record<string, unknown>[]) {
      if (typeof p !== 'object' || p === null || !Number.isInteger(p.version) || !isKey32(p.leadKey) || !isKey32(p.receiptKey)) return { ok: false, problem: 'INVALID_KEYS' };
      if (!isWrappedKeys(p.wrappedKeys)) return { ok: false, problem: 'INVALID_WRAPPING' };
    }
  }
  if (expectedPartnerId !== undefined && v.partnerId !== expectedPartnerId) return { ok: false, problem: 'WRONG_PARTNER' };
  return { ok: true, kit: v as unknown as RecoveryKit };
}

/** The recovery file in the shape `unlockKeyring` takes. */
export const kitAsWrapped = (kit: RecoveryKit): WrappedKeysResponse => ({
  wrappedKeys: kit.wrapped,
  leadKey: kit.leadKey,
  receiptKey: kit.receiptKey,
  keyVersion: kit.keyVersion ?? 1,
  previous: kit.previous ?? [],
});

/** HPKE `info` and signed-message prefix for proving possession of restored keys. */
export const RESTORE_INFO = 'OX portal restore v1';
export const restoreMessage = (partnerId: string, nonce: string) => utf8Bytes(`${RESTORE_INFO}\n${partnerId}\n${nonce}`);

/** The challenge from POST /api/partner/keys/restore/challenge. */
export type RestoreChallenge = Readonly<{ challengeId: string; nonce: string; leadChallenge: Readonly<{ enc: string; ct: string }> }>;

/**
 * Proves to the API that this browser really opened the recovery file: signs the nonce with the
 * receipt key and opens a secret the API sealed to the lead key. Null if the keys can't do either.
 */
export async function restoreProof(challenge: RestoreChallenge, keys: PartnerKeys): Promise<{ signature: string; leadProof: string } | null> {
  const enc = atobBytes(challenge.leadChallenge.enc);
  const ct = atobBytes(challenge.leadChallenge.ct);
  if (enc === null || ct === null) return null;
  const opened = await openWithInfo(RESTORE_INFO, { enc, ct }, keys.leadPrivateKey, utf8Bytes(keys.partnerId));
  if (opened === null) return null;
  return { signature: btoaBytes(sign(restoreMessage(keys.partnerId, challenge.nonce), keys.receiptPrivateKey)), leadProof: btoaBytes(opened) };
}

// ---- Redemption codes ---------------------------------------------------------------------------

/** A fresh redemption code for an offer, from the browser's cryptographic random source. */
export const newRedemptionCode = (prefix: string) => generateRedemptionCode(prefix, randomBytes);
export { codePrefix, displayRedemptionCode, normaliseRedemptionCode } from '@ox-portal/shared';
