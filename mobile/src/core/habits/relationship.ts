import { decimalMean } from '../decimal';
import { nameUuid } from '../ids';
import {
  requireConfidence,
  type MerchantEvent,
  type MerchantRelationship,
  type RelationshipState,
  type RelationshipType,
} from '../model';
import type { Clock } from '../time';

/** Habit thresholds, ported from the Kotlin reference (HabitPolicy). Never lowered to fit data. */
export type HabitPolicy = Readonly<{
  minimumEventConfidence: number;
  minimumRegularEvents: number;
  minimumRegularity: number;
  minimumRelationshipConfidence: number;
  riskRatio: number;
  lapseRatio: number;
  minimumRiskHours: number;
  minimumLapseHours: number;
  maximumCadenceHours: number;
  dormantAfterLapseHours: number;
  intervalTolerance: number;
  intervalWeight: number;
}>;

export const DEFAULT_HABIT_POLICY: HabitPolicy = {
  minimumEventConfidence: 0.8,
  minimumRegularEvents: 4,
  minimumRegularity: 0.65,
  minimumRelationshipConfidence: 0.8,
  riskRatio: 1.75,
  lapseRatio: 3.0,
  minimumRiskHours: 48.0,
  minimumLapseHours: 72.0,
  maximumCadenceHours: 180.0 * 24,
  dormantAfterLapseHours: 180.0 * 24,
  intervalTolerance: 0.25,
  intervalWeight: 0.8,
};

export type RelationshipAnalysis = Readonly<{
  relationship: MerchantRelationship;
  hoursSinceLastEvent: number;
  intervalVarianceHoursSquared: number | null;
  expectedIntervalHours: number | null;
  riskAfterHours: number | null;
  lapseAfterHours: number | null;
  reason: string;
}>;

type Stats = {
  distinctTimes: number;
  median: number | null;
  mad: number | null;
  variance: number | null;
  weekday: number | null;
  regularity: number;
  confidence: number;
};

const DAY_MS = 86_400_000;

