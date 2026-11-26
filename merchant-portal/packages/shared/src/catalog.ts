import { isBlank } from './campaigns/model';
import { atobBytes, canonicalJson, utf8Bytes, type Json } from './encoding';
import { normalizeMerchant } from './normalize';
import { ID } from './payloads';

/**
 * The signed partner catalog. `catalog.v1` follows ox-agent mobile/src/core/leads/catalog.ts
 * exactly; `catalog.v2` (decision P4) adds each partner's Ed25519 `receiptKey` so phones can verify
 * receipts. Anything that does not verify or match the format is rejected whole.
 */

export type CatalogPartnerV1 = Readonly<{
  id: string;
  displayName: string;
  merchantAliases: readonly string[];
  purpose: string;
  /** X25519 public key for HPKE, raw 32 bytes in base64. */
  leadKey: string;
  campaigns: readonly string[];
}>;

export type CatalogPartnerV2 = CatalogPartnerV1 & Readonly<{ receiptKey: string }>;
export type CatalogPartner = CatalogPartnerV1 | CatalogPartnerV2;

export type PartnerCatalog =
  | Readonly<{ schema: 'catalog.v1'; issuedAt: string; partners: readonly CatalogPartnerV1[] }>
  | Readonly<{ schema: 'catalog.v2'; issuedAt: string; partners: readonly CatalogPartnerV2[] }>;

export type SignedCatalog = Readonly<{ catalog: unknown; signature: string }>;
export type SignatureVerifier = (message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array) => boolean;

export type CatalogResult =
  | Readonly<{ kind: 'verified'; catalog: PartnerCatalog }>
  | Readonly<{ kind: 'rejected'; reason: 'NO_CATALOG' | 'NO_PINNED_KEY' | 'MALFORMED' | 'BAD_SIGNATURE' }>;

export const MAX_PARTNERS = 200;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !isBlank(v) && v.length <= max;
const exactKeys = (v: object, keys: readonly string[]) => {
  const own = Object.keys(v).sort();
  return own.length === keys.length && [...keys].sort().every((k, i) => own[i] === k);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const V1_KEYS = ['id', 'displayName', 'merchantAliases', 'purpose', 'leadKey', 'campaigns'];

function parsePartner(v: unknown, version: 1 | 2): CatalogPartner | null {
  if (!isObject(v) || !exactKeys(v, version === 1 ? V1_KEYS : [...V1_KEYS, 'receiptKey'])) return null;
  const { id, displayName, merchantAliases, purpose, leadKey, campaigns } = v;
  if (typeof id !== 'string' || !ID.test(id) || !text(displayName, 256) || !text(purpose, 256)) return null;
  if (!Array.isArray(merchantAliases) || merchantAliases.length === 0 || merchantAliases.length > 32) return null;
  if (!merchantAliases.every((a) => typeof a === 'string' && a.length > 0 && normalizeMerchant(a) === a)) return null;
  if (typeof leadKey !== 'string' || atobBytes(leadKey)?.length !== 32) return null;
  if (!Array.isArray(campaigns) || campaigns.length > 64 || !campaigns.every((c) => typeof c === 'string' && ID.test(c))) return null;
  const base = { id, displayName, merchantAliases: merchantAliases as string[], purpose, leadKey, campaigns: campaigns as string[] };
  if (version === 1) return base;
  const { receiptKey } = v;
  if (typeof receiptKey !== 'string' || atobBytes(receiptKey)?.length !== 32) return null;
  return { ...base, receiptKey };
}

export function parseCatalog(v: unknown): PartnerCatalog | null {
  if (!isObject(v) || !exactKeys(v, ['schema', 'issuedAt', 'partners'])) return null;
  const version = v.schema === 'catalog.v1' ? 1 : v.schema === 'catalog.v2' ? 2 : null;
  if (version === null || typeof v.issuedAt !== 'string' || !INSTANT.test(v.issuedAt)) return null;
  if (!Array.isArray(v.partners) || v.partners.length > MAX_PARTNERS) return null;
  const partners = v.partners.map((p) => parsePartner(p, version));
  if (partners.some((p) => p === null)) return null;
  const ids = partners.map((p) => p!.id);
  if (new Set(ids).size !== ids.length) return null;
  return { schema: v.schema, issuedAt: v.issuedAt, partners } as PartnerCatalog;
}

/** Verifies against the pinned OX key; the format is checked only after the signature. */
export function verifyCatalog(signed: unknown, pinnedKey: string | null, verify: SignatureVerifier): CatalogResult {
  if (signed === null || signed === undefined) return { kind: 'rejected', reason: 'NO_CATALOG' };
  const key = pinnedKey === null ? null : atobBytes(pinnedKey);
  if (key === null || key.length !== 32) return { kind: 'rejected', reason: 'NO_PINNED_KEY' };
  if (!isObject(signed) || !exactKeys(signed, ['catalog', 'signature']) || typeof signed.signature !== 'string') {
    return { kind: 'rejected', reason: 'MALFORMED' };
  }
  const signature = atobBytes(signed.signature);
  let message: string;
  try {
    message = canonicalJson(signed.catalog as Json);
  } catch {
    return { kind: 'rejected', reason: 'MALFORMED' };
  }
  let valid = false;
  try {
    valid = signature !== null && signature.length === 64 && verify(utf8Bytes(message), signature, key);
  } catch {
    valid = false;
  }
  if (!valid) return { kind: 'rejected', reason: 'BAD_SIGNATURE' };
  const catalog = parseCatalog(signed.catalog);
  return catalog === null ? { kind: 'rejected', reason: 'MALFORMED' } : { kind: 'verified', catalog };
}
