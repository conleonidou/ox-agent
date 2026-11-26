import { decodeCampaign, type CampaignDecodeResult } from './decoder';
import type { NegativeEventSeverity, RelationshipState } from './model';

/**
 * The portal's side of campaigns (docs/campaign-dsl.md): rules in their wire shape, the portal-only
 * privacy checks (§5), plain-language descriptions and a tester for fictional profiles. Every
 * campaign the portal emits goes through the upstream decoder port before it is accepted.
 */

export type RuleJson =
  | { all: RuleJson[] }
  | { anyOf: RuleJson[] }
  | { stateIn: RelationshipState[] }
  | { eventCount: { window: 'D30' | 'D90' | 'D365'; min?: number; max?: number } }
  | { daysSinceLastPurchase: { min?: number; max?: number } }
  | { negativeEventAtLeast: NegativeEventSeverity };

export type CampaignDraft = {
  id: string;
  merchantId: string;
  validFrom: string;
  validUntil: string;
  rule: RuleJson;
};

/** Wire JSON v1 for a draft. `synthetic` is always false: merchants never author sample campaigns. */
export function campaignJson(d: CampaignDraft): string {
  return JSON.stringify({ version: 1, id: d.id, merchantId: d.merchantId, synthetic: false, validFrom: d.validFrom, validUntil: d.validUntil, rule: d.rule });
}

export const decodeDraft = (d: CampaignDraft): CampaignDecodeResult => decodeCampaign(campaignJson(d));

/** Portal minimum widths (docs/campaign-dsl.md §5); placeholders pending owner decision Q1. */
export const PRIVACY_MINIMUMS = { eventCountSpan: 2, daySpan: 6, minMaxDays: 7 } as const;

export type PrivacyIssue = Readonly<{ path: string; message: string }>;

export function privacyIssues(rule: RuleJson, path = 'rule'): PrivacyIssue[] {
  if ('all' in rule) return rule.all.flatMap((r, i) => privacyIssues(r, `${path}.all[${i}]`));
  if ('anyOf' in rule) return rule.anyOf.flatMap((r, i) => privacyIssues(r, `${path}.anyOf[${i}]`));
  if ('eventCount' in rule) {
    const { min, max } = rule.eventCount;
    if (min !== undefined && max !== undefined && max - min < PRIVACY_MINIMUMS.eventCountSpan) {
      return [{ path, message: `A purchase-count range must cover at least ${PRIVACY_MINIMUMS.eventCountSpan + 1} values, so a lead naming this campaign can't reveal an exact count.` }];
    }
  }
  if ('daysSinceLastPurchase' in rule) {
    const { min, max } = rule.daysSinceLastPurchase;
    if (min !== undefined && max !== undefined && max - min < PRIVACY_MINIMUMS.daySpan) {
      return [{ path, message: `A days range must cover at least ${PRIVACY_MINIMUMS.daySpan + 1} days, so a lead can't reveal when the customer last bought.` }];
    }
    if (min === undefined && max !== undefined && max < PRIVACY_MINIMUMS.minMaxDays) {
      return [{ path, message: `"At most ${max} days ago" is too precise. Use ${PRIVACY_MINIMUMS.minMaxDays} days or more.` }];
    }
  }
  return [];
}

const STATE_WORDS: Record<RelationshipState, string> = {
  NEW: 'new',
  OCCASIONAL: 'occasional',
  REGULAR: 'regular',
  AT_RISK: 'at risk of lapsing',
  LAPSED: 'lapsed',
  RETURNED: 'returned',
  DORMANT: 'dormant',
};
const WINDOW_WORDS = { D30: '30 days', D90: '90 days', D365: 'year' } as const;
const SEVERITY_WORDS = { LOW: 'any', MEDIUM: 'a medium or high', HIGH: 'a high' } as const;

const range = (min: number | undefined, max: number | undefined, unit: string) =>
  min !== undefined && max !== undefined ? `between ${min} and ${max} ${unit}` : min !== undefined ? `at least ${min} ${unit}` : `at most ${max} ${unit}`;

/** One plain-English sentence fragment per rule, as the customer's phone would apply it. */
export function describeRule(rule: RuleJson): string {
  if ('all' in rule) return rule.all.length === 1 ? describeRule(rule.all[0]!) : `all of: ${rule.all.map(describeRule).join('; ')}`;
  if ('anyOf' in rule) return rule.anyOf.length === 1 ? describeRule(rule.anyOf[0]!) : `any of: ${rule.anyOf.map(describeRule).join('; ')}`;
  if ('stateIn' in rule) return `they are a ${rule.stateIn.map((s) => STATE_WORDS[s]).join(' or ')} customer`;
  if ('eventCount' in rule) return `they bought ${range(rule.eventCount.min, rule.eventCount.max, 'times')} in the last ${WINDOW_WORDS[rule.eventCount.window]}`;
  if ('daysSinceLastPurchase' in rule) return `their last purchase was ${range(rule.daysSinceLastPurchase.min, rule.daysSinceLastPurchase.max, 'days')} ago`;
  return `OX noticed ${SEVERITY_WORDS[rule.negativeEventAtLeast]} missed usual visit`;
}

/** A clearly fictional profile for the builder's tester. Never real customer data. */
export type FictionalProfile = Readonly<{
  label: string;
  state: RelationshipState;
  counts: Readonly<{ D30: number; D90: number; D365: number }>;
  daysSinceLastPurchase: number;
  negativeEvent: NegativeEventSeverity | null;
}>;

export const FICTIONAL_PROFILES: readonly FictionalProfile[] = [
  { label: 'Example A: weekly regular', state: 'REGULAR', counts: { D30: 4, D90: 12, D365: 48 }, daysSinceLastPurchase: 3, negativeEvent: null },
  { label: 'Example B: regular who missed a visit', state: 'AT_RISK', counts: { D30: 1, D90: 8, D365: 40 }, daysSinceLastPurchase: 16, negativeEvent: 'MEDIUM' },
  { label: 'Example C: lapsed', state: 'LAPSED', counts: { D30: 0, D90: 0, D365: 9 }, daysSinceLastPurchase: 120, negativeEvent: 'HIGH' },
  { label: 'Example D: occasional', state: 'OCCASIONAL', counts: { D30: 1, D90: 2, D365: 6 }, daysSinceLastPurchase: 25, negativeEvent: null },
  { label: 'Example E: came back', state: 'RETURNED', counts: { D30: 2, D90: 2, D365: 10 }, daysSinceLastPurchase: 5, negativeEvent: null },
];

const SEVERITY_RANK: Record<NegativeEventSeverity, number> = { LOW: 0, MEDIUM: 1, HIGH: 2 };
const within = (v: number, min?: number, max?: number) => (min === undefined || v >= min) && (max === undefined || v <= max);

/** Mirrors the phone's rule semantics for the fictional tester only; never run against real data. */
export function matchesFictional(rule: RuleJson, p: FictionalProfile): boolean {
  if ('all' in rule) return rule.all.every((r) => matchesFictional(r, p));
  if ('anyOf' in rule) return rule.anyOf.some((r) => matchesFictional(r, p));
  if ('stateIn' in rule) return rule.stateIn.includes(p.state);
  if ('eventCount' in rule) return within(p.counts[rule.eventCount.window], rule.eventCount.min, rule.eventCount.max);
  if ('daysSinceLastPurchase' in rule) return within(p.daysSinceLastPurchase, rule.daysSinceLastPurchase.min, rule.daysSinceLastPurchase.max);
  return p.negativeEvent !== null && SEVERITY_RANK[p.negativeEvent] >= SEVERITY_RANK[rule.negativeEventAtLeast];
}