/** java.time.Duration.between(a, b) in hours: seconds / 3600 + nanos / 3.6e12, floor semantics. */
export function hoursBetween(aMillis: number, bMillis: number): number {
  const diff = bMillis - aMillis;
  const seconds = Math.floor(diff / 1000);
  const nanos = (diff - seconds * 1000) * 1_000_000;
  return seconds / 3600.0 + nanos / 3_600_000_000_000.0;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Kotlin Iterable<Double>.average(): sequential sum divided by count. */
function average(values: readonly number[]): number {
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);

/** ISO day of week in UTC: Monday = 1 … Sunday = 7. */
function isoWeekday(millis: number): number {
  const d = new Date(millis).getUTCDay();
  return d === 0 ? 7 : d;
}

function sameEvent(a: MerchantEvent, b: MerchantEvent): boolean {
  const ids = (e: MerchantEvent) => [...new Set(e.observationIds)].sort().join('\u0000');
  return (
    a.id === b.id &&
    a.merchantId === b.merchantId &&
    a.occurredAtMillis === b.occurredAtMillis &&
    a.eventType === b.eventType &&
    (a.amountMinor ?? null) === (b.amountMinor ?? null) &&
    (a.currency ?? null) === (b.currency ?? null) &&
    a.confidence === b.confidence &&
    ids(a) === ids(b)
  );
}

/**
 * Reconstructs relationship state solely from the supplied evidence and injected time; no writes or
 * scheduling. Ported from the Kotlin reference (RelationshipEngine.kt); UTC only.
 */
export class RelationshipEngine {
  constructor(
    private readonly clock: Clock,
    private readonly policy: HabitPolicy = DEFAULT_HABIT_POLICY,
  ) {}

  evaluate(merchantId: string, events: readonly MerchantEvent[]): RelationshipAnalysis | null {
    if (merchantId.trim().length === 0) throw new RangeError('Blank merchant id');
    const now = this.clock.now();
    if (!events.every((e) => e.merchantId === merchantId)) throw new RangeError('Event for another merchant');
    events.forEach((e) => requireConfidence(e.confidence));
    const byId = new Map<string, MerchantEvent>();
    for (const event of events) {
      const first = byId.get(event.id);
      if (first === undefined) byId.set(event.id, event);
      else if (!sameEvent(first, event)) throw new RangeError('Conflicting merchant event ID');
    }
    const eligible = [...byId.values()]
      .filter(
        (e) =>
          e.occurredAtMillis <= now &&
          e.eventType !== 'POSSIBLE_VISIT' &&
          e.confidence >= this.policy.minimumEventConfidence,
      )
      .sort((a, b) => a.occurredAtMillis - b.occurredAtMillis || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (eligible.length === 0) return null;
    const stats = this.statistics(eligible);
    // Prefix reconstruction permits retrospective replay and drops regularity after evidence deletion.
    let learned: Stats | null = null;
    for (let size = this.policy.minimumRegularEvents; size <= eligible.length; size++) {
      // Do not partially evaluate a group of simultaneous purchases.
      if (size < eligible.length && eligible[size - 1].occurredAtMillis === eligible[size].occurredAtMillis) continue;
      const prefix = this.statistics(eligible.slice(0, size));
      if (
        prefix.distinctTimes >= this.policy.minimumRegularEvents &&
        prefix.median !== null &&
        prefix.median <= this.policy.maximumCadenceHours &&
        prefix.regularity >= this.policy.minimumRegularity &&
        prefix.confidence >= this.policy.minimumRelationshipConfidence
      ) {
        learned = prefix;
      }
    }
    const last = eligible[eligible.length - 1].occurredAtMillis;
    const gap = hoursBetween(last, now);
    const cadence = learned?.median ?? null;
    const risk = cadence === null ? null : Math.max(this.policy.minimumRiskHours, this.policy.riskRatio * cadence);
    const lapse = cadence === null ? null : Math.max(this.policy.minimumLapseHours, this.policy.lapseRatio * cadence);
    let state: RelationshipState;
    if (learned !== null && gap > lapse! + this.policy.dormantAfterLapseHours) state = 'DORMANT';
    else if (learned !== null && gap >= lapse!) state = 'LAPSED';
    else if (learned !== null && gap >= risk!) state = 'AT_RISK';
    else if (learned !== null) state = 'REGULAR';
    else state = eligible.length < 2 ? 'NEW' : 'OCCASIONAL';
    const type: RelationshipType = learned !== null ? 'REGULAR' : eligible.length < 2 ? 'NEW' : 'OCCASIONAL';
    const count = (days: number) => eligible.filter((e) => now - e.occurredAtMillis < days * DAY_MS).length;
    const observationIds = [...new Set(eligible.flatMap((e) => e.observationIds))];
    const relationship: MerchantRelationship = {
      id: nameUuid(`merchant-relationship:${merchantId}`),
      merchantId,
      firstSeenAtMillis: eligible[0].occurredAtMillis,
      lastSeenAtMillis: last,
      relationshipType: type,
      state,
      confidence: stats.confidence,
      updatedAtMillis: now,
      features: {
        eventCount30d: count(30),
        eventCount90d: count(90),
        eventCount365d: count(365),
        medianIntervalHours: stats.median,
        intervalMadHours: stats.mad,
        dominantDayOfWeek: stats.weekday,
        regularityScore: stats.regularity,
      },
      observationIds,
    };
    const reason = {
      NEW: 'INSUFFICIENT_EVENTS',
      OCCASIONAL: 'NO_SUPPORTED_REGULAR_ROUTINE',
      REGULAR: 'WITHIN_EXPECTED_ROUTINE',
      AT_RISK: 'RISK_GAP_REACHED',
      LAPSED: 'LAPSE_GAP_REACHED',
      DORMANT: 'DORMANT_GAP_EXCEEDED',
      RETURNED: 'UNREACHABLE',
    }[state];
    return {
      relationship,
      hoursSinceLastEvent: gap,
      intervalVarianceHoursSquared: stats.variance,
      expectedIntervalHours: cadence,
      riskAfterHours: risk,
      lapseAfterHours: lapse,
      reason,
    };
  }

  private statistics(events: readonly MerchantEvent[]): Stats {
    const times = [...new Set(events.map((e) => e.occurredAtMillis))];
    const intervals = times.slice(1).map((t, i) => hoursBetween(times[i], t));
    const med = intervals.length > 0 ? median(intervals) : null;
    const mad = med === null ? null : median(intervals.map((v) => Math.abs(v - med)));
    const mean = intervals.length > 0 ? average(intervals) : null;
    const variance = mean === null ? null : average(intervals.map((v) => (v - mean) * (v - mean)));
    const weekdays = new Map<number, number>();
    for (const t of times) weekdays.set(isoWeekday(t), (weekdays.get(isoWeekday(t)) ?? 0) + 1);
    const most = Math.max(...weekdays.values());
    const winners = [...weekdays.entries()].filter(([, n]) => n === most).map(([day]) => day);
    const weekday = winners.length === 1 ? winners[0] : null;
    const intervalScore =
      med === null
        ? 0.0
        : intervals.filter((v) => Math.abs(v - med) <= this.policy.intervalTolerance * med).length /
          intervals.length /
          (1 + mad! / med);
    const regularity =
      med === null
        ? 0.0
        : this.policy.intervalWeight * intervalScore + ((1 - this.policy.intervalWeight) * most) / times.length;
    // Decimal accumulation preserves exact threshold values such as eight 0.80 scores.
    const confidence =
      decimalMean(events.map((e) => e.confidence)) * Math.min(times.length / this.policy.minimumRegularEvents, 1.0);
    return {
      distinctTimes: times.length,
      median: med,
      mad,
      variance,
      weekday,
      regularity: clamp01(regularity),
      confidence: clamp01(confidence),
    };
  }
}
