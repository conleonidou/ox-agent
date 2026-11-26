/**
 * The parts of ox-agent mobile/src/core/model.ts (4a63ea9) that the campaign code imports, copied
 * unchanged so the decoder accepts exactly the same states and severities as the phone.
 */

export const RELATIONSHIP_STATES = ['NEW', 'OCCASIONAL', 'REGULAR', 'AT_RISK', 'LAPSED', 'RETURNED', 'DORMANT'] as const;
export type RelationshipState = (typeof RELATIONSHIP_STATES)[number];

export const NEGATIVE_EVENT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type NegativeEventSeverity = (typeof NEGATIVE_EVENT_SEVERITIES)[number];

/** Kotlin's String.isBlank(): empty or only Char.isWhitespace characters. */
export function isBlank(value: string): boolean {
  return /^[\p{Z}\t\n\x0B\f\r\x1C-\x1F]*$/u.test(value);
}
