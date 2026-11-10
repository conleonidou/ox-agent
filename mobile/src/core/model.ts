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
  externalRef?: string | null;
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

/**
 * Where an observation came from. `WALLET_SHORTCUT` (Apple Pay through the Shortcuts Wallet
 * automation) and `BANK_MESSAGE` (a bank text message read by OX's on-device model and validated) are
 * iOS-only, a deliberate divergence from the Kotlin enum; the stored column is text. So is `VISIT`, a
 * completed iOS visit (docs/visits-design.md), and `VISIT_PLACES`, the shops Apple Maps found near one
 * (docs/place-lookup-design.md). `VISIT_REJECTED` is a stop iOS reported that OX rejected as too
 * short or too rough, kept as its times and reason only (docs/welcome-setup-design.md, 6.1). `PLACE_LANDMARKS` are the landmarks Apple Maps found near a place's
 * anchor, and `KEY_PLACE_CONFIRMED`, `KEY_PLACE_DECLINED` and `KEY_PLACE_HIDDEN` the person's answers
 * about a key place (docs/key-places-design.md). `PLACE_PROPOSAL` is a checked model proposal of
 * what a place is, `PLACE_DESCRIBED` the person's answer and `PLACE_DESCRIBE_HIDDEN` a dismissal
 * (docs/place-kinds-design.md). `PLACE_PIN` is where the person put a place's pin
 * (docs/places-map-design.md, decision G7).
 */
export const SIGNAL_SOURCES = [
  'SYNTHETIC',
  'TRANSACTION_NOTIFICATION',
  'USER_CONFIRMED',
  'WALLET_SHORTCUT',
  'BANK_MESSAGE',
  'VISIT',
  'VISIT_PLACES',
  'VISIT_REJECTED',
  'PLACE_HIDDEN',
  'PLACE_LANDMARKS',
  'KEY_PLACE_CONFIRMED',
  'KEY_PLACE_DECLINED',
  'KEY_PLACE_HIDDEN',
  'PLACE_PROPOSAL',
  'PLACE_DESCRIBED',
  'PLACE_DESCRIBE_HIDDEN',
  'PLACE_PIN',
] as const;
export type SignalSource = (typeof SIGNAL_SOURCES)[number];

export const SENSITIVITIES = ['PUBLIC', 'PERSONAL', 'SENSITIVE'] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

/** A normalized local signal. Raw text never enters storage; only normalized key/value pairs. */
export type ObservationCandidate = Readonly<{
  id: string;
  source: SignalSource;
  occurredAtMillis: number;
  sourcePackage: string | null;
  normalized: Readonly<Record<string, string>>;
  confidence: number;
  sensitivity: Sensitivity;
}>;

export type Observation = Readonly<{ candidate: ObservationCandidate; receivedAtMillis: number }>;

/** One consistent, observation-backed snapshot for explainable presentation. */
export type IntelligenceEntry = Readonly<{
  merchant: Merchant;
  relationship: MerchantRelationship;
  events: MerchantEvent[];
  observations: Observation[];
  negativeEvent: NegativeEvent | null;
}>;

// Validation mirrors the Kotlin constructors (core:model), which make invalid values unrepresentable.

const MIN_INSTANT = -62_135_596_800_000; // 0001-01-01T00:00:00Z
const MAX_INSTANT = 253_402_300_800_000; // +10000-01-01T00:00:00Z (exclusive)

function require(condition: boolean, message = 'Invalid value'): void {
  if (!condition) throw new RangeError(message);
}

/** Kotlin's String.isBlank(): empty or only Char.isWhitespace characters. */
export function isBlank(value: string): boolean {
  return /^[\p{Z}\t\n\x0B\f\r\x1C-\x1F]*$/u.test(value);
}

/** Kotlin's String.trim(): strips leading and trailing Char.isWhitespace characters. */
export function trimKotlin(value: string): string {
  return value.replace(/^[\p{Z}\t\n\x0B\f\r\x1C-\x1F]+|[\p{Z}\t\n\x0B\f\r\x1C-\x1F]+$/gu, '');
}

export function requireInstant(millis: number): void {
  require(Number.isInteger(millis) && millis >= MIN_INSTANT && millis < MAX_INSTANT, `Invalid instant ${millis}`);
}

function requireIds(ids: readonly string[]): void {
  require(ids.length > 0 && ids.every((id) => !isBlank(id)), 'Invalid observation IDs');
}

export function validateObservationCandidate(c: ObservationCandidate): void {
  require(!isBlank(c.id) && SIGNAL_SOURCES.includes(c.source) && SENSITIVITIES.includes(c.sensitivity));
  requireInstant(c.occurredAtMillis);
  requireConfidence(c.confidence);
}

export function validateMerchant(m: Merchant): void {
  require(!isBlank(m.id) && !isBlank(m.displayName) && !isBlank(m.normalizedName));
  requireConfidence(m.resolutionConfidence);
}

export function validateAlias(a: MerchantAlias): void {
  require(!isBlank(a.normalizedAlias) && !isBlank(a.merchantId) && Number.isInteger(a.version ?? 1) && (a.version ?? 1) > 0);
}

export function validateEvent(e: MerchantEvent): void {
  require(!isBlank(e.id) && !isBlank(e.merchantId) && EVENT_TYPES.includes(e.eventType));
  requireInstant(e.occurredAtMillis);
  requireConfidence(e.confidence);
  requireIds(e.observationIds);
  const amount = e.amountMinor ?? null;
  const currency = e.currency ?? null;
  require((amount === null) === (currency === null));
  require(amount === null || (Number.isSafeInteger(amount) && amount >= 0));
  require(currency === null || /^[A-Z]{3}$/.test(currency));
}

export function validateRelationship(r: MerchantRelationship): void {
  require(!isBlank(r.id) && !isBlank(r.merchantId));
  [r.firstSeenAtMillis, r.lastSeenAtMillis, r.updatedAtMillis].forEach(requireInstant);
  require(r.firstSeenAtMillis <= r.lastSeenAtMillis && r.updatedAtMillis >= r.lastSeenAtMillis);
  requireConfidence(r.confidence);
  requireIds(r.observationIds);
  const f = r.features;
  require(f.eventCount30d >= 0 && f.eventCount90d >= f.eventCount30d && f.eventCount365d >= f.eventCount90d);
  require(f.medianIntervalHours === null || (Number.isFinite(f.medianIntervalHours) && f.medianIntervalHours > 0));
  require(f.intervalMadHours === null || (Number.isFinite(f.intervalMadHours) && f.intervalMadHours >= 0));
  require(f.dominantDayOfWeek === null || (Number.isInteger(f.dominantDayOfWeek) && f.dominantDayOfWeek >= 1 && f.dominantDayOfWeek <= 7));
  requireConfidence(f.regularityScore);
}

export function validateNegativeEvent(n: NegativeEvent): void {
  require(!isBlank(n.id) && !isBlank(n.merchantId));
  requireInstant(n.expectedAtMillis);
  requireInstant(n.evaluatedAtMillis);
  require(n.expectedAtMillis <= n.evaluatedAtMillis);
  require(Number.isFinite(n.expectedIntervalHours) && n.expectedIntervalHours > 0);
  require(Number.isFinite(n.gapHours) && n.gapHours >= 0);
  requireConfidence(n.confidence);
  requireIds(n.observationIds);
}
