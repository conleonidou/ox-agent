import { decodeCampaign, MAX_CAMPAIGN_INPUT_CHARS } from './decoder';

const doc = (rule = '{"stateIn":["AT_RISK","LAPSED"]}', extra = '') =>
  `{"version":1,"id":"winback-1","merchantId":"merchant-01","synthetic":true,"validFrom":"2026-10-19T10:00:00Z","validUntil":"2026-11-08T10:00:00Z","rule":${rule}${extra}}`;
const reason = (json: string) => {
  const r = decodeCampaign(json);
  return r.kind === 'rejected' ? r.reason : 'ACCEPTED';
};

describe('decodeCampaign against hostile input', () => {
  it('rejects structural attacks before parsing, without deep recursion', () => {
    expect(reason(doc(undefined, `,"pad":"${'x'.repeat(MAX_CAMPAIGN_INPUT_CHARS)}"`))).toBe('TOO_LARGE');
    expect(reason('['.repeat(5000))).toBe('TOO_DEEP');
    expect(reason(doc('{"all":['.repeat(9) + '{}' + ']}'.repeat(9)))).toBe('TOO_DEEP');
    expect(reason(doc(undefined, ',"merchant\\u0049d":"merchant-02"'))).toBe('DUPLICATE_FIELD');
    expect(reason(doc(undefined, ',"r\\u0075le":{"stateIn":["NEW"]}'))).toBe('DUPLICATE_FIELD');
  });

  it('has no operator for code, negation or field access', () => {
    for (const op of ['not', 'script', 'eval', 'field', 'regex', 'or']) {
      expect(reason(doc(`{"${op}":{"stateIn":["NEW"]}}`))).toBe('UNKNOWN_OPERATOR');
    }
  });

  it('never throws on arbitrary mutations of a valid rule', () => {
    const base = doc('{"all":[{"stateIn":["AT_RISK","LAPSED"]},{"eventCount":{"window":"D365","min":4}}]}');
    const alphabet = '{}[]",:\\u0123456789abcdeE.-+ tnrfl';
    // A fixed linear congruential generator keeps the run reproducible without Math.random.
    let seed = 11;
    const next = (n: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed % n;
    };
    for (let k = 0; k < 5000; k++) {
      const chars = [...base];
      for (let m = 1 + next(4); m > 0; m--) chars[next(chars.length)] = alphabet[next(alphabet.length)]!;
      expect(() => decodeCampaign(chars.join(''))).not.toThrow();
      expect(() => decodeCampaign(base.slice(0, next(base.length)))).not.toThrow();
    }
  });
});
