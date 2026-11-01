import OxCrypto from '../../modules/ox-crypto';
import { btoaBytes } from '@/core/leads/payload';
import { verifyCatalog, type PartnerCatalog, type SignatureVerifier } from '@/core/leads/catalog';
import SIGNED_CATALOG from '@/data/partner-catalog.signed.json';

/**
 * OX's Ed25519 catalog-signing public key (raw 32 bytes, base64), pinned in the app. Null until the
 * owner generates the key pair (scripts/partner_catalog.mjs keygen); the private key never enters
 * the repository. With no pinned key or no signed catalog, personal memory has no partners.
 */
const CATALOG_PUBLIC_KEY: string | null = null;

const verify: SignatureVerifier = (message, signature, publicKey) =>
  OxCrypto.verifySignature(btoaBytes(message), btoaBytes(signature), btoaBytes(publicKey));

let cached: PartnerCatalog | null | undefined;

/** The bundled partner catalog if its signature verifies against the pinned key, otherwise null. */
export function verifiedCatalog(): PartnerCatalog | null {
  if (cached === undefined) {
    const result = verifyCatalog(SIGNED_CATALOG, CATALOG_PUBLIC_KEY, verify);
    cached = result.kind === 'verified' ? result.catalog : null;
  }
  return cached;
}
