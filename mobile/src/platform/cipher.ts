import OxCrypto from '../../modules/ox-crypto';
import type { SummaryCipher } from '@/data/leads';

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** AES-GCM under a device-only Keychain key held by the ox-crypto Swift module. */
export const deviceCipher: SummaryCipher = {
  encrypt: (text, binding) => fromBase64(OxCrypto.encrypt(text, binding)),
  decrypt: (ciphertext, binding) => OxCrypto.decrypt(toBase64(ciphertext), binding),
};
