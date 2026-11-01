import type { PartnerCatalog } from '../core/leads/catalog';
import type { IntelligenceEntry } from '../core/model';
import { partnersFor } from './partners';

const entry = (id: string, normalizedName: string) => ({ merchant: { id, normalizedName } }) as unknown as IntelligenceEntry;
const catalog: PartnerCatalog = {
  schema: 'catalog.v1',
  issuedAt: '2026-11-01T10:00:00Z',
  partners: [
    { id: 'coffee-lab-nicosia', displayName: 'Coffee Lab', merchantAliases: ['COFFEE LAB', 'COFFEE LAB NICOSIA'], purpose: 'Coffee offers', leadKey: 'k', campaigns: [] },
  ],
};

describe('partnersFor', () => {
  it('offers a verified catalog partner only for a place trading under one of its aliases', () => {
    expect(partnersFor(false, entry('merchant:1', 'COFFEE LAB NICOSIA'), catalog)).toEqual([
      { id: 'coffee-lab-nicosia', merchantId: 'merchant:1', displayName: 'Coffee Lab', purpose: 'Coffee offers', demo: false },
    ]);
    expect(partnersFor(false, entry('merchant:2', 'CORNER SHOP'), catalog)).toEqual([]);
  });

  it('has no personal partners without a verified catalog, and only the fictional one in the sample', () => {
    expect(partnersFor(false, entry('merchant:1', 'COFFEE LAB'), null)).toEqual([]);
    expect(partnersFor(true, entry('merchant-01', 'COFFEE LAB'), catalog).map((p) => p.id)).toEqual(['demo-coffee-lab']);
  });
});
