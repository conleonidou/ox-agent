import type { MerchantPartner } from '../core/leads';

/**
 * The partner catalog: the only merchants that can be subscribed to. Personal memory has none until
 * a real partner signs up (lead delivery plan, D4 and D7); the sample has one fictional partner,
 * matching the Kotlin demo. Recognising a merchant never makes it a partner.
 */
const SAMPLE_PARTNERS: readonly MerchantPartner[] = [
  { id: 'demo-coffee-lab', merchantId: 'merchant-01', displayName: 'Coffee Lab', purpose: 'Relevant coffee offers', demo: true },
];

export function partnersFor(sample: boolean): readonly MerchantPartner[] {
  return sample ? SAMPLE_PARTNERS : [];
}
