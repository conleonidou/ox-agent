import { Chacha20Poly1305 } from '@hpke/chacha20poly1305';
import { CipherSuite } from '@hpke/core';
import { DhkemX25519HkdfSha256, HkdfSha256 } from '@hpke/dhkem-x25519';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { atobBytes, btoaBytes, HPKE_INFO, hexBytes, utf8Bytes, type EnvelopeKind } from '@ox-portal/shared';

/**
 * Cryptography for the portal, relay tests and phone simulator. Matches the phone's LeadSealer.swift:
 * HPKE base mode (RFC 9180) with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and ChaCha20-Poly1305;
 * `info` names the payload kind and the partner ID is the AAD. Pure JavaScript primitives (noble),
 * so it behaves the same in every browser and in Node.
 */

const suite = new CipherSuite({ kem: new DhkemX25519HkdfSha256(), kdf: new HkdfSha256(), aead: new Chacha20Poly1305() });

export type KeyPair = Readonly<{ publicKey: Uint8Array; privateKey: Uint8Array }>;
export type Sealed = Readonly<{ enc: Uint8Array; ct: Uint8Array }>;

/** A fresh copy backed by a plain ArrayBuffer, as WebCrypto's types require. */
const copy = (b: Uint8Array): Uint8Array<ArrayBuffer> => Uint8Array.from(b);

/** X25519 key pair for HPKE (lead keys, mailbox reply keys). */
export function generateX25519(): KeyPair {
  const { secretKey, publicKey } = x25519.keygen();
  return { publicKey: copy(publicKey), privateKey: copy(secretKey) };
}

/** Ed25519 key pair for signing (receipt keys, the OX catalog key). */
export function generateEd25519(): KeyPair {
  const { secretKey, publicKey } = ed25519.keygen();
  return { publicKey: copy(publicKey), privateKey: copy(secretKey) };
}

export const x25519PublicKey = (privateKey: Uint8Array) => copy(x25519.getPublicKey(privateKey));
export const ed25519PublicKey = (privateKey: Uint8Array) => copy(ed25519.getPublicKey(privateKey));

export async function seal(kind: EnvelopeKind, plaintext: Uint8Array, recipientPublicKey: Uint8Array, partnerId: string): Promise<Sealed> {
  const recipient = await suite.kem.deserializePublicKey(recipientPublicKey);
  const { ct, enc } = await suite.seal({ recipientPublicKey: recipient, info: utf8Bytes(HPKE_INFO[kind]) }, plaintext, utf8Bytes(partnerId));
  return { enc: new Uint8Array(enc), ct: new Uint8Array(ct) };
}

/** Opens a sealed payload; null on any failure (wrong key, wrong partner, wrong kind, tampering). */
export async function open(kind: EnvelopeKind, sealed: Sealed, recipientPrivateKey: Uint8Array, partnerId: string): Promise<Uint8Array | null> {
  try {
    const key = await suite.kem.deserializePrivateKey(recipientPrivateKey);
    const pt = await suite.open({ recipientKey: key, enc: sealed.enc, info: utf8Bytes(HPKE_INFO[kind]) }, sealed.ct, utf8Bytes(partnerId));
    return new Uint8Array(pt);
  } catch {
    return null;
  }
}

export const sign = (message: Uint8Array, privateKey: Uint8Array) => copy(ed25519.sign(message, privateKey));

export function verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  try {
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

/** Short, human-checkable fingerprint of a public key: first 16 bytes of SHA-256, in groups. */
export async function fingerprint(publicKey: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', copy(publicKey)));
  return hexBytes(digest.slice(0, 16)).toUpperCase().match(/.{4}/g)!.join(' ');
}

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));

// ---- Passphrase-wrapped key storage (docs/privacy-and-security.md §2) ---------------------------

export const PBKDF2_ITERATIONS = 600_000;

export type WrappedSecret = Readonly<{
  schema: 'wrapped.v1';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}>;

