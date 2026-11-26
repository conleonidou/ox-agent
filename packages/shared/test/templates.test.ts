import { describe, expect, it } from 'vitest';
import {
  CAMPAIGN_DURATIONS,
  CAMPAIGN_TEMPLATES,
  CODE_PLACEHOLDER,
  checkOffer,
  codePrefix,
  decodeDraft,
  displayRedemptionCode,
  draftFromTemplate,
  fillOfferTemplate,
  generateRedemptionCode,
  normaliseRedemptionCode,
  OFFER_TEMPLATES,
  offerTemplate,
  privacyIssues,
  templateChoices,
} from '../src/index';

const START = Date.parse('2026-12-15T00:00:00Z');

describe('campaign templates', () => {
  it('has 4–6 templates with unique ids, valid defaults and a known suggested offer', () => {
    expect(CAMPAIGN_TEMPLATES.length).toBeGreaterThanOrEqual(4);
    expect(CAMPAIGN_TEMPLATES.length).toBeLessThanOrEqual(6);
    expect(new Set(CAMPAIGN_TEMPLATES.map((t) => t.id)).size).toBe(CAMPAIGN_TEMPLATES.length);
    for (const t of CAMPAIGN_TEMPLATES) {
      expect(offerTemplate(t.suggestedOffer)).not.toBeNull();
      for (const p of t.params) expect(p.options.map((o) => o.value)).toContain(p.defaultValue);
    }
  });

  it('every template × every choice × every duration decodes upstream and has no privacy issues', () => {
    let combos = 0;
    for (const t of CAMPAIGN_TEMPLATES) {
      for (const choices of templateChoices(t)) {
        for (const d of CAMPAIGN_DURATIONS) {
          const draft = draftFromTemplate(t, { id: `coffee-lab-${t.id}`, merchantId: 'coffee-lab-nicosia', choices, startMillis: START, durationDays: Number(d.value) });
          const decoded = decodeDraft(draft);
          expect(decoded.kind, `${t.id} ${JSON.stringify(choices)} ${d.value}`).toBe('accepted');
          expect(privacyIssues(draft.rule), `${t.id} ${JSON.stringify(choices)}`).toEqual([]);
          combos++;
        }
      }
    }
    expect(combos).toBeGreaterThan(60);
  });

  it('falls back to the default for an unknown choice and caps the duration at 366 days', () => {
    const t = CAMPAIGN_TEMPLATES[0]!;
    const draft = draftFromTemplate(t, { id: 'x', merchantId: 'm', choices: { visits: '1' }, startMillis: START, durationDays: 9999 });
    expect(JSON.stringify(draft.rule)).toContain('"min":3');
    expect(Date.parse(draft.validUntil) - Date.parse(draft.validFrom)).toBe(366 * 86_400_000);
    expect(decodeDraft(draft).kind).toBe('accepted');
  });
});

describe('offer templates', () => {
  const code = generateRedemptionCode('CL', (n) => crypto.getRandomValues(new Uint8Array(n)));
  it.each(OFFER_TEMPLATES.map((t) => [t.id, t] as const))('%s passes the offer checks with a code, no warnings', (_id, t) => {
    const values = { business: 'Coffee Lab', expiry: '31 December 2026', code };
    const title = fillOfferTemplate(t.title, values);
    const body = fillOfferTemplate(t.body, values);
    expect(body).toContain(code);
    expect(checkOffer(title, body, '2026-12-31T23:59:59Z', new Date('2026-11-25T00:00:00Z'))).toEqual({ errors: [], warnings: [] });
    // The copy the API keeps has the placeholder, not the code.
    const stored = fillOfferTemplate(t.body, { business: 'Coffee Lab', expiry: '31 December 2026' });
    expect(stored).toContain(CODE_PLACEHOLDER);
    expect(stored).not.toContain(code);
    expect(checkOffer(title, stored, null, new Date('2026-11-25T00:00:00Z')).errors).toEqual([]);
  });
});

describe('redemption codes', () => {
  it('makes prefixes from business initials', () => {
    expect(codePrefix('Coffee Lab')).toBe('CL');
    expect(codePrefix('Café Ölmez & Sons')).toBe('COS');
    expect(codePrefix('Zorba')).toBe('ZO');
    expect(codePrefix('Ω')).toBe('OX');
  });

  it('generates 40-bit Crockford codes that survive the offer checks and normalise back', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const code = generateRedemptionCode('CL', (n) => crypto.getRandomValues(new Uint8Array(n)));
      expect(code).toMatch(/^CL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(checkOffer('Offer', `Show ${code}`, null, new Date()).errors).toEqual([]);
      const norm = normaliseRedemptionCode(code)!;
      expect(displayRedemptionCode(norm)).toBe(code);
      seen.add(code);
    }
    expect(seen.size).toBe(2000);
  });

  it('redraws a code that looks like a phone number', () => {
    const draws = [new Uint8Array(5), new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff])];
    // All zero bytes give CL-0000-0000, which the offer checks would read as a phone number.
    const code = generateRedemptionCode('CL', () => draws.shift()!);
    expect(code).toBe('CL-ZZZZ-ZZZZ');
  });

  it('normalises what staff type: case, spaces, dashes, O/I/L confusions', () => {
    expect(normaliseRedemptionCode(' cl-7k2q 9m3x ')).toBe('CL-7K2Q9M3X');
    expect(normaliseRedemptionCode('CL7K2Q9M3X')).toBe('CL-7K2Q9M3X');
    expect(normaliseRedemptionCode('CL-OIL0-0000')).toBe('CL-01100000');
    expect(normaliseRedemptionCode('CL-7K2Q-9M3U')).toBeNull();
    expect(normaliseRedemptionCode('7K2Q9M3X')).toBeNull();
    expect(normaliseRedemptionCode('CL-7K2Q')).toBeNull();
    expect(normaliseRedemptionCode('C1-7K2Q-9M3X')).toBeNull();
  });
});
