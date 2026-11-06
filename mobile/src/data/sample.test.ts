import { nodeSqlite } from '../../test/node-sqlite';
import {
  dayName,
  explanation,
  explanationSummary,
  formatAmount,
  formatConfidence,
  formatDate,
  formatInterval,
  formatNumber,
  markLine,
  moreSureLine,
  recency,
  routineSummary,
  confidenceLabel,
  stateHeadline,
  stateSentence,
  stateLabel,
  typeLabel,
} from '../core/presentation';
import { AgentConversation } from '../core/agent';
import { fixedClock } from '../core/time';
import { AgentConversationRepository, HabitRecomputation, IntelligenceRepository, ObservationRepository } from './repositories';
import { loadCoffeeLabSample, SAMPLE_EVALUATED_AT, SAMPLE_ID } from './sample';
import { openLifeGraph } from './schema';

/** The values the Kotlin IntelligenceJourneyContract asserts for the Coffee Lab sample. */
describe('Coffee Lab sample', () => {
  const sample = () => {
    const sql = openLifeGraph(nodeSqlite());
    loadCoffeeLabSample(sql);
    return sql;
  };

  it('reaches the same lapsed, explainable relationship as the Android app', () => {
    const [entry, ...rest] = new IntelligenceRepository(sample()).snapshot();
    expect(rest).toEqual([]);
    const r = entry!.relationship;
    expect(entry!.merchant.displayName).toBe('Coffee Lab');
    expect(`${typeLabel(r.relationshipType)} · ${stateLabel(r.state)}`).toBe('Regular customer · Lapsed');
    expect(`${r.features.eventCount90d} purchases in the last 90 days`).toBe('8 purchases in the last 90 days');
    expect(`Gap at evaluation: ${recency(r)}`).toBe('Gap at evaluation: 35 days');
    expect(entry!.events).toHaveLength(8);
    expect(entry!.observations).toHaveLength(8);
    expect(entry!.observations[0]!.candidate.confidence).toBe(0.98);
    expect(r.confidence).toBeCloseTo(0.8, 5);
    expect(formatConfidence(r.confidence)).toBe('80%');
    expect(entry!.negativeEvent?.gapHours).toBe(35 * 24);
    expect(entry!.negativeEvent?.severity).toBe('HIGH');
    expect(new Set(entry!.observations.map((o) => o.candidate.id))).toEqual(new Set(r.observationIds));
    expect(r.observationIds).toContain(`sample:${SAMPLE_ID}:txn-008`);
    expect(explanation({ merchantId: entry!.merchant.id, relationship: r, events: entry!.events })).toBe(
      '8 purchases, the last 35 days before this check. Usual gap 7 days. Lapse mark of 21 days reached.',
    );
    expect(explanationSummary({ merchantId: entry!.merchant.id, relationship: r, events: entry!.events })).toBe(
      'No purchase in 35 days. OX thinks you stopped going.',
    );
    const at = (state: typeof r.state) => explanationSummary({ merchantId: entry!.merchant.id, relationship: { ...r, state }, events: entry!.events });
    expect(at('AT_RISK')).toBe("No purchase in 35 days. That's later than usual.");
    expect(at('DORMANT')).toBe('No purchase for months. OX thinks you stopped going.');
    expect(at('REGULAR')).toBe('Based on 8 purchases, about every 7 days.');
    expect(explanationSummary({ merchantId: entry!.merchant.id, relationship: { ...r, relationshipType: 'OCCASIONAL' }, events: entry!.events })).toBe(
      '8 purchases so far. No steady routine yet.',
    );
    expect(explanationSummary({ merchantId: entry!.merchant.id, relationship: r, events: [] })).toBe('Not enough purchases yet to see a routine.');
    expect(explanation({ merchantId: entry!.merchant.id, relationship: r, events: [] })).toBe('Not enough active purchases to explain a routine.');
    const as = (relationship: typeof r) => ({ merchantId: entry!.merchant.id, relationship, events: entry!.events });
    expect(moreSureLine(as(r))).toBe('A purchase here would show the routine goes on.');
    expect(markLine(as(r))).toBeNull();
    expect(markLine(as({ ...r, state: 'AT_RISK' }))).toBe('OX calls it stopped after 21 days without a purchase.');
    expect(moreSureLine(as({ ...r, state: 'REGULAR' }))).toBe('More purchases on this rhythm make OX more sure.');
    expect(markLine(as({ ...r, state: 'REGULAR' }))).toMatch(/^OX calls it overdue after \d+(\.\d)? days without a purchase\.$/);
    expect(moreSureLine(as({ ...r, relationshipType: 'OCCASIONAL' }))).toBe('OX is more sure after a few more purchases here.');
    expect(markLine(as({ ...r, relationshipType: 'OCCASIONAL' }))).toBeNull();
    expect(moreSureLine({ merchantId: entry!.merchant.id, relationship: r, events: [] })).toBe('OX is more sure after a few more purchases here.');
    expect(formatDate(r.updatedAtMillis)).toBe('27 Mar 2026, 08:00 UTC');
    expect(dayName(r.features.dominantDayOfWeek!)).toBe('Friday');
    expect(stateSentence(r.state)).toBe('Looks like you stopped going');
    expect(stateHeadline(r.state)).toBe('Seems you stopped going');
    expect(routineSummary({ merchantId: entry!.merchant.id, relationship: r, events: entry!.events })).toBe(
      'Usually every 7 days · last purchase 35 days ago',
    );
    expect(confidenceLabel(r.confidence)).toBe('Good confidence');
  });

  it('reloads without restoring a purchase the user removed', () => {
    const sql = sample();
    new ObservationRepository(sql, fixedClock(SAMPLE_EVALUATED_AT)).delete(`sample:${SAMPLE_ID}:txn-006`);
    new HabitRecomputation(sql, fixedClock(SAMPLE_EVALUATED_AT)).recomputePending();
    expect(() => loadCoffeeLabSample(sql)).not.toThrow();
    const [entry] = new IntelligenceRepository(sql).snapshot();
    expect(entry!.relationship.observationIds).toHaveLength(7);
    expect(entry!.relationship.observationIds).not.toContain(`sample:${SAMPLE_ID}:txn-006`);
  });

  it('loads idempotently', () => {
    const sql = sample();
    const before = new IntelligenceRepository(sql).snapshot();
    loadCoffeeLabSample(sql);
    expect(new IntelligenceRepository(sql).snapshot()).toEqual(before);
    expect(sql.all('SELECT id FROM merchant_events')).toHaveLength(8);
  });
});

