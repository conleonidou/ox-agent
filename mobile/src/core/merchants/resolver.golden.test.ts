/** Golden parity with the Kotlin merchant normalizer and resolver (mobile/test/golden). */
import golden from '../../../test/golden/merchant-resolver.json';
import type { MerchantCatalog } from '../model';
import { normalizeMerchant } from './normalize';
import { lexical, loadCatalog, resolveMerchant, score, type ResolutionContext } from './resolver';

const catalog = loadCatalog(golden.catalogRows);
const [aliasText, aliasMerchant, aliasVersion] = golden.confirmedAlias as [string, string, number];
const [dupId, dupName, dupNormalized, dupCategory] = golden.duplicateMerchant as string[];
const repositories: MerchantCatalog[] = [
  catalog,
  {
    merchants: catalog.merchants,
    aliases: [...catalog.aliases, { normalizedAlias: aliasText, merchantId: aliasMerchant, version: aliasVersion, userConfirmed: true }],
  },
  {
    merchants: [
      ...catalog.merchants,
      { id: dupId, displayName: dupName, normalizedName: dupNormalized, category: dupCategory, resolutionConfidence: 1 },
    ],
    aliases: catalog.aliases,
  },
];
const contexts = golden.contexts as ResolutionContext[];

describe('golden parity with the Kotlin merchant resolver', () => {
  it('loads the fictional catalog identically', () => {
    expect(catalog.merchants.map((m) => [m.id, m.displayName, m.normalizedName, m.category])).toEqual(golden.catalog.merchants);
    expect(catalog.aliases.map((a) => [a.normalizedAlias, a.merchantId])).toEqual(golden.catalog.aliases);
  });

  it(`normalizes all ${golden.normalize.length} descriptors identically`, () => {
    const mismatches = golden.normalize
      .map(([input, expected]) => [input, expected, normalizeMerchant(input)])
      .filter(([, expected, actual]) => expected !== actual);
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it('computes identical edit-distance and weighted scores', () => {
    for (const [a, b, expected] of golden.lexical as [string, string, number][]) {
      expect([a, b, lexical(a, b)]).toEqual([a, b, expected]);
    }
    for (const [lex, alias, category, location, history, expected] of golden.score as (number | null)[][]) {
      expect(score(lex!, alias!, category!, location, history!)).toBe(expected);
    }
  });

  it(`reproduces all ${golden.resolve.length} resolutions with their top candidates`, () => {
    const mismatches: string[] = [];
    for (const row of golden.resolve) {
      const [r, descriptor, c, normalized, status, merchantId, confidence, reason, count, top3] = row as [
        number, string, number, string, string, string | null, number, string, number, (number | string | null)[][],
      ];
      const actual = resolveMerchant(descriptor, contexts[c], repositories[r]);
      const got = [
        actual.normalizedDescriptor,
        actual.status,
        actual.merchant?.id ?? null,
        actual.confidence,
        actual.reason,
        actual.candidates.length,
        actual.candidates.slice(0, 3).map((x) => [x.merchantId, x.lexical, x.alias, x.category, x.location, x.history, x.finalScore]),
      ];
      const want = [normalized, status, merchantId, confidence, reason, count, top3];
      if (JSON.stringify(got) !== JSON.stringify(want)) {
        mismatches.push(`repo ${r} ctx ${c} ${JSON.stringify(descriptor)}: want ${JSON.stringify(want).slice(0, 160)} got ${JSON.stringify(got).slice(0, 160)}`);
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
    expect(golden.resolve.some((row) => row[4] === 'AMBIGUOUS')).toBe(true);
  });
});
