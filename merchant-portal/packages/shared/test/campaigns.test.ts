import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  decodeCampaign,
  decodeDraft,
  describeRule,
  matchesFictional,
  privacyIssues,
  type CampaignCondition,
  type FictionalProfile,
  type NegativeEventSeverity,
  type RelationshipState,
  type RuleJson,
} from '../src/index';

/** The frozen upstream fixture (reference/ox-agent/golden/campaigns.json). */
const golden = JSON.parse(readFileSync(new URL('../../../reference/ox-agent/golden/campaigns.json', import.meta.url), 'utf8')) as {
  decoder: { json: string; verdict: unknown }[];
  rules: string[][];
  times: [string, number][];
  entries: { name: string; merchantId: string; state: string; counts: number[]; lastSeenDaysAgo: number; negative: [string, string] | null }[];
  evaluations: [number, boolean, number, number, boolean, [string, unknown]][];
};

function ruleOf(c: CampaignCondition): unknown {
  switch (c.kind) {
    case 'all':
    case 'anyOf':
      return [c.kind, c.conditions.map(ruleOf)];
    case 'stateIn':
      return ['stateIn', [...c.states].sort()];
    case 'eventCount':
      return ['eventCount', c.window, c.min, c.max];
    case 'daysSinceLastPurchase':
      return ['days', c.min, c.max];
    case 'negativeEventAtLeast':
      return ['negative', c.severity];
  }
}

function verdict(json: string): unknown {
  const r = decodeCampaign(json);
  if (r.kind === 'rejected') return { rejected: r.reason };
  const c = r.campaign;
  return { id: c.id, merchantId: c.merchantId, synthetic: c.synthetic, validFromMillis: c.validFromMillis, validUntilMillis: c.validUntilMillis, rule: ruleOf(c.rule) };
}

describe('golden parity with the upstream decoder', () => {
  it(`reproduces all ${golden.decoder.length} decoder verdicts`, () => {
    const mismatches = golden.decoder.flatMap((c, i) => {
      const got = verdict(c.json);
      return JSON.stringify(got) === JSON.stringify(c.verdict) ? [] : [{ i, expected: c.verdict, got }];
    });
    expect(golden.decoder.length).toBeGreaterThan(400);
    expect(mismatches).toEqual([]);
  });
});

describe('fictional tester follows the phone’s rule semantics', () => {
  it('agrees with every golden evaluation that reached the rule', () => {
    let checked = 0;
    const mismatches: unknown[] = [];
    for (const [rule, synthetic, , entryIndex, , expected] of golden.evaluations) {
      const [kind, reason] = expected;
      if (kind !== 'ELIGIBLE' && reason !== 'RULE_NOT_MET') continue;
      const json = JSON.parse(golden.rules[rule]![synthetic ? 0 : 1]!) as { merchantId: string; rule: RuleJson };
      const e = golden.entries[entryIndex]!;
      const profile: FictionalProfile = {
        label: e.name,
        state: e.state as RelationshipState,
        counts: { D30: e.counts[0]!, D90: e.counts[1]!, D365: e.counts[2]! },
        daysSinceLastPurchase: e.lastSeenDaysAgo,
        negativeEvent: e.negative !== null && e.negative[0] === json.merchantId ? (e.negative[1] as NegativeEventSeverity) : null,
      };
      checked++;
      if (matchesFictional(json.rule, profile) !== (kind === 'ELIGIBLE')) mismatches.push({ rule, entry: e.name, expected });
    }
    expect(checked).toBeGreaterThan(50);
    expect(mismatches).toEqual([]);
  });
});

describe('portal privacy checks and drafts', () => {
  const draft = (rule: RuleJson) => ({ id: 'coffee-lab-welcome', merchantId: 'coffee-lab-nicosia', validFrom: '2026-12-01T00:00:00Z', validUntil: '2027-03-01T00:00:00Z', rule });

  it('refuses rules narrow enough to reveal a count or date', () => {
    expect(privacyIssues({ eventCount: { window: 'D30', min: 7, max: 7 } })).toHaveLength(1);
    expect(privacyIssues({ eventCount: { window: 'D30', min: 5, max: 7 } })).toHaveLength(0);
    expect(privacyIssues({ daysSinceLastPurchase: { max: 1 } })).toHaveLength(1);
    expect(privacyIssues({ all: [{ stateIn: ['LAPSED'] }, { daysSinceLastPurchase: { min: 30, max: 32 } }] })).toHaveLength(1);
    expect(privacyIssues({ daysSinceLastPurchase: { min: 30 } })).toHaveLength(0);
  });

  it('emits JSON the upstream decoder accepts', () => {
    const r = decodeDraft(draft({ all: [{ stateIn: ['LAPSED', 'AT_RISK'] }, { daysSinceLastPurchase: { min: 30 } }] }));
    expect(r.kind).toBe('accepted');
    expect(decodeDraft(draft({ all: [] })).kind).toBe('rejected');
  });

  it('describes rules in plain language', () => {
    expect(describeRule({ all: [{ stateIn: ['LAPSED'] }, { daysSinceLastPurchase: { min: 30 } }] })).toBe(
      'all of: they are a lapsed customer; their last purchase was at least 30 days ago',
    );
  });
});
