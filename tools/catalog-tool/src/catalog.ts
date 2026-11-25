import { generateEd25519, sign } from '@ox-portal/crypto';
import { atobBytes, btoaBytes, canonicalJson, parseCatalog, utf8Bytes, wireInstant, type Json } from '@ox-portal/shared';

/**
 * Signs a catalog.v2 the way OX's owner tool signs catalog.v1: Ed25519 over the canonical JSON.
 * The development key is not OX's real key and must never be pinned in a real app.
 */

export type DevCatalogKey = { publicKey: string; privateKey: string };

export function createDevCatalogKey(): DevCatalogKey {
  const k = generateEd25519();
  return { publicKey: btoaBytes(k.publicKey), privateKey: btoaBytes(k.privateKey) };
}

export function signCatalog(partners: unknown[], key: DevCatalogKey, issuedAtMillis: number): { catalog: unknown; signature: string } {
  const catalog = { schema: 'catalog.v2', issuedAt: wireInstant(issuedAtMillis), partners };
  if (parseCatalog(catalog) === null) throw new Error('The catalog does not match catalog.v2; nothing was signed.');
  const signature = sign(utf8Bytes(canonicalJson(catalog as unknown as Json)), atobBytes(key.privateKey)!);
  return { catalog, signature: btoaBytes(signature) };
}
