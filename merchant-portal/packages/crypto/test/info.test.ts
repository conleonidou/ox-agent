import { describe, expect, it } from 'vitest';
import { utf8Bytes } from '@ox-portal/shared';
import { generateX25519, open, openWithInfo, sealWithInfo, unwrapWithPrf, wrapWithPrf } from '../src/index';

const AAD = utf8Bytes('coffee-lab-nicosia\nuser-1');

describe('HPKE with an explicit info (grants, restore proofs)', () => {
  it('opens only with the same info, AAD and key, and never as a lead', async () => {
    const k = generateX25519();
    const sealed = await sealWithInfo('OX portal grant v1', utf8Bytes('secret bundle'), k.publicKey, AAD);
    expect(new TextDecoder().decode((await openWithInfo('OX portal grant v1', sealed, k.privateKey, AAD))!)).toBe('secret bundle');
    expect(await openWithInfo('OX portal restore v1', sealed, k.privateKey, AAD)).toBeNull();
    expect(await openWithInfo('OX portal grant v1', sealed, k.privateKey, utf8Bytes('coffee-lab-nicosia\nuser-2'))).toBeNull();
    expect(await openWithInfo('OX portal grant v1', sealed, generateX25519().privateKey, AAD)).toBeNull();
    expect(await open('lead', sealed, k.privateKey, 'coffee-lab-nicosia\nuser-1')).toBeNull();
  });
});

describe('PRF wrapping', () => {
  it('derives a fresh key per wrap (random HKDF salt) and detects tampering', async () => {
    const prf = new Uint8Array(32).fill(9);
    const a = await wrapWithPrf(utf8Bytes('k'), prf, 'OX portal access key v1');
    const b = await wrapWithPrf(utf8Bytes('k'), prf, 'OX portal access key v1');
    expect(a.salt).not.toBe(b.salt);
    expect(a.data).not.toBe(b.data);
    expect(await unwrapWithPrf(a, prf)).toEqual(utf8Bytes('k'));
    expect(await unwrapWithPrf({ ...a, info: 'OX portal access key v2' }, prf)).toBeNull();
    expect(await unwrapWithPrf({ ...a, iv: b.iv }, prf)).toBeNull();
    expect(await unwrapWithPrf(a, new Uint8Array(31))).toBeNull();
  });
});
