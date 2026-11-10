import { nameUuid } from '../ids';
import type { ObservationCandidate } from '../model';
import { VISIT_CONFIDENCE, type VisitInput, type VisitReason } from './visit';

/**
 * Stops iOS reported that OX rejected (docs/welcome-setup-design.md, section 6.1, decision W12): a
 * stop under 3 minutes (`TOO_SHORT`) or rougher than 100 m (`INACCURATE`). Only its arrival,
 * departure and reason are kept, never a position, so the map can say "This stop was too short to
 * record." They are deleted after 30 days, and by Delete all visits (guardrail 8). They never
 * count as a visit, an anchor or a pin.
 */

export type RejectedReason = 'TOO_SHORT' | 'INACCURATE';

export type RejectedStop = Readonly<{ id: string; arrival: number; departure: number; reason: RejectedReason }>;

/** Rejected stops older than this (by arrival) are deleted by the daily check. */
export const REJECTED_STOP_RETENTION_DAYS = 30;

export const isRejectedReason = (reason: VisitReason): reason is RejectedReason => reason === 'TOO_SHORT' || reason === 'INACCURATE';

/**
 * The observation for a stop rejected for `reason`, or null for any other reason (an invalid time,
 * position or a stop still in progress is not kept at all). The ID is the times and reason, so a
 * re-delivery is kept once.
 */
export function rejectedStopObservation(input: VisitInput, reason: VisitReason): ObservationCandidate | null {
  if (!isRejectedReason(reason)) return null;
  const { arrival, departure } = input;
  return {
    id: nameUuid(`visit-rejected:${arrival}:${departure}:${reason}`),
    source: 'VISIT_REJECTED',
    occurredAtMillis: arrival,
    sourcePackage: null,
    normalized: { type: 'VISIT_REJECTED', arrival: String(arrival), departure: String(departure), reason },
    confidence: VISIT_CONFIDENCE,
    sensitivity: 'SENSITIVE',
  };
}
