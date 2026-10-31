import { nodeSqlite } from '../../test/node-sqlite';
import {
  dayName,
  explanation,
  formatAmount,
  formatConfidence,
  formatDate,
  formatInterval,
  formatNumber,
  recency,
  stateLabel,
  typeLabel,
} from '../core/presentation';
import { IntelligenceRepository } from './repositories';
import { loadCoffeeLabSample, SAMPLE_ID } from './sample';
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
      '8 supporting observations. Last observed purchase 35 days before this evaluation. The learned interval is 7 days. The gap has reached the lapse threshold of 21 days.',
    );
    expect(formatDate(r.updatedAtMillis)).toBe('27 Mar 2026, 08:00 UTC');
    expect(dayName(r.features.dominantDayOfWeek!)).toBe('Friday');
  });

  it('loads idempotently', () => {
    const sql = sample();
    const before = new IntelligenceRepository(sql).snapshot();
    loadCoffeeLabSample(sql);
    expect(new IntelligenceRepository(sql).snapshot()).toEqual(before);
    expect(sql.all('SELECT id FROM merchant_events')).toHaveLength(8);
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
    expect(formatAmount(420, 'EUR')).toBe('EUR 4.20');
    expect(formatAmount(5, 'EUR')).toBe('EUR 0.05');
    expect(formatAmount(null, null)).toBe('Amount unknown');
    expect(formatDate(Date.parse('2026-01-02T08:05:00Z'))).toBe('2 Jan 2026, 08:05 UTC');
  });
});
