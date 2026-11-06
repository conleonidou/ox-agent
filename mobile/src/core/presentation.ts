import { RelationshipEngine, type RelationshipAnalysis } from './habits';
import type { MerchantEvent, MerchantRelationship, RelationshipState, RelationshipType } from './model';
import { fixedClock } from './time';

/**
 * Deterministic wording for relationships, ported from the Kotlin reference (core:ui
 * IntelligencePresentation). Explanations are derived from the stored relationship and its
 * supporting events only, never from a model; times are shown in UTC like the engine evaluates them.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const pad = (n: number) => String(n).padStart(2, '0');

/** "27 Mar 2026, 08:00 UTC". */
export function formatDate(millis: number): string {
  const d = new Date(millis);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** Whole numbers without decimals, otherwise one decimal rounded half-up (Kotlin "%.1f"). */
export function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function formatInterval(hours: number | null): string {
  if (hours === null) return 'Not established';
  return hours < 24 ? `${formatNumber(hours)} hours` : `${formatNumber(hours / 24)} days`;
}

/** A heuristic score as a whole percentage; never presented as a probability. */
export function formatConfidence(value: number): string {
  return `${Math.round(value * 100)}%`;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function stateLabel(state: RelationshipState): string {
  return capitalize(state.toLowerCase().replace(/_/g, ' '));
}

export function typeLabel(type: RelationshipType): string {
  return type === 'REGULAR' ? 'Regular customer' : capitalize(type.toLowerCase().replace(/_/g, ' '));
}

/** ISO day (Monday = 1) as an English name. */
export function dayName(isoDay: number): string {
  return DAYS[isoDay - 1] ?? 'Unknown';
}

export type ExplainableRelationship = Readonly<{
  merchantId: string;
  relationship: MerchantRelationship;
  events: readonly MerchantEvent[];
}>;

/** The engine's analysis at the moment the relationship was evaluated. */
export function analysisOf(entry: ExplainableRelationship): RelationshipAnalysis | null {
  return new RelationshipEngine(fixedClock(entry.relationship.updatedAtMillis)).evaluate(entry.merchantId, entry.events);
}

/** Days from the last observed purchase to the evaluation, e.g. "35 days". */
export function recency(relationship: MerchantRelationship): string {
  const days = Math.floor((relationship.updatedAtMillis - relationship.lastSeenAtMillis) / 86_400_000);
  return days <= 0 ? 'under a day' : days === 1 ? '1 day' : `${days} days`;
}

const purchases = (n: number) => `${n} ${n === 1 ? 'purchase' : 'purchases'}`;

/** The full reasoning ("Show details"): evidence, last gap, learned interval and the rule that applied. */
export function explanation(entry: ExplainableRelationship): string {
  const a = analysisOf(entry);
  if (a === null) return 'Not enough active purchases to explain a routine.';
  const r = entry.relationship;
  const base = `${purchases(r.observationIds.length)}, the last ${recency(r)} before this check.`;
  if (a.expectedIntervalHours === null) return `${base} No usual gap yet.`;
  let rule: string;
  switch (r.state) {
    case 'AT_RISK':
      rule = `At-risk mark of ${formatInterval(a.riskAfterHours)} reached.`;
      break;
    case 'LAPSED':
      rule = `Lapse mark of ${formatInterval(a.lapseAfterHours)} reached.`;
      break;
    case 'DORMANT':
      rule = 'More than 180 days past the lapse mark.';
      break;
    default:
      rule = `Within the at-risk mark of ${formatInterval(a.riskAfterHours)}.`;
  }
  return `${base} Usual gap ${formatInterval(a.expectedIntervalHours)}. ${rule}`;
}

/**
 * One short line (at most 12 words) above "Show details". A rhythm is stated only for a regular
 * with a learned interval, the same rule the agent uses before it speaks of a routine (guardrail 7).
 */
export function explanationSummary(entry: ExplainableRelationship): string {
  const a = analysisOf(entry);
  if (a === null) return 'Not enough purchases yet to see a routine.';
  const r = entry.relationship;
  const soFar = `${purchases(r.observationIds.length)} so far.`;
  if (a.expectedIntervalHours === null) return `${soFar} No usual gap yet.`;
  if (r.relationshipType !== 'REGULAR') return `${soFar} No steady routine yet.`;
  switch (r.state) {
    case 'AT_RISK':
      return `No purchase in ${recency(r)}. That's later than usual.`;
    case 'LAPSED':
      return `No purchase in ${recency(r)}. OX thinks you stopped going.`;
    case 'DORMANT':
      // More than 180 days past the lapse threshold, so "months" always holds.
      return 'No purchase for months. OX thinks you stopped going.';
    default:
      return `Based on ${purchases(r.observationIds.length)}, about every ${formatInterval(a.expectedIntervalHours)}.`;
  }
}

/** True when explanationSummary states a routine: a regular with a learned interval. */
function hasRoutine(entry: ExplainableRelationship): RelationshipAnalysis | null {
  const a = analysisOf(entry);
  return a !== null && a.expectedIntervalHours !== null && entry.relationship.relationshipType === 'REGULAR' ? a : null;
}

const GAP_STATES: readonly RelationshipState[] = ['AT_RISK', 'LAPSED', 'DORMANT'];

/** What would make OX more sure, in plain words, on the same branches as explanationSummary. */
export function moreSureLine(entry: ExplainableRelationship): string | null {
  if (hasRoutine(entry) === null) return 'OX is more sure after a few more purchases here.';
  return GAP_STATES.includes(entry.relationship.state)
    ? 'A purchase here would show the routine goes on.'
    : 'More purchases on this rhythm make OX more sure.';
}

/**
 * The next threshold in plain words, only when explanationSummary doesn't already state it: when
 * a routine is on time, and when it is overdue but not yet lapsed.
 */
export function markLine(entry: ExplainableRelationship): string | null {
  const a = hasRoutine(entry);
  if (a === null) return null;
  const state = entry.relationship.state;
  if (state === 'AT_RISK') return `OX calls it stopped after ${formatInterval(a.lapseAfterHours)} without a purchase.`;
  if (GAP_STATES.includes(state)) return null;
  return `OX calls it overdue after ${formatInterval(a.riskAfterHours)} without a purchase.`;
}

/**
 * The state in at most five words, for the place subtitle and home rows. stateSentence keeps the
 * longer wording the agent's facts are written in.
 */
export function stateHeadline(state: RelationshipState): string {
  switch (state) {
    case 'NEW':
      return 'Just started';
    case 'OCCASIONAL':
      return 'Now and then';
    case 'REGULAR':
      return 'On your usual rhythm';
    case 'AT_RISK':
      return 'Next purchase looks overdue';
    case 'LAPSED':
      return 'Seems you stopped going';
    case 'RETURNED':
      return 'Back after a break';
    case 'DORMANT':
      return 'Inactive for a long time';
  }
}

/** What a relationship state means in everyday words (headline of a timeline card). */
export function stateSentence(state: RelationshipState): string {
  switch (state) {
    case 'NEW':
      return 'Just getting started';
    case 'OCCASIONAL':
      return 'Now and then, no steady rhythm yet';
    case 'REGULAR':
      return 'On your usual rhythm';
    case 'AT_RISK':
      return 'Your next purchase looks overdue';
    case 'LAPSED':
      return 'Looks like you stopped going';
    case 'RETURNED':
      return 'Back after a break';
    case 'DORMANT':
      return 'Inactive for a long time';
  }
}

/**
 * "Usually every 7 days · last purchase 35 days ago", from the stored analysis only. Days are whole
 * days up to the evaluation; the precise gap stays in the "Why?" explanation.
 */
export function routineSummary(entry: ExplainableRelationship): string {
  const interval = analysisOf(entry)?.expectedIntervalHours ?? null;
  const rhythm = interval === null ? 'No usual rhythm yet' : `Usually every ${formatInterval(interval)}`;
  const r = entry.relationship;
  const days = Math.max(0, Math.floor((r.updatedAtMillis - r.lastSeenAtMillis) / 86_400_000));
  const last = days === 0 ? 'last purchase today' : days === 1 ? 'last purchase yesterday' : `last purchase ${days} days ago`;
  return `${rhythm} · ${last}`;
}

/**
 * How sure the agent is, in words, tied to the evidence floor the agent uses before it speaks
 * (0.8, LocalEvidence): below it, the relationship is shown but never acted on.
 */
export function confidenceLabel(value: number): string {
  if (value >= 0.9) return 'High confidence';
  if (value >= 0.8) return 'Good confidence';
  return 'Low confidence · not used for messages';
}

/** Amounts in minor units as "EUR 4.20"; integer arithmetic, no floating point. */
export function formatAmount(amountMinor: number | null | undefined, currency: string | null | undefined): string {
  if (amountMinor === null || amountMinor === undefined || !currency) return 'Amount unknown';
  return `${currency} ${Math.trunc(amountMinor / 100)}.${pad(amountMinor % 100)}`;
}
