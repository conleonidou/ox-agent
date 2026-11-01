import { utf8 } from '../ids';
import { normalizeMerchant } from '../merchants';
import { isBlank } from '../model';
import { atobBytes, canonicalJson } from './payload';

/**
 * The signed partner catalog (L-2, lead delivery plan 5.3 and decision D4): the only way a merchant
 * becomes a lead destination. It is data, never code (guardrail 9), bundled with app releases and
 * signed with OX's Ed25519 key, whose public half is pinned in the app. Anything that does not verify
 * or does not match this exact format is rejected whole: no partner is better than a forged one.
 */

export type CatalogPartner = Readonly<{
  id: string;
  displayName: string;
  /** Normalized merchant names (normalizeMerchant) this partner trades as. */
  merchantAliases: readonly string[];
  purpose: string;
  /** The partner's X25519 public key for HPKE, raw 32 bytes in base64. */
  leadKey: string;
  /** Campaign IDs the partner may run; a lead names one of these or none. */
  campaigns: readonly string[];
}>;

export type PartnerCatalog = Readonly<{ schema: 'catalog.v1'; issuedAt: string; partners: readonly CatalogPartner[] }>;

/** What the release bundles: the catalog and an Ed25519 signature over its canonical JSON. */
export type SignedCatalog = Readonly<{ catalog: unknown; signature: string }>;

/** Ed25519 verification, from the platform (CryptoKit) or, in tests, Node. */
export type SignatureVerifier = (message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array) => boolean;

export type CatalogResult =
  | Readonly<{ kind: 'verified'; catalog: PartnerCatalog }>
  | Readonly<{ kind: 'rejected'; reason: 'NO_CATALOG' | 'NO_PINNED_KEY' | 'MALFORMED' | 'BAD_SIGNATURE' }>;

export const MAX_PARTNERS = 200;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !isBlank(v) && v.length <= max;
const exactKeys = (v: object, keys: readonly string[]) => {
  const own = Object.keys(v).sort();
  return own.length === keys.length && [...keys].sort().every((k, i) => own[i] === k);
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parsePartner(v: unknown): CatalogPartner | null {
  if (!isObject(v) || !exactKeys(v, ['id', 'displayName', 'merchantAliases', 'purpose', 'leadKey', 'campaigns'])) return null;
  const { id, displayName, merchantAliases, purpose, leadKey, campaigns } = v;
  if (typeof id !== 'string' || !ID.test(id) || !text(displayName, 256) || !text(purpose, 256)) return null;
  if (!Array.isArray(merchantAliases) || merchantAliases.length === 0 || merchantAliases.length > 32) return null;
  // Aliases must already be normalized, so the catalog means exactly what the resolver will compare.
  if (!merchantAliases.every((a) => typeof a === 'string' && a.length > 0 && normalizeMerchant(a) === a)) return null;
  if (typeof leadKey !== 'string' || atobBytes(leadKey)?.length !== 32) return null;
  if (!Array.isArray(campaigns) || campaigns.length > 64 || !campaigns.every((c) => typeof c === 'string' && ID.test(c))) return null;
  return { id, displayName, merchantAliases: merchantAliases as string[], purpose, leadKey, campaigns: campaigns as string[] };
}

export function parseCatalog(v: unknown): PartnerCatalog | null {
  if (!isObject(v) || !exactKeys(v, ['schema', 'issuedAt', 'partners'])) return null;
  if (v.schema !== 'catalog.v1' || typeof v.issuedAt !== 'string' || !INSTANT.test(v.issuedAt)) return null;
  if (!Array.isArray(v.partners) || v.partners.length > MAX_PARTNERS) return null;
  const partners = v.partners.map(parsePartner);
  if (partners.some((p) => p === null)) return null;
  const ids = partners.map((p) => p!.id);
  if (new Set(ids).size !== ids.length) return null;
  return { schema: 'catalog.v1', issuedAt: v.issuedAt, partners: partners as CatalogPartner[] };
}

/** Verifies the bundled catalog against the pinned key; the format is checked only after the signature. */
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
    message = canonicalJson(signed.catalog as Parameters<typeof canonicalJson>[0]);
  } catch {
    return { kind: 'rejected', reason: 'MALFORMED' };
  }
  let valid = false;
  try {
    valid = signature !== null && signature.length === 64 && verify(Uint8Array.from(utf8(message)), signature, key);
  } catch {
    valid = false;
  }
  if (!valid) return { kind: 'rejected', reason: 'BAD_SIGNATURE' };
  const catalog = parseCatalog(signed.catalog);
  return catalog === null ? { kind: 'rejected', reason: 'MALFORMED' } : { kind: 'verified', catalog };
}
