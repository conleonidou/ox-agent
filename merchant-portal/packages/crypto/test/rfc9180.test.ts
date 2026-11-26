import { createDecipheriv, createHmac } from 'node:crypto';
import { x25519 } from '@noble/curves/ed25519.js';
import { describe, expect, it } from 'vitest';
import { utf8Bytes } from '@ox-portal/shared';
import { generateX25519, seal } from '../src/index';

/**
 * An independent, line-by-line RFC 9180 base-mode open for the suite the phone uses
 * (DHKEM(X25519, HKDF-SHA256) 0x0020, HKDF-SHA256 0x0001, ChaCha20-Poly1305 0x0003), built only on
 * Node's HMAC and ChaCha20-Poly1305. If the library and this agree, the library follows the RFC that
 * CryptoKit's HPKE also implements. It does not replace a real round trip with an iPhone.
 */

const cat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const i2osp = (n: number, len: number) => Uint8Array.from({ length: len }, (_, i) => (n >> (8 * (len - 1 - i))) & 0xff);
const hmac = (key: Uint8Array, data: Uint8Array) => new Uint8Array(createHmac('sha256', key).update(data).digest());
const extract = (salt: Uint8Array, ikm: Uint8Array) => hmac(salt.length ? salt : new Uint8Array(32), ikm);
function expand(prk: Uint8Array, info: Uint8Array, length: number) {
  let t = new Uint8Array(0);
  let out = new Uint8Array(0);
  for (let i = 1; out.length < length; i++) {
    t = hmac(prk, cat(t, info, Uint8Array.of(i)));
    out = cat(out, t);
  }
  return out.slice(0, length);
}
const V1 = utf8Bytes('HPKE-v1');
const labeledExtract = (suite: Uint8Array, salt: Uint8Array, label: string, ikm: Uint8Array) => extract(salt, cat(V1, suite, utf8Bytes(label), ikm));
const labeledExpand = (suite: Uint8Array, prk: Uint8Array, label: string, info: Uint8Array, l: number) => expand(prk, cat(i2osp(l, 2), V1, suite, utf8Bytes(label), info), l);

function rfc9180Open(skR: Uint8Array, enc: Uint8Array, info: Uint8Array, aad: Uint8Array, ct: Uint8Array): Uint8Array {
  const kemSuite = cat(utf8Bytes('KEM'), i2osp(0x0020, 2));
  const dh = x25519.getSharedSecret(skR, enc);
  const pkR = x25519.getPublicKey(skR);
  const eaePrk = labeledExtract(kemSuite, new Uint8Array(0), 'eae_prk', dh);
  const sharedSecret = labeledExpand(kemSuite, eaePrk, 'shared_secret', cat(enc, pkR), 32);

  const suite = cat(utf8Bytes('HPKE'), i2osp(0x0020, 2), i2osp(0x0001, 2), i2osp(0x0003, 2));
  const pskIdHash = labeledExtract(suite, new Uint8Array(0), 'psk_id_hash', new Uint8Array(0));
  const infoHash = labeledExtract(suite, new Uint8Array(0), 'info_hash', info);
  const context = cat(Uint8Array.of(0), pskIdHash, infoHash);
  const secret = labeledExtract(suite, sharedSecret, 'secret', new Uint8Array(0));
  const key = labeledExpand(suite, secret, 'key', context, 32);
  const nonce = labeledExpand(suite, secret, 'base_nonce', context, 12);

  const decipher = createDecipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
  decipher.setAAD(aad, { plaintextLength: ct.length - 16 });
  decipher.setAuthTag(ct.subarray(ct.length - 16));
  return new Uint8Array(Buffer.concat([decipher.update(ct.subarray(0, ct.length - 16)), decipher.final()]));
}

describe('RFC 9180 conformance of the sealing library', () => {
  it('an independent RFC 9180 implementation opens what the library seals', async () => {
    const r = generateX25519();
    const plaintext = utf8Bytes('{"schema":"lead.v1","summary":"Grüße ☕"}');
    const sealed = await seal('lead', plaintext, r.publicKey, 'coffee-lab-nicosia');
    const opened = rfc9180Open(r.privateKey, sealed.enc, utf8Bytes('OX lead.v1'), utf8Bytes('coffee-lab-nicosia'), sealed.ct);
    expect(opened).toEqual(plaintext);
  });

  it('the independent implementation also refuses the wrong AAD', async () => {
    const r = generateX25519();
    const sealed = await seal('lead', utf8Bytes('x'), r.publicKey, 'coffee-lab-nicosia');
    expect(() => rfc9180Open(r.privateKey, sealed.enc, utf8Bytes('OX lead.v1'), utf8Bytes('someone-else'), sealed.ct)).toThrow();
  });
});
