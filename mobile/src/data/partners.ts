import type { MerchantPartner } from '../core/leads';
import type { PartnerCatalog } from '../core/leads/catalog';
import type { IntelligenceEntry } from '../core/model';

/**
 * The partners a place can be subscribed to. Personal memory uses only the signed, verified partner
 * catalog (L-2), matched by the place's normalized name against each partner's aliases; until a real
 * partner signs up (lead delivery plan, D7) there is none. The sample has one fictional partner,
 * matching the Kotlin demo. Recognising a merchant never makes it a partner.
 */
const SAMPLE_PARTNERS: readonly MerchantPartner[] = [
  { id: 'demo-coffee-lab', merchantId: 'merchant-01', displayName: 'Coffee Lab', purpose: 'Relevant coffee offers', demo: true },
];

export function partnersFor(sample: boolean, entry: IntelligenceEntry, catalog: PartnerCatalog | null): readonly MerchantPartner[] {
  if (sample) return SAMPLE_PARTNERS;
  if (catalog === null) return [];
  return catalog.partners
    .filter((p) => p.merchantAliases.includes(entry.merchant.normalizedName))
    .map((p) => ({ id: p.id, merchantId: entry.merchant.id, displayName: p.displayName, purpose: p.purpose, demo: false }));
}
