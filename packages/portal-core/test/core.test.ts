import { describe, expect, it } from 'vitest';
import { randomBytes, sealWithInfo, verify } from '@ox-portal/crypto';
import { atobBytes, btoaBytes, leadPayloadV2, mailboxId, canonicalBytes, deletionPayload } from '@ox-portal/shared';
import { seal } from '@ox-portal/crypto';
import {
  createAccessKey,
  createPartnerKeys,
  kitAsWrapped,
  newRedemptionCode,
  normaliseRedemptionCode,
  openDeletion,
  openGrant,
  openLead,
  parseRecoveryFile,
  recoveryKit,
  RESTORE_INFO,
  restoreMessage,
  restoreProof,
  rotateKeyring,
  sealGrant,
  unlockKeyring,
  unwrapAccessKey,
  wrapAccessKey,
  wrapPartnerKeys,
  wrapPreviousKeys,
  type PartnerKeys,
} from '../src/index';

const PARTNER = 'coffee-lab-nicosia';
const PASS = 'a long local test passphrase';
const ITER = 100_000;
/** Stand-in for a passkey's PRF output (WebAuthn `prf` extension): 32 bytes. */
const fakePrf = (fill: number) => new Uint8Array(32).fill(fill);

function keysOf(k: ReturnType<typeof createPartnerKeys>, version = 1): PartnerKeys {
  return { partnerId: PARTNER, leadPrivateKey: k.leadPrivateKey, receiptPrivateKey: k.receiptPrivateKey, version };
}

async function sealedLead(leadKey: string, summary: string) {
  const replyKey = btoaBytes(randomBytes(32));
  const lead = leadPayloadV2({ partnerId: PARTNER, campaignId: null, summary, replyTo: mailboxId(randomBytes(16)), replyKey }, Date.now());
  const s = await seal('lead', canonicalBytes(lead), atobBytes(leadKey)!, PARTNER);
  return { lead, envelope: { enc: btoaBytes(s.enc), ct: btoaBytes(s.ct), mailbox: lead.replyTo } };
}

describe('personal access keys (passkey PRF)', () => {
  it('wraps and unwraps with the same PRF output only', async () => {
    const a = createAccessKey();
    const wrapped = await wrapAccessKey(a.privateKey, fakePrf(7));
    expect(wrapped).toMatchObject({ schema: 'prf-wrapped.v1', kdf: 'HKDF-SHA256', info: 'OX portal access key v1' });
    expect(JSON.stringify(wrapped)).not.toContain(btoaBytes(a.privateKey));
    expect(await unwrapAccessKey(wrapped, fakePrf(7), a.publicKey)).toEqual(a.privateKey);
    expect(await unwrapAccessKey(wrapped, fakePrf(8), a.publicKey)).toBeNull();
    expect(await unwrapAccessKey(wrapped, fakePrf(7), createAccessKey().publicKey)).toBeNull();
    expect(await unwrapAccessKey({ ...wrapped, info: 'something else' }, fakePrf(7), a.publicKey)).toBeNull();
    await expect(wrapAccessKey(a.privateKey, new Uint8Array(16))).rejects.toThrow(RangeError);
  });

  it('a grant sealed to a member opens only with that member’s access key, user and partner', async () => {
    const pk = createPartnerKeys();
    const keys = keysOf(pk);
    const member = createAccessKey();
    const grant = await sealGrant(keys, { userId: 'user-1', accessPublicKey: member.publicKey });
    expect(grant).toMatchObject({ schema: 'grant.v1', accessKey: member.publicKey, keyVersions: [1] });
    expect(JSON.stringify(grant)).not.toContain(btoaBytes(pk.leadPrivateKey));
    const published = { leadKey: pk.leadKey, receiptKey: pk.receiptKey };

    const opened = await openGrant(grant, member.privateKey, { partnerId: PARTNER, userId: 'user-1', published });
    expect(opened?.leadPrivateKey).toEqual(pk.leadPrivateKey);
    expect(opened?.receiptPrivateKey).toEqual(pk.receiptPrivateKey);
    expect(await openGrant(grant, createAccessKey().privateKey, { partnerId: PARTNER, userId: 'user-1', published })).toBeNull();
    expect(await openGrant(grant, member.privateKey, { partnerId: PARTNER, userId: 'user-2', published })).toBeNull();
    expect(await openGrant(grant, member.privateKey, { partnerId: 'other-partner', userId: 'user-1', published })).toBeNull();
    const other = createPartnerKeys();
    expect(await openGrant(grant, member.privateKey, { partnerId: PARTNER, userId: 'user-1', published: { leadKey: other.leadKey, receiptKey: other.receiptKey } })).toBeNull();
  });

  it('full sign-in path: PRF output → access key → grant → inbox opens a lead', async () => {
    const pk = createPartnerKeys();
    const member = createAccessKey();
    const wrapped = await wrapAccessKey(member.privateKey, fakePrf(42));
    const grant = await sealGrant(keysOf(pk), { userId: 'u', accessPublicKey: member.publicKey });
    // …later, on another device, with the same passkey:
    const access = await unwrapAccessKey(wrapped, fakePrf(42), member.publicKey);
    const keys = await openGrant(grant, access!, { partnerId: PARTNER, userId: 'u', published: pk });
    const { envelope } = await sealedLead(pk.leadKey, 'Hello from a test');
    const o = await openLead(envelope, keys!, []);
    expect(o.ok && o.lead.summary).toBe('Hello from a test');
  });
});

