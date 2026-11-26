import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as nodeSign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { btoaBytes, canonicalJson, leadPayload, mailboxId, utf8Bytes, verifyCatalog, type Json } from '@ox-portal/shared';
import { ed25519PublicKey, generateEd25519, generateX25519, open, seal, sign, unwrapSecret, verify, wrapSecret, x25519PublicKey } from '../src/index';

const PARTNER = 'coffee-lab-nicosia';

describe('HPKE sealing', () => {
  const recipient = generateX25519();
  const plaintext = utf8Bytes(
    canonicalJson(leadPayload({ partnerId: PARTNER, campaignId: null, summary: 'Hello.', replyTo: mailboxId(new Uint8Array(16).fill(1)) }, Date.UTC(2026, 10, 1)) as unknown as Json),
  );

  it('opens exactly what was sealed for this partner and kind', async () => {
    const sealed = await seal('lead', plaintext, recipient.publicKey, PARTNER);
    expect(sealed.enc).toHaveLength(32);
    expect(sealed.ct).toHaveLength(plaintext.length + 16);
    expect(await open('lead', sealed, recipient.privateKey, PARTNER)).toEqual(plaintext);
  });

  it('rejects another partner ID, another key, another kind and tampering', async () => {
    const sealed = await seal('lead', plaintext, recipient.publicKey, PARTNER);
    expect(await open('lead', sealed, recipient.privateKey, 'other-partner')).toBeNull();
    expect(await open('lead', sealed, generateX25519().privateKey, PARTNER)).toBeNull();
    expect(await open('deletion', sealed, recipient.privateKey, PARTNER)).toBeNull();
    const ct = Uint8Array.from(sealed.ct);
    ct[0]! ^= 1;
    expect(await open('lead', { enc: sealed.enc, ct }, recipient.privateKey, PARTNER)).toBeNull();
  });

  it('derives public keys from private keys', () => {
    expect(x25519PublicKey(recipient.privateKey)).toEqual(recipient.publicKey);
    const signer = generateEd25519();
    expect(ed25519PublicKey(signer.privateKey)).toEqual(signer.publicKey);
  });
});

describe('Ed25519', () => {
  it('signs and verifies, and refuses changed messages', () => {
    const k = generateEd25519();
    const sig = sign(utf8Bytes('receipt'), k.privateKey);
    expect(verify(utf8Bytes('receipt'), sig, k.publicKey)).toBe(true);
    expect(verify(utf8Bytes('receipt!'), sig, k.publicKey)).toBe(false);
  });

  it('verifies a catalog signed the way the owner’s partner_catalog.mjs signs (Node crypto)', () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
    const pinned = btoaBytes(new Uint8Array(createPublicKey(createPrivateKey(pem)).export({ format: 'der', type: 'spki' }).subarray(-32)));
    const catalog = {
      schema: 'catalog.v1',
      issuedAt: '2026-11-01T00:00:00Z',
      partners: [{ id: PARTNER, displayName: 'Coffee Lab', merchantAliases: ['COFFEE LAB'], purpose: 'Offers for regular customers', leadKey: btoaBytes(generateX25519().publicKey), campaigns: [] }],
    };
    const signature = nodeSign(null, Buffer.from(canonicalJson(catalog), 'utf8'), createPrivateKey(pem)).toString('base64');
    expect(verifyCatalog({ catalog, signature }, pinned, verify).kind).toBe('verified');
    const changed = { ...catalog, issuedAt: '2026-11-02T00:00:00Z' };
    expect(verifyCatalog({ catalog: changed, signature }, pinned, verify)).toEqual({ kind: 'rejected', reason: 'BAD_SIGNATURE' });
  });
});

describe('passphrase wrapping', () => {
  it('round-trips and refuses a wrong passphrase', async () => {
    const secret = generateX25519().privateKey;
    const wrapped = await wrapSecret(secret, 'correct horse battery staple', 100_000);
    expect(await unwrapSecret(wrapped, 'correct horse battery staple')).toEqual(secret);
    expect(await unwrapSecret(wrapped, 'wrong')).toBeNull();
  });
});
