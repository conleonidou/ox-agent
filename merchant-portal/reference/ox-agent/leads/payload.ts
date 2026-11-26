import { utf8 } from '../ids';
import { isBlank } from '../model';
import type { EgressConsent, EgressRequest } from '../privacy';
import { sha256Hex } from '../sha256';
import { MAX_LEAD_SUMMARY } from './index';

/**
 * Wire payloads for lead delivery (L-2, lead delivery plan sections 4 and 5.6). They are built and
 * digested here, sealed to the partner's key in ox-crypto, and only ever sent by a later slice after
 * a Privacy Gate ALLOW. Nothing in this file sends anything.
 */

/** One reviewed lead: the summary the user approved, a pseudonymous reply mailbox and nothing else. */
export type LeadPayloadV1 = Readonly<{
  schema: 'lead.v1';
  partnerId: string;
  campaignId: string | null;
  summary: string;
  replyTo: string;
  createdAt: string;
}>;

/** Asks a partner to delete an earlier lead: which one (its digest) and the mailbox it came from. */
export type DeletionPayloadV1 = Readonly<{
  schema: 'deletion.v1';
  partnerId: string;
  leadDigest: string;
  replyTo: string;
  createdAt: string;
}>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const MAILBOX = /^mbx_[A-Za-z0-9_-]{22,64}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DIGEST = /^[0-9a-f]{64}$/;

/** Whole seconds in UTC, e.g. "2026-11-01T10:00:00Z": no fraction that could vary by platform. */
export const wireInstant = (millis: number) => new Date(Math.floor(millis / 1000) * 1000).toISOString().replace('.000Z', 'Z');

/**
 * A reply mailbox ID from fresh random bytes (at least 16), base64url without padding. A new one is
 * made for each subscription, so two partners can never link one person's leads.
 */
export function mailboxId(random: Uint8Array): string {
  if (random.length < 16 || random.length > 48) throw new RangeError('A mailbox needs 16 to 48 random bytes');
  const base64 = btoaBytes(random).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `mbx_${base64}`;
}

export function isValidLeadPayload(p: LeadPayloadV1): boolean {
  return (
    p.schema === 'lead.v1' &&
    ID.test(p.partnerId) &&
    (p.campaignId === null || ID.test(p.campaignId)) &&
    !isBlank(p.summary) &&
    p.summary.length <= MAX_LEAD_SUMMARY &&
    MAILBOX.test(p.replyTo) &&
    INSTANT.test(p.createdAt)
  );
}

export function isValidDeletionPayload(p: DeletionPayloadV1): boolean {
  return p.schema === 'deletion.v1' && ID.test(p.partnerId) && DIGEST.test(p.leadDigest) && MAILBOX.test(p.replyTo) && INSTANT.test(p.createdAt);
}

type Json = string | boolean | null | readonly Json[] | { readonly [key: string]: Json };

/**
 * Canonical JSON (the RFC 8785 subset these payloads need): object keys sorted by UTF-16 code
 * units, no whitespace, strings escaped as JSON.stringify does. Numbers are not allowed, so no
 * float formatting can differ between the phone and the partner.
 */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value !== 'object') throw new TypeError('Only strings, booleans, null, arrays and objects are canonical');
  const object = value as { readonly [key: string]: Json };
  const keys = Object.keys(object).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(object[k]!)}`).join(',')}}`;
}

/** The SHA-256 digest the Privacy Gate and the consent receipt bind to: over the exact bytes sealed. */
export const payloadDigest = (p: LeadPayloadV1 | DeletionPayloadV1) => sha256Hex(utf8(canonicalJson(p)));

export function leadPayload(fields: Omit<LeadPayloadV1, 'schema' | 'createdAt'>, createdAtMillis: number): LeadPayloadV1 {
  const p: LeadPayloadV1 = { schema: 'lead.v1', ...fields, createdAt: wireInstant(createdAtMillis) };
  if (!isValidLeadPayload(p)) throw new RangeError('Invalid lead payload');
  return p;
}

export function deletionPayload(lead: LeadPayloadV1, createdAtMillis: number): DeletionPayloadV1 {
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

/** The gate request for delivering one lead; `consent` is the fresh EXACT_DELIVERY approval. */
export function deliveryRequest(lead: LeadPayloadV1, consent: EgressConsent | null): EgressRequest {
  return {
    purpose: 'MERCHANT_DELIVERY',
    destination: 'MERCHANT',
    payloadClass: 'REVIEWED_SUMMARY',
    campaignId: lead.campaignId,
    userInitiated: true,
    payloadDigest: payloadDigest(lead),
    consent,
  };
}

/**
 * The gate request for deleting a delivered lead; `delivered` is that lead's EXACT_DELIVERY receipt.
 * It is not marked user-initiated: deletion also propagates from removed evidence.
 */
export function deletionRequest(lead: LeadPayloadV1, deletion: DeletionPayloadV1, delivered: EgressConsent | null): EgressRequest {
  return {
    purpose: 'DATA_DELETION',
    destination: 'MERCHANT',
    payloadClass: 'DELETION_REQUEST',
    campaignId: lead.campaignId,
    userInitiated: false,
    payloadDigest: payloadDigest(deletion),
    consent: delivered,
  };
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 without platform APIs (the core is pure). */
export function btoaBytes(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i]!, bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]!;
    out += b === undefined ? '=' : ALPHABET[(n >> 6) & 63]!;
    out += c === undefined ? '=' : ALPHABET[n & 63]!;
  }
  return out;
}

/** The inverse of btoaBytes; null for anything that is not canonical base64. */
export function atobBytes(text: string): Uint8Array | null {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) return null;
  const clean = text.replace(/=+$/, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = [...clean.slice(i, i + 4)].map((ch) => ALPHABET.indexOf(ch));
    const n = (chunk[0]! << 18) | (chunk[1]! << 12) | ((chunk[2] ?? 0) << 6) | (chunk[3] ?? 0);
    out.push((n >> 16) & 255);
    if (chunk.length > 2) out.push((n >> 8) & 255);
    if (chunk.length > 3) out.push(n & 255);
  }
  const bytes = Uint8Array.from(out);
  return btoaBytes(bytes) === text ? bytes : null;
}
