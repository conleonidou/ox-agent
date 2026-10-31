/** Golden parity with the Kotlin relationship and negative-event engines (mobile/test/golden). */
import golden from '../../../test/golden/habits.json';
import type { EventType, MerchantEvent } from '../model';
import { fixedClock } from '../time';
import { NegativeEventEngine } from './negative';
import { RelationshipEngine } from './relationship';

type Row = [string, number, string, number, string[]];
const toEvents = (rows: Row[]): MerchantEvent[] =>
  rows.map(([id, occurredAtMillis, eventType, confidence, observationIds]) => ({
    id,
    merchantId: 'm',
    occurredAtMillis,
    eventType: eventType as EventType,
    confidence,
    observationIds,
  }));
const scenarios = golden.scenarios.map((s) => ({ name: s.name, events: toEvents(s.events as Row[]) }));

describe('golden parity with the Kotlin habit engines', () => {
  it(`reproduces all ${golden.cases.length} analyses and negative events`, () => {
    const mismatches: string[] = [];
    for (const c of golden.cases) {
      const analysis = new RelationshipEngine(fixedClock(c.nowMillis)).evaluate('m', scenarios[c.scenario].events);
      const negative = new NegativeEventEngine().evaluate(analysis);
      const gotAnalysis =
        analysis === null
          ? null
          : {
              id: analysis.relationship.id,
              state: analysis.relationship.state,
              type: analysis.relationship.relationshipType,
              confidence: analysis.relationship.confidence,
              firstSeenMillis: analysis.relationship.firstSeenAtMillis,
              lastSeenMillis: analysis.relationship.lastSeenAtMillis,
              updatedAtMillis: analysis.relationship.updatedAtMillis,
              counts: [
                analysis.relationship.features.eventCount30d,
                analysis.relationship.features.eventCount90d,
                analysis.relationship.features.eventCount365d,
              ],
              medianIntervalHours: analysis.relationship.features.medianIntervalHours,
              intervalMadHours: analysis.relationship.features.intervalMadHours,
              dominantDayOfWeek: analysis.relationship.features.dominantDayOfWeek,
              regularityScore: analysis.relationship.features.regularityScore,
              hoursSinceLastEvent: analysis.hoursSinceLastEvent,
              intervalVarianceHoursSquared: analysis.intervalVarianceHoursSquared,
              expectedIntervalHours: analysis.expectedIntervalHours,
              riskAfterHours: analysis.riskAfterHours,
              lapseAfterHours: analysis.lapseAfterHours,
              reason: analysis.reason,
              observationIds: [...analysis.relationship.observationIds].sort(),
            };
      const gotNegative =
        negative === null
          ? null
          : {
              id: negative.id,
              expectedAtMillis: negative.expectedAtMillis,
              evaluatedAtMillis: negative.evaluatedAtMillis,
              expectedIntervalHours: negative.expectedIntervalHours,
              gapHours: negative.gapHours,
              confidence: negative.confidence,
              severity: negative.severity,
              observationIds: [...negative.observationIds].sort(),
            };
      const got = JSON.stringify({ analysis: gotAnalysis, negative: gotNegative });
      const want = JSON.stringify({ analysis: c.analysis, negative: c.negative });
      if (got !== want) {
        mismatches.push(`${scenarios[c.scenario].name} @${c.nowMillis}: want ${want.slice(0, 220)} got ${got.slice(0, 220)}`);
      }
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });

  it('rejects conflicting copies of an event ID like Kotlin', () => {
    const { events, nowMillis, error } = golden.conflictingEvents;
    expect(() => new RelationshipEngine(fixedClock(nowMillis)).evaluate('m', toEvents(events as Row[]))).toThrow(error!);
  });
});
