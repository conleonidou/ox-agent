// Copied from ox-agent mobile/src/core/campaigns/campaign.ts at 4a63ea9; only the import path changed.
import { isBlank, type NegativeEventSeverity, type RelationshipState } from './model';

/**
 * Local campaigns, ported from the Kotlin reference (domain:offers Campaign.kt). A rule is a closed,
 * typed tree over deterministic Life Graph outputs (guardrail 9): there is deliberately no negation,
 * arithmetic, string matching or field access, and depth and size are bounded at construction.
 */

/** Hard bounds for every campaign, whether constructed in code or decoded from untrusted JSON. */
export const CAMPAIGN_LIMITS = {
  maxDepth: 4,
  maxNodes: 32,
  maxChildren: 8,
  maxEventCount: 1000,
  maxDays: 730,
  maxValidityMillis: 366 * 86_400_000,
} as const;

/** Fixed feature windows already computed by the relationship engine. */
export const EVENT_WINDOWS = ['D30', 'D90', 'D365'] as const;
export type EventWindow = (typeof EVENT_WINDOWS)[number];

export type CampaignCondition = Readonly<
  | { kind: 'all'; conditions: readonly CampaignCondition[]; depth: number; nodes: number }
  | { kind: 'anyOf'; conditions: readonly CampaignCondition[]; depth: number; nodes: number }
  | { kind: 'stateIn'; states: ReadonlySet<RelationshipState>; depth: 1; nodes: 1 }
  /** Inclusive bounds on the observed purchase count in `window`. */
  | { kind: 'eventCount'; window: EventWindow; min: number | null; max: number | null; depth: 1; nodes: 1 }
  /** Inclusive bounds on whole days since the last observed purchase. */
  | { kind: 'daysSinceLastPurchase'; min: number | null; max: number | null; depth: 1; nodes: 1 }
  /** A detected missed expected purchase of at least `severity`. */
  | { kind: 'negativeEventAtLeast'; severity: NegativeEventSeverity; depth: 1; nodes: 1 }
>;

/** A violated construction rule, like Kotlin's `require` (IllegalArgumentException). */
export class ConstraintError extends RangeError {}

function require(condition: boolean): asserts condition {
  if (!condition) throw new ConstraintError('Campaign constraint violated');
}

function composite(conditions: readonly CampaignCondition[]): { depth: number; nodes: number } {
  require(conditions.length >= 1 && conditions.length <= CAMPAIGN_LIMITS.maxChildren);
  const depth = 1 + Math.max(...conditions.map((c) => c.depth));
  const nodes = 1 + conditions.reduce((n, c) => n + c.nodes, 0);
  require(depth <= CAMPAIGN_LIMITS.maxDepth && nodes <= CAMPAIGN_LIMITS.maxNodes);
  return { depth, nodes };
}

function bounds(min: number | null, max: number | null, limit: number): void {
  require(min !== null || max !== null);
  require(min === null || (min >= 0 && min <= limit));
  require(max === null || (max >= 0 && max <= limit));
  require(min === null || max === null || min <= max);
}

export const condition = {
  all: (conditions: readonly CampaignCondition[]): CampaignCondition => ({ kind: 'all', conditions, ...composite(conditions) }),
  anyOf: (conditions: readonly CampaignCondition[]): CampaignCondition => ({ kind: 'anyOf', conditions, ...composite(conditions) }),
  stateIn: (states: ReadonlySet<RelationshipState>): CampaignCondition => {
    require(states.size > 0);
    return { kind: 'stateIn', states, depth: 1, nodes: 1 };
  },
  eventCount: (window: EventWindow, min: number | null, max: number | null): CampaignCondition => {
    bounds(min, max, CAMPAIGN_LIMITS.maxEventCount);
    return { kind: 'eventCount', window, min, max, depth: 1, nodes: 1 };
  },
  daysSinceLastPurchase: (min: number | null, max: number | null): CampaignCondition => {
    bounds(min, max, CAMPAIGN_LIMITS.maxDays);
    return { kind: 'daysSinceLastPurchase', min, max, depth: 1, nodes: 1 };
  },
  negativeEventAtLeast: (severity: NegativeEventSeverity): CampaignCondition => ({ kind: 'negativeEventAtLeast', severity, depth: 1, nodes: 1 }),
};

/**
 * A locally evaluated campaign. `synthetic` campaigns run only against the fictional sample, never
 * personal memory. Eligibility is valid in `[validFrom, validUntil)`; times are epoch milliseconds.
 */
export type Campaign = Readonly<{
  id: string;
  merchantId: string;
  rule: CampaignCondition;
  validFromMillis: number;
  validUntilMillis: number;
  synthetic: boolean;
}>;

/** Same format the Privacy Gate accepts for campaign IDs. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function campaign(fields: Campaign): Campaign {
  require(ID.test(fields.id));
  require(!isBlank(fields.merchantId) && fields.merchantId.length <= 256);
  require(fields.validFromMillis < fields.validUntilMillis);
  require(fields.validUntilMillis - fields.validFromMillis <= CAMPAIGN_LIMITS.maxValidityMillis);
  return fields;
}
