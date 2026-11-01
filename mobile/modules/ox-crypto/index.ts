import { requireNativeModule } from 'expo';

type OxCryptoModule = {
  /** AES-GCM under a device-only Keychain key; `binding` is authenticated. Returns base64. */
  encrypt(text: string, binding: string): string;
  /** Throws if the ciphertext or binding was changed. */
  decrypt(ciphertext: string, binding: string): string;
};

export default requireNativeModule<OxCryptoModule>('OxCrypto');
