import { checkEvidence, type UnresolvedReason as EvidenceReason } from '../agent/evidence';
import { NEGATIVE_EVENT_SEVERITIES, type IntelligenceEntry } from '../model';
import type { Campaign, CampaignCondition } from './campaign';

/**
 * Pure local evaluation over the current entry, ported from the Kotlin reference (domain:offers
 * CampaignEvaluator). Nothing is cached, so corrections and deletions take effect on the next
 * evaluation. A result authorizes nothing outbound: any disclosure must pass the Privacy Gate.
 */

/** Evidence too weak or inconsistent to conclude anything; never coerced into ineligibility. */
export type UnresolvedReason = EvidenceReason | 'ANALYSIS_NOT_CURRENT';
export type IneligibleReason = 'WRONG_MERCHANT' | 'SAMPLE_BOUNDARY' | 'NOT_YET_VALID' | 'EXPIRED' | 'RULE_NOT_MET';

export type CampaignEvaluation = Readonly<
  | { kind: 'ELIGIBLE'; campaignId: string; evidence: ReadonlySet<string> }
  | { kind: 'INELIGIBLE'; campaignId: string; reason: IneligibleReason }
  | { kind: 'UNRESOLVED'; campaignId: string; reason: UnresolvedReason }
>;

/** Daily recomputation plus slack; older features are not trusted for windowed counts. */
export const MAX_ANALYSIS_AGE_MILLIS = 48 * 3_600_000;
const DAY_MS = 86_400_000;

export function evaluateCampaign(campaign: Campaign, entry: IntelligenceEntry, sample: boolean, at: number): CampaignEvaluation {
  const campaignId = campaign.id;
  if (campaign.merchantId !== entry.merchant.id) return { kind: 'INELIGIBLE', campaignId, reason: 'WRONG_MERCHANT' };
  if (campaign.synthetic !== sample) return { kind: 'INELIGIBLE', campaignId, reason: 'SAMPLE_BOUNDARY' };
  if (at < campaign.validFromMillis) return { kind: 'INELIGIBLE', campaignId, reason: 'NOT_YET_VALID' };
  if (at >= campaign.validUntilMillis) return { kind: 'INELIGIBLE', campaignId, reason: 'EXPIRED' };
  const weak = checkEvidence(entry, sample);
  if (weak !== null) return { kind: 'UNRESOLVED', campaignId, reason: weak };
  const r = entry.relationship;
  // updatedAt >= lastSeenAt is a model invariant, so this also rejects future purchases.
  if (r.updatedAtMillis > at || at - r.updatedAtMillis > MAX_ANALYSIS_AGE_MILLIS) {
    return { kind: 'UNRESOLVED', campaignId, reason: 'ANALYSIS_NOT_CURRENT' };
  }
  const extra = support(campaign.rule, entry, at);
  return extra === null
    ? { kind: 'INELIGIBLE', campaignId, reason: 'RULE_NOT_MET' }
    : { kind: 'ELIGIBLE', campaignId, evidence: new Set([...r.observationIds, ...extra]) };
}

const met = (value: boolean): ReadonlySet<string> | null => (value ? new Set() : null);
const within = (value: number, min: number | null, max: number | null) => (min === null || value >= min) && (max === null || value <= max);

/**
 * Additional observation IDs supporting `c`, or null when it is not met. Children evaluate in order;
 * a branch contributes evidence only if it is satisfied as a whole. Depth is bounded at construction.
 */
function support(c: CampaignCondition, entry: IntelligenceEntry, at: number): ReadonlySet<string> | null {
  const r = entry.relationship;
  const f = r.features;
  switch (c.kind) {
    case 'all': {
      const all = new Set<string>();
      for (const child of c.conditions) {
        const s = support(child, entry, at);
        if (s === null) return null;
        s.forEach((id) => all.add(id));
      }
      return all;
    }
    case 'anyOf':
      for (const child of c.conditions) {
        const s = support(child, entry, at);
        if (s !== null) return s;
      }
      return null;
    case 'stateIn':
      return met(c.states.has(r.state));
    case 'eventCount': {
      const count = c.window === 'D30' ? f.eventCount30d : c.window === 'D90' ? f.eventCount90d : f.eventCount365d;
      return met(within(count, c.min, c.max));
    }
    case 'daysSinceLastPurchase':
      // Duration.toDays(): whole days, truncated toward zero.
      return met(within(Math.trunc((at - r.lastSeenAtMillis) / DAY_MS), c.min, c.max));
    case 'negativeEventAtLeast': {
      const n = entry.negativeEvent;
      const rank = (s: (typeof NEGATIVE_EVENT_SEVERITIES)[number]) => NEGATIVE_EVENT_SEVERITIES.indexOf(s);
      return n !== null && n.merchantId === entry.merchant.id && rank(n.severity) >= rank(c.severity) ? new Set(n.observationIds) : null;
    }
  }
}