async function wrappingKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', copy(utf8Bytes(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: copy(salt), iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypts secret bytes under a passphrase (AES-256-GCM, PBKDF2-SHA256). */
export async function wrapSecret(secret: Uint8Array, passphrase: string, iterations = PBKDF2_ITERATIONS): Promise<WrappedSecret> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await wrappingKey(passphrase, salt, iterations);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, copy(secret)));
  return { schema: 'wrapped.v1', kdf: 'PBKDF2-SHA256', iterations, salt: btoaBytes(salt), iv: btoaBytes(iv), data: btoaBytes(data) };
}

/** Null when the passphrase is wrong or the data was changed. */
export async function unwrapSecret(wrapped: WrappedSecret, passphrase: string): Promise<Uint8Array | null> {
  const salt = atobBytes(wrapped.salt);
  const iv = atobBytes(wrapped.iv);
  const data = atobBytes(wrapped.data);
  if (salt === null || iv === null || data === null || wrapped.iterations < 100_000) return null;
  try {
    const key = await wrappingKey(passphrase, salt, wrapped.iterations);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy(iv) }, key, copy(data)));
  } catch {
    return null;
  }
}

// ---- Generic HPKE with an explicit `info` (portal-internal: grants, restore proofs) ------------

/**
 * Same HPKE suite as leads, but for portal-internal messages that never reach a phone. `info`
 * separates the purposes, so a grant can never be opened as a lead or the other way round.
 */
export async function sealWithInfo(info: string, plaintext: Uint8Array, recipientPublicKey: Uint8Array, aad: Uint8Array): Promise<Sealed> {
  const recipient = await suite.kem.deserializePublicKey(copy(recipientPublicKey));
  const { ct, enc } = await suite.seal({ recipientPublicKey: recipient, info: utf8Bytes(info) }, copy(plaintext), copy(aad));
  return { enc: new Uint8Array(enc), ct: new Uint8Array(ct) };
}

/** Null on any failure. */
export async function openWithInfo(info: string, sealed: Sealed, recipientPrivateKey: Uint8Array, aad: Uint8Array): Promise<Uint8Array | null> {
  try {
    const key = await suite.kem.deserializePrivateKey(copy(recipientPrivateKey));
    const pt = await suite.open({ recipientKey: key, enc: copy(sealed.enc), info: utf8Bytes(info) }, copy(sealed.ct), copy(aad));
    return new Uint8Array(pt);
  } catch {
    return null;
  }
}

// ---- Key wrapping under a passkey's PRF output (WebAuthn `prf` extension) -----------------------

export type PrfWrappedSecret = Readonly<{
  schema: 'prf-wrapped.v1';
  kdf: 'HKDF-SHA256';
  /** HKDF `info`; also the AES-GCM additional data. */
  info: string;
  /** Random HKDF salt, base64 (16 bytes). */
  salt: string;
  iv: string;
  data: string;
}>;

async function hkdfAesKey(ikm: Uint8Array, salt: Uint8Array, info: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', copy(ikm), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: copy(salt), info: copy(utf8Bytes(info)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypts secret bytes under a key derived (HKDF-SHA256) from a 32-byte PRF output. */
export async function wrapWithPrf(secret: Uint8Array, prfOutput: Uint8Array, info: string): Promise<PrfWrappedSecret> {
  if (prfOutput.length < 32) throw new RangeError('The passkey PRF output must be at least 32 bytes.');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await hkdfAesKey(prfOutput, salt, info);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: copy(utf8Bytes(info)) }, key, copy(secret)));
  return { schema: 'prf-wrapped.v1', kdf: 'HKDF-SHA256', info, salt: btoaBytes(salt), iv: btoaBytes(iv), data: btoaBytes(data) };
}

/** Null when the PRF output is wrong (another passkey or salt) or the data was changed. */
export async function unwrapWithPrf(wrapped: PrfWrappedSecret, prfOutput: Uint8Array): Promise<Uint8Array | null> {
  const salt = atobBytes(wrapped.salt);
  const iv = atobBytes(wrapped.iv);
  const data = atobBytes(wrapped.data);
  if (wrapped.schema !== 'prf-wrapped.v1' || salt === null || iv === null || data === null || prfOutput.length < 32) return null;
  try {
    const key = await hkdfAesKey(prfOutput, salt, wrapped.info);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy(iv), additionalData: copy(utf8Bytes(wrapped.info)) }, key, copy(data)));
  } catch {
    return null;
  }
}
