import { nameUuid } from '../ids';
import type { NegativeEvent, NegativeEventSeverity } from '../model';
import type { RelationshipAnalysis } from './relationship';

export type NegativeEventPolicy = Readonly<{ minimumToleranceHours: number; intervalTolerance: number }>;
export const DEFAULT_NEGATIVE_EVENT_POLICY: NegativeEventPolicy = { minimumToleranceHours: 24.0, intervalTolerance: 0.25 };

/** A missed expected purchase, ported from the Kotlin reference (NegativeEventEngine.kt). */
export class NegativeEventEngine {
  constructor(private readonly policy: NegativeEventPolicy = DEFAULT_NEGATIVE_EVENT_POLICY) {}

  evaluate(analysis: RelationshipAnalysis | null): NegativeEvent | null {
    if (analysis === null) return null;
    const interval = analysis.expectedIntervalHours;
    const risk = analysis.riskAfterHours;
    if (interval === null || risk === null) return null;
    const due = Math.min(
      risk,
      interval + Math.max(this.policy.minimumToleranceHours, interval * this.policy.intervalTolerance),
    );
    if (analysis.hoursSinceLastEvent < due) return null;
    const r = analysis.relationship;
    const severity: NegativeEventSeverity | null =
      r.state === 'REGULAR' ? 'LOW' : r.state === 'AT_RISK' ? 'MEDIUM' : r.state === 'LAPSED' || r.state === 'DORMANT' ? 'HIGH' : null;
    if (severity === null) return null;
    // Kotlin: lastSeenAt.plusNanos((due * 3.6e12).toLong()); BigInt keeps nanoseconds exact past 2^53.
    const nanos = BigInt(Math.trunc(due * 3_600_000_000_000.0));
    return {
      id: nameUuid(`missed-purchase:${r.merchantId}`),
      merchantId: r.merchantId,
      expectedAtMillis: r.lastSeenAtMillis + Number(nanos / 1_000_000n),
      evaluatedAtMillis: r.updatedAtMillis,
      expectedIntervalHours: interval,
      gapHours: analysis.hoursSinceLastEvent,
      confidence: r.confidence,
      severity,
      observationIds: [...r.observationIds],
    };
  }
}
