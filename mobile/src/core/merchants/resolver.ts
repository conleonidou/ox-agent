import type { Merchant, MerchantAlias, MerchantCatalog } from '../model';
import { MAX_DESCRIPTOR_LENGTH, normalizeMerchant } from './normalize';

/** Deterministic resolution, ported from the Kotlin reference (MerchantResolver.kt). */

export type ResolutionContext = Readonly<{
  category?: string | null;
  location?: Readonly<Record<string, number>>;
  history?: Readonly<Record<string, number>>;
}>;

export type MerchantCandidateScore = Readonly<{
  merchantId: string;
  lexical: number;
  alias: number;
  category: number;
  location: number | null;
  history: number;
  finalScore: number;
}>;

export const RESOLUTION_STATUSES = ['RESOLVED', 'TENTATIVE', 'AMBIGUOUS', 'UNRESOLVED'] as const;
export type ResolutionStatus = (typeof RESOLUTION_STATUSES)[number];

export type MerchantResolution = Readonly<{
  normalizedDescriptor: string;
  status: ResolutionStatus;
  merchant: Merchant | null;
  confidence: number;
  candidates: readonly MerchantCandidateScore[];
  reason: string;
}>;

/** Thresholds are fixed by policy and must never be lowered to make data match (guardrail 7). */
export type ResolutionPolicy = Readonly<{ auto: number; tentative: number; margin: number }>;
export const DEFAULT_RESOLUTION_POLICY: ResolutionPolicy = { auto: 0.8, tentative: 0.6, margin: 0.05 };

const inUnit = (v: number) => Number.isFinite(v) && v >= 0 && v <= 1;

export function score(lexical: number, alias: number, category: number, location: number | null, history: number): number {
  if (![lexical, alias, category, location ?? 0, history].every(inUnit)) throw new RangeError('Scores must be within [0, 1]');
  return (45 * lexical + 25 * alias + 10 * category + 15 * (location ?? 0) + 5 * history) / 100;
}

/** 1 − Levenshtein distance / longer length, over UTF-16 code units (as Kotlin Strings). */
export function lexical(a: string, b: string): number {
  if (a.length > MAX_DESCRIPTOR_LENGTH || b.length > MAX_DESCRIPTOR_LENGTH) throw new RangeError('Descriptor too long');
  if (a.length === 0 || b.length === 0) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const current = new Array<number>(b.length + 1);
    current[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      current[j + 1] = Math.min(current[j] + 1, previous[j + 1] + 1, previous[j] + (a[i] === b[j] ? 0 : 1));
    }
    previous = current;
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length);
}

function single<T>(items: readonly T[], what: string): T {
  if (items.length !== 1) throw new Error(`Expected exactly one ${what}`);
  return items[0];
}

export function resolveMerchant(
  descriptor: string,
  context: ResolutionContext,
  catalog: MerchantCatalog,
  policy: ResolutionPolicy = DEFAULT_RESOLUTION_POLICY,
): MerchantResolution {
  const location = context.location ?? {};
  const history = context.history ?? {};
  if (![...Object.values(location), ...Object.values(history)].every(inUnit)) {
    throw new RangeError('Context scores must be within [0, 1]');
  }
  const normalized = normalizeMerchant(descriptor);
  if (normalized.length === 0) {
    return { normalizedDescriptor: normalized, status: 'UNRESOLVED', merchant: null, confidence: 0, candidates: [], reason: 'EMPTY_DESCRIPTOR' };
  }
  const aliases = new Map<string, MerchantAlias[]>();
  for (const alias of catalog.aliases) aliases.set(alias.merchantId, [...(aliases.get(alias.merchantId) ?? []), alias]);
  const requestedCategory = context.category == null ? null : normalizeMerchant(context.category);
  const candidates = catalog.merchants
    .map((merchant): MerchantCandidateScore => {
      const own = aliases.get(merchant.id) ?? [];
      const names = [normalizeMerchant(merchant.normalizedName), ...own.map((a) => a.normalizedAlias)];
      const lex = Math.max(...names.map((name) => lexical(normalized, name)));
      const alias = own.some((a) => a.normalizedAlias === normalized) ? 1 : 0;
      const merchantCategory = merchant.category == null ? null : normalizeMerchant(merchant.category);
      const category = requestedCategory && requestedCategory === merchantCategory ? 1 : 0;
      const loc = Object.prototype.hasOwnProperty.call(location, merchant.id) ? location[merchant.id] : null;
      const hist = Object.prototype.hasOwnProperty.call(history, merchant.id) ? history[merchant.id] : 0;
      return {
        merchantId: merchant.id,
        lexical: lex,
        alias,
        category,
        location: loc,
        history: hist,
        finalScore: score(lex, alias, category, loc, hist),
      };
    })
    .sort((x, y) => y.finalScore - x.finalScore || (x.merchantId < y.merchantId ? -1 : x.merchantId > y.merchantId ? 1 : 0));
  const confirmed = catalog.aliases.filter((a) => a.normalizedAlias === normalized && a.userConfirmed === true);
  if (confirmed.length === 1) {
    const merchant = single(catalog.merchants.filter((m) => m.id === confirmed[0].merchantId), 'merchant');
    return { normalizedDescriptor: normalized, status: 'RESOLVED', merchant, confidence: 1, candidates, reason: 'USER_CONFIRMED_ALIAS' };
  }
  const top = candidates[0];
  const best = top?.finalScore ?? 0;
  const second = candidates[1];
  const close = second !== undefined && (best - second.finalScore < policy.margin || best === second.finalScore);
  const status: ResolutionStatus =
    best < policy.tentative ? 'UNRESOLVED' : close ? 'AMBIGUOUS' : best >= policy.auto ? 'RESOLVED' : 'TENTATIVE';
  const merchant = status === 'RESOLVED' ? single(catalog.merchants.filter((m) => m.id === top.merchantId), 'merchant') : null;
  const reason = {
    RESOLVED: 'SCORE_ABOVE_AUTO_THRESHOLD',
    TENTATIVE: 'REQUIRES_CORROBORATION',
    AMBIGUOUS: 'CANDIDATES_TOO_CLOSE',
    UNRESOLVED: 'INSUFFICIENT_EVIDENCE',
  }[status];
  return { normalizedDescriptor: normalized, status, merchant, confidence: best, candidates, reason };
}

/** Rows of the bundled fictional catalog (fixture data only; never seeded into personal memory). */
export type CatalogRow = Readonly<{ id: string; name: string; category: string; aliases: readonly string[] }>;

export function loadCatalog(rows: readonly CatalogRow[]): MerchantCatalog {
  const merchants: Merchant[] = rows.map((row) => ({
    id: row.id,
    displayName: row.name,
    normalizedName: normalizeMerchant(row.name),
    category: row.category,
    resolutionConfidence: 1,
  }));
  const aliases: MerchantAlias[] = rows.flatMap((row) =>
    row.aliases.map((alias) => ({ normalizedAlias: normalizeMerchant(alias), merchantId: row.id })),
  );
  if (new Set(merchants.map((m) => m.id)).size !== merchants.length) throw new Error('Duplicate merchant id');
  if (new Set(aliases.map((a) => a.normalizedAlias)).size !== aliases.length) throw new Error('Duplicate alias');
  return { merchants, aliases };
}
