/**
 * Life Graph value types, ported from the Kotlin reference (core:model, LifeGraph.kt).
 * Instants are epoch milliseconds (UTC). Raw notification text is deliberately not part of any type.
 */

export const RELATIONSHIP_TYPES = ['NEW', 'OCCASIONAL', 'REGULAR'] as const;
export type RelationshipType = (typeof RELATIONSHIP_TYPES)[number];

/** RETURNED is a legacy state kept for parity; the engine never emits it. */
export const RELATIONSHIP_STATES = ['NEW', 'OCCASIONAL', 'REGULAR', 'AT_RISK', 'LAPSED', 'RETURNED', 'DORMANT'] as const;
export type RelationshipState = (typeof RELATIONSHIP_STATES)[number];

export const EVENT_TYPES = ['PURCHASE_AT_MERCHANT', 'VISIT_AND_PURCHASE', 'POSSIBLE_VISIT'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const NEGATIVE_EVENT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type NegativeEventSeverity = (typeof NEGATIVE_EVENT_SEVERITIES)[number];

export type Merchant = Readonly<{
  id: string;
  displayName: string;
  normalizedName: string;
  category: string | null;
  resolutionConfidence: number;
  userConfirmed?: boolean;
}>;

export type MerchantAlias = Readonly<{
  normalizedAlias: string;
  merchantId: string;
  version?: number;
  userConfirmed?: boolean;
}>;

/** Atomic snapshot used for local merchant candidate generation. */
export type MerchantCatalog = Readonly<{ merchants: readonly Merchant[]; aliases: readonly MerchantAlias[] }>;

export type MerchantEvent = Readonly<{
  id: string;
  merchantId: string;
  occurredAtMillis: number;
  eventType: EventType;
  amountMinor?: number | null;
  currency?: string | null;
  confidence: number;
  observationIds: readonly string[];
}>;

export type RelationshipFeatures = Readonly<{
  eventCount30d: number;
  eventCount90d: number;
  eventCount365d: number;
  medianIntervalHours: number | null;
  intervalMadHours: number | null;
  /** ISO day of week, Monday = 1 … Sunday = 7, in UTC. */
  dominantDayOfWeek: number | null;
  regularityScore: number;
}>;

export type MerchantRelationship = Readonly<{
  id: string;
  merchantId: string;
  firstSeenAtMillis: number;
  lastSeenAtMillis: number;
  relationshipType: RelationshipType;
  state: RelationshipState;
  confidence: number;
  updatedAtMillis: number;
  features: RelationshipFeatures;
  observationIds: readonly string[];
}>;

/** Absence of an observed purchase, not proof that no real-world purchase occurred. */
export type NegativeEvent = Readonly<{
  id: string;
  merchantId: string;
  expectedAtMillis: number;
  evaluatedAtMillis: number;
  expectedIntervalHours: number;
  gapHours: number;
  confidence: number;
  severity: NegativeEventSeverity;
  observationIds: readonly string[];
}>;

/** Confidence scores are finite and within [0, 1]. */
export function requireConfidence(value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError(`Invalid confidence ${value}`);
}