describe('Coffee Lab sample conversation', () => {
  it('nudges, summarizes and answers like the Android sample, backed by stored evidence', () => {
    const sql = openLifeGraph(nodeSqlite());
    loadCoffeeLabSample(sql);
    let n = 0;
    const clock = fixedClock(SAMPLE_EVALUATED_AT);
    const messages = new AgentConversationRepository(sql, clock, () => `m${n++}`);
    const agent = new AgentConversation(messages, new IntelligenceRepository(sql), clock, true);
    agent.refresh();
    agent.refresh();
    agent.ask('How am I doing with Coffee Lab?');
    expect(messages.messages().map((m) => [m.role, m.kind, m.text])).toEqual([
      ['AGENT', 'NUDGE', "It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days."],
      ['AGENT', 'DIGEST', "Your weekly summary: 1 routine I'm following."],
      ['AGENT', 'DIGEST', 'Coffee Lab: lapsed, 0 purchases in the last 30 days.'],
      ['USER', 'QUESTION', 'How am I doing with Coffee Lab?'],
      ['AGENT', 'ANSWER', 'Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.'],
    ]);
  });
});

describe('presentation', () => {
  it('formats like the Kotlin reference', () => {
    expect(formatNumber(7)).toBe('7');
    expect(formatNumber(1.25)).toBe('1.3');
    expect(formatNumber(0.05)).toBe('0.1');
    expect(formatInterval(null)).toBe('Not established');
    expect(formatInterval(12)).toBe('12 hours');
    expect(formatInterval(36)).toBe('1.5 days');
    expect(formatConfidence(0.795)).toBe('80%');
    expect(stateLabel('AT_RISK')).toBe('At risk');
    expect(typeLabel('OCCASIONAL')).toBe('Occasional');
    expect(confidenceLabel(0.9)).toBe('High confidence');
    expect(confidenceLabel(0.79)).toBe('Low confidence · not used for messages');
    expect(formatAmount(420, 'EUR')).toBe('EUR 4.20');
    expect(formatAmount(5, 'EUR')).toBe('EUR 0.05');
    expect(formatAmount(null, null)).toBe('Amount unknown');
    expect(formatDate(Date.parse('2026-01-02T08:05:00Z'))).toBe('2 Jan 2026, 08:05 UTC');
  });
});
