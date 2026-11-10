import type { IntelligenceEntry, RelationshipState, RelationshipType } from '@/core/model';

import { learningOf, placeLabel, placeLine, sortPlaces } from './place-list';
import { relativeDay } from './visit-time';

const DAY = 86_400_000;
/** Midday on 10 November 2026 in the test machine's own time zone, as the app reads days. */
const NOW = new Date(2026, 10, 10, 12, 0).getTime();

function place(
  id: string,
  purchases: number,
  lastSeenAtMillis: number,
  type: RelationshipType = 'NEW',
  medianIntervalHours: number | null = null,
  state: RelationshipState = type,
): IntelligenceEntry {
  return {
    merchant: { id, displayName: id, normalizedName: id.toLowerCase(), category: null, resolutionConfidence: 1 },
    relationship: {
      id: `r-${id}`,
      merchantId: id,
      firstSeenAtMillis: lastSeenAtMillis - 30 * DAY,
      lastSeenAtMillis,
      relationshipType: type,
      state,
      confidence: 0.9,
      updatedAtMillis: NOW,
      features: { medianIntervalHours } as IntelligenceEntry['relationship']['features'],
      observationIds: [],
    },
    events: Array.from({ length: purchases }, (_, i) => ({
      id: `${id}-${i}`,
      merchantId: id,
      occurredAtMillis: lastSeenAtMillis - i * DAY,
      eventType: 'PURCHASE_AT_MERCHANT' as const,
      confidence: 1,
      observationIds: [],
    })),
    observations: [],
    negativeEvent: null,
  };
}

describe('relativeDay', () => {
  it('says the day in words within the week, then the date', () => {
    expect(relativeDay(NOW - 60_000, NOW)).toBe('Today');
    expect(relativeDay(new Date(2026, 10, 9, 23, 50).getTime(), NOW)).toBe('Yesterday');
    expect(relativeDay(NOW - 3 * DAY, NOW)).toBe('3 days ago');
    expect(relativeDay(NOW - 6 * DAY, NOW)).toBe('6 days ago');
    const older = relativeDay(new Date(2026, 9, 28, 9, 0).getTime(), NOW);
    expect(older).toContain('28');
    expect(older).not.toContain('2026');
    expect(relativeDay(new Date(2025, 9, 28, 9, 0).getTime(), NOW)).toContain('2025');
  });
});

describe('sortPlaces', () => {
  it('puts learned routines first, then the latest purchase first', () => {
    const sorted = sortPlaces([
      place('Old', 1, NOW - 9 * DAY),
      place('Routine', 8, NOW - 20 * DAY, 'REGULAR', 168),
      place('New', 1, NOW - DAY),
      place('Newer routine', 5, NOW - 2 * DAY, 'REGULAR', 72),
    ]);
    expect(sorted.map((e) => e.merchant.id)).toEqual(['Newer routine', 'Routine', 'New', 'Old']);
  });
});

describe('learningOf', () => {
  it('is the share of purchases toward a routine', () => {
    expect(learningOf(place('A', 1, NOW))).toEqual({ learned: false, seen: 1, needed: 4, fraction: 0.25 });
    expect(learningOf(place('A', 3, NOW)).fraction).toBe(0.75);
  });

  it('closes the ring only once the routine is learned', () => {
    const enough = learningOf(place('A', 6, NOW, 'OCCASIONAL'));
    expect(enough.seen).toBe(4);
    expect(enough.fraction).toBeLessThan(1);
    expect(enough.fraction).toBeGreaterThan(0.75);
    expect(learningOf(place('A', 6, NOW, 'REGULAR', 168)).fraction).toBe(1);
  });
});

describe('placeLine', () => {
  it('says when the last purchase was, without an amount', () => {
    expect(placeLine(place('A', 1, NOW), NOW)).toBe('Today');
    expect(placeLine(place('A', 2, NOW - 3 * DAY), NOW)).toBe('3 days ago');
  });

  it('leads with the routine once one is learned', () => {
    expect(placeLine(place('A', 8, NOW - 3 * DAY, 'REGULAR', 168), NOW)).toBe('About every 7 days · 3 days ago');
    expect(placeLine(place('A', 8, NOW - DAY, 'REGULAR', 168), NOW)).toBe('About every 7 days · yesterday');
    expect(placeLine(place('A', 8, NOW - 2 * DAY, 'REGULAR', null), NOW)).toBe('2 days ago');
  });
});

describe('placeLabel', () => {
  it('says in words what the ring, symbol and pin show', () => {
    expect(placeLabel(place('Coral', 1, NOW - DAY), { title: 'Shell', kind: 'Petrol station', onMap: true, subscribed: false }, NOW)).toBe(
      'Shell. Petrol station. Last purchase yesterday. Learning, 1 of about 4 purchases. On the map',
    );
    expect(
      placeLabel(place('Cafe', 8, NOW - 3 * DAY, 'REGULAR', 168, 'AT_RISK'), { title: 'Cafe', kind: null, onMap: false, subscribed: true }, NOW),
    ).toBe('Cafe. Last purchase 3 days ago. Routine learned, about every 7 days. Next purchase looks overdue. Not on the map yet. Subscribed');
  });

  it('leaves the map out while home shows none', () => {
    expect(placeLabel(place('A', 2, NOW), { title: 'A', kind: null, onMap: null, subscribed: false }, NOW)).toBe(
      'A. Last purchase today. Learning, 2 of about 4 purchases',
    );
  });
});