describe('previous inbox keys (30-day overlap after “Replace inbox key”)', () => {
  it('opens leads and deletion requests sealed to the old key, via grant and via passphrase', async () => {
    const v1 = createPartnerKeys();
    const v2 = createPartnerKeys();
    const ring = rotateKeyring(keysOf(v1), v2, 2);
    expect(ring.version).toBe(2);
    expect(ring.previous?.map((p) => p.version)).toEqual([1]);

    const old = await sealedLead(v1.leadKey, 'sealed to the old key');
    const fresh = await sealedLead(v2.leadKey, 'sealed to the new key');
    // Without the previous key, the old lead can't be opened.
    expect((await openLead(old.envelope, keysOf(v2, 2), [])).ok).toBe(false);

    const member = createAccessKey();
    const grant = await sealGrant(ring, { userId: 'u', accessPublicKey: member.publicKey });
    expect(grant.keyVersions).toEqual([2, 1]);
    const viaGrant = (await openGrant(grant, member.privateKey, { partnerId: PARTNER, userId: 'u', published: v2 }))!;
    expect(viaGrant.previous).toHaveLength(1);
    for (const keys of [ring, viaGrant]) {
      const a = await openLead(old.envelope, keys, []);
      const b = await openLead(fresh.envelope, keys, []);
      expect(a.ok && a.lead.summary).toBe('sealed to the old key');
      expect(b.ok && b.lead.summary).toBe('sealed to the new key');
    }
    const del = deletionPayload(old.lead, Date.now());
    const sd = await seal('deletion', canonicalBytes(del), atobBytes(v1.leadKey)!, PARTNER);
    const od = await openDeletion({ enc: btoaBytes(sd.enc), ct: btoaBytes(sd.ct), mailbox: old.lead.replyTo }, viaGrant);
    expect(od.ok).toBe(true);

    // Passphrase fallback: the server returns current + previous wrapped bundles.
    const response = {
      wrappedKeys: await wrapPartnerKeys(v2, PASS, ITER),
      leadKey: v2.leadKey,
      receiptKey: v2.receiptKey,
      keyVersion: 2,
      previous: [{ version: 1, leadKey: v1.leadKey, receiptKey: v1.receiptKey, wrappedKeys: (await wrapPreviousKeys(ring, PASS, ITER))[0]!.wrappedKeys }],
    };
    const viaPass = (await unlockKeyring(PARTNER, response, PASS))!;
    expect(viaPass.previous?.map((p) => p.version)).toEqual([1]);
    expect(viaPass.unopenedPrevious).toEqual([]);
    expect((await openLead(old.envelope, viaPass, [])).ok).toBe(true);
    expect(await unlockKeyring(PARTNER, response, 'not the passphrase at all')).toBeNull();

    // A previous version wrapped under an older passphrase is reported, not fatal.
    const mixed = { ...response, previous: [{ ...response.previous[0]!, wrappedKeys: await wrapPartnerKeys(v1, 'the old passphrase here', ITER) }] };
    const partial = (await unlockKeyring(PARTNER, mixed, PASS))!;
    expect(partial.previous).toEqual([]);
    expect(partial.unopenedPrevious).toEqual([1]);
  });
});

