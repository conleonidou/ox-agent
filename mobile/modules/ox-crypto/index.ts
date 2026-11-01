import { requireNativeModule } from 'expo';

type OxCryptoModule = {
  /** AES-GCM under a device-only Keychain key; `binding` is authenticated. Returns base64. */
  encrypt(text: string, binding: string): string;
  /** Throws if the ciphertext or binding was changed. */
  decrypt(ciphertext: string, binding: string): string;
  /** Ed25519; all base64. False for a bad signature or anything malformed. */
  verifySignature(message: string, signature: string, publicKey: string): boolean;
  /** HPKE (X25519, HKDF-SHA256, ChaCha20-Poly1305) to a partner's key; iOS 17+. Returns base64. */
  sealLead(plaintext: string, recipientKey: string, partnerId: string): { encapsulatedKey: string; ciphertext: string };
};

export default requireNativeModule<OxCryptoModule>('OxCrypto');
