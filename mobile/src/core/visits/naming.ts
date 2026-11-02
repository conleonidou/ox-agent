import { normalizeMerchant } from '../merchants/normalize';
import type { PlaceCandidate } from './places';

/**
 * Naming the shop at a visit (docs/place-lookup-design.md, section 5). Only an Apple Pay purchase
 * made during the visit can name it, and only when its place name matches exactly one of the shops
 * Apple Maps found nearby. Anything less stays "Near …" (guardrail 7). Computed when read, so deleting
 * the purchase or the visit un-names it at once (guardrail 8). It never changes routines or merchant
 * resolution, and no model is involved.
 */

export type VisitPurchase = Readonly<{ descriptor: string; occurredAtMillis: number }>;

/** A purchase this long before arrival or after departure still counts as during the visit. */
export const PURCHASE_GRACE_MS = 10 * 60_000;

const words = (normalized: string) => new Set(normalized.split(' ').filter((w) => w.length > 0));
const significant = (normalized: string) => [...words(normalized)].filter((w) => w.length >= 4);

/**
 * Two normalized names match when equal, or when every significant word (4+ letters) of one appears
 * in the other, as the chat's merchant match does. A name without significant words matches only
 * when equal.
 */
export function namesMatch(a: string, b: string): boolean {
  if (a.length === 0 || b.length === 0) return false;
  if (a === b) return true;
  const covers = (x: string, y: string) => {
    const need = significant(x);
    const have = words(y);
    return need.length > 0 && need.every((w) => have.has(w));
  };
  return covers(a, b) || covers(b, a);
}

/** The one candidate a purchase during the visit confirms, or null when none or more than one. */
export function confirmedShop(
  visit: Readonly<{ arrival: number; departure: number }>,
  candidates: readonly PlaceCandidate[],
  purchases: readonly VisitPurchase[],
): PlaceCandidate | null {
  const during = purchases.filter(
    (p) => p.occurredAtMillis >= visit.arrival - PURCHASE_GRACE_MS && p.occurredAtMillis <= visit.departure + PURCHASE_GRACE_MS,
  );
  const names = during.map((p) => normalizeMerchant(p.descriptor));
  const matched = candidates.filter((c) => {
    const name = normalizeMerchant(c.name);
    return names.some((n) => namesMatch(n, name));
  });
  const distinct = new Set(matched.map((c) => normalizeMerchant(c.name)));
  return distinct.size === 1 ? matched[0]! : null;
}