describe('recovery file', () => {
  it('round-trips through recoveryKit and parseRecoveryFile, with previous keys', async () => {
    const v1 = createPartnerKeys();
    const v2 = createPartnerKeys();
    const kit = recoveryKit(
      PARTNER,
      await wrapPartnerKeys(v2, PASS, ITER),
      { leadKey: v2.leadKey, receiptKey: v2.receiptKey, keyVersion: 2, previous: [{ version: 1, leadKey: v1.leadKey, receiptKey: v1.receiptKey, wrappedKeys: await wrapPartnerKeys(v1, PASS, ITER) }] },
      Date.now(),
    );
    const text = JSON.stringify(kit, null, 2);
    expect(text).not.toMatch(/privateKey|secretKey|passphrase/);
    const parsed = parseRecoveryFile(text, PARTNER);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const keys = (await unlockKeyring(PARTNER, kitAsWrapped(parsed.kit), PASS))!;
    expect(keys.version).toBe(2);
    expect(keys.previous?.[0]?.leadPrivateKey).toEqual(v1.leadPrivateKey);
  });

  it('refuses files that are not valid recovery files', async () => {
    const k = createPartnerKeys();
    const good = recoveryKit(PARTNER, await wrapPartnerKeys(k, PASS, ITER), k, Date.now());
    expect(parseRecoveryFile('not json')).toEqual({ ok: false, problem: 'NOT_JSON' });
    expect(parseRecoveryFile('[]')).toEqual({ ok: false, problem: 'NOT_A_RECOVERY_FILE' });
    expect(parseRecoveryFile(JSON.stringify({ ...good, schema: 'x' }))).toEqual({ ok: false, problem: 'NOT_A_RECOVERY_FILE' });
    expect(parseRecoveryFile(JSON.stringify({ ...good, partnerId: 'bad id!' }))).toEqual({ ok: false, problem: 'INVALID_PARTNER' });
    expect(parseRecoveryFile(JSON.stringify({ ...good, leadKey: 'AAAA' }))).toEqual({ ok: false, problem: 'INVALID_KEYS' });
    expect(parseRecoveryFile(JSON.stringify({ ...good, wrapped: { ...good.wrapped, lead: { ...good.wrapped.lead, iterations: 1000 } } }))).toEqual({ ok: false, problem: 'INVALID_WRAPPING' });
    expect(parseRecoveryFile(JSON.stringify(good), 'someone-else')).toEqual({ ok: false, problem: 'WRONG_PARTNER' });
    expect(parseRecoveryFile(JSON.stringify(good)).ok).toBe(true);
  });

  it('restoreProof answers a server challenge only with the right keys', async () => {
    const k = createPartnerKeys();
    const keys = keysOf(k);
    const secret = randomBytes(32);
    const sealed = await sealWithInfo(RESTORE_INFO, secret, atobBytes(k.leadKey)!, new TextEncoder().encode(PARTNER));
    const challenge = { challengeId: 'c', nonce: btoaBytes(randomBytes(32)), leadChallenge: { enc: btoaBytes(sealed.enc), ct: btoaBytes(sealed.ct) } };
    const proof = (await restoreProof(challenge, keys))!;
    expect(proof.leadProof).toBe(btoaBytes(secret));
    expect(verify(restoreMessage(PARTNER, challenge.nonce), atobBytes(proof.signature)!, atobBytes(k.receiptKey)!)).toBe(true);
    expect(await restoreProof(challenge, keysOf(createPartnerKeys()))).toBeNull();
  });
});

describe('redemption codes from the browser', () => {
  it('are random, prefixed and normalisable', () => {
    const a = newRedemptionCode('CL');
    const b = newRedemptionCode('CL');
    expect(a).not.toBe(b);
    expect(normaliseRedemptionCode(a.toLowerCase())).toBe(a.replace(/-(\w{4})-(\w{4})$/, '-$1$2'));
  });
});
