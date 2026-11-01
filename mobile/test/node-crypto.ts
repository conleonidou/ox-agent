/**
 * Test-only crypto on Node's built-in module, standing in for CryptoKit: SHA-256 and Ed25519 keys,
 * signatures and verification over raw 32-byte public keys, as the app's catalog uses them.
 */
type Bytes = Uint8Array;
type KeyObject = { export(options: { format: 'der'; type: 'spki' }): Bytes };
type NodeCrypto = {
  createHash(algorithm: 'sha256'): { update(data: string, encoding: 'utf8'): { digest(encoding: 'hex'): string } };
  generateKeyPairSync(type: 'ed25519'): { publicKey: KeyObject; privateKey: unknown };
  createPublicKey(options: { key: Bytes; format: 'der'; type: 'spki' }): unknown;
  sign(algorithm: null, data: Bytes, key: unknown): Bytes;
  verify(algorithm: null, data: Bytes, key: unknown, signature: Bytes): boolean;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const crypto = require('node:crypto') as NodeCrypto;

/** DER prefix of an Ed25519 SubjectPublicKeyInfo; the raw key follows. */
const SPKI_PREFIX = Uint8Array.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);

export const sha256Utf8 = (text: string) => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

export function ed25519() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Uint8Array.from(publicKey.export({ format: 'der', type: 'spki' }).slice(-32));
  return { publicKey: raw, sign: (message: Bytes) => Uint8Array.from(crypto.sign(null, message, privateKey)) };
}

export function ed25519Verify(message: Bytes, signature: Bytes, publicKey: Bytes): boolean {
  const spki = new Uint8Array(SPKI_PREFIX.length + publicKey.length);
  spki.set(SPKI_PREFIX);
  spki.set(publicKey, SPKI_PREFIX.length);
  return crypto.verify(null, message, crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' }), signature);
}
