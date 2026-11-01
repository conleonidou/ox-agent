/** Golden parity with the Kotlin lead matcher and review hash (mobile/test/golden/lead-*.json). */
import matchGolden from '../../../test/golden/lead-match.json';
import reviewGolden from '../../../test/golden/lead-review.json';
import type { IntelligenceEntry, SignalSource } from '../model';
import { sha256Hex } from '../sha256';
import { isValidLeadReview, leadHash, matchLead, type LeadReview } from './index';

const DAY = 86_400_000;
const NOW = Date.parse('2026-03-27T08:00:00Z');

function entry(merchantId: string, confidence: number, count365: number, source: SignalSource, mismatch: boolean): IntelligenceEntry {
  const obs = [1, 2, 3].map((i) => `${merchantId}-obs-${i}`);
  return {
    merchant: { id: merchantId, displayName: 'Coffee Lab', normalizedName: 'COFFEE LAB', category: null, externalRef: null, resolutionConfidence: 0.9, userConfirmed: false },
    relationship: {
      id: `rel-${merchantId}`,
      merchantId,
      firstSeenAtMillis: NOW - 90 * DAY,
      lastSeenAtMillis: NOW - 35 * DAY,
      relationshipType: 'REGULAR',
      state: 'LAPSED',
      confidence,
      updatedAtMillis: NOW,
      features: { eventCount30d: 0, eventCount90d: Math.min(count365, 8), eventCount365d: count365, medianIntervalHours: 168, intervalMadHours: 6, dominantDayOfWeek: 5, regularityScore: 0.8 },
      observationIds: mismatch ? obs.slice(1) : obs,
    },
    events: [],
    observations: obs.map((id) => ({
      candidate: { id, source, occurredAtMillis: NOW, sourcePackage: null, normalized: {}, confidence: 0.9, sensitivity: 'PERSONAL' },
      receivedAtMillis: NOW,
    })),
    negativeEvent: null,
  };
}

describe('golden parity with the Kotlin lead preview', () => {
  it(`reproduces all ${matchGolden.cases.length} match decisions`, () => {
    const [id, merchantId, displayName, purpose] = matchGolden.partner as [string, string, string, string];
    const mismatches = matchGolden.cases.filter((c) => {
      const m = matchLead(
        entry(c.merchantId, c.confidence, c.count365, c.source as SignalSource, c.provenanceMismatch),
        { id, merchantId, displayName, purpose, demo: c.partnerDemo },
        c.sample,
      );
      return JSON.stringify(m === null ? null : [m.reason, m.suggestedSummary]) !== JSON.stringify(c.match);
    });
    expect(mismatches).toEqual([]);
  });

  it(`reproduces all ${reviewGolden.cases.length} review validations and hashes`, () => {
    for (const c of reviewGolden.cases) {
      const [merchantId, recipientId, recipientName, purpose, summary, sample] = c.review as [string, string, string, string, string, boolean];
      const review: LeadReview = { merchantId, recipientId, recipientName, purpose, summary, sample };
      expect(isValidLeadReview(review)).toBe(c.valid);
      if (c.valid) expect(leadHash(review)).toBe(c.hash);
      else expect(() => leadHash(review)).toThrow(RangeError);
    }
  });

  it('computes standard SHA-256 test vectors', () => {
    expect(sha256Hex([])).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex([...'abc'].map((c) => c.charCodeAt(0)))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const long = [...'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'].map((c) => c.charCodeAt(0));
    expect(sha256Hex(long)).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});
