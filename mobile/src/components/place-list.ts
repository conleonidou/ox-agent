import { LEAD_MIN_PURCHASES_365D } from '@/core/leads';
import type { IntelligenceEntry } from '@/core/model';
import { formatInterval, stateHeadline } from '@/core/presentation';

import { daysAgo, relativeDay } from './visit-time';

/** Home shows this many places, then "All places" (owner, 10 November 2026). */
export const HOME_PLACES = 5;

/** A routine is learned once the engine calls the person a regular there. */
export const hasRoutine = (entry: IntelligenceEntry): boolean => entry.relationship.relationshipType === 'REGULAR';

/** One list for every place, pinned or not: learned routines first, then the latest purchase first. */
export function sortPlaces(entries: readonly IntelligenceEntry[]): IntelligenceEntry[] {
  return [...entries].sort(
    (a, b) =>
      Number(hasRoutine(b)) - Number(hasRoutine(a)) ||
      b.relationship.lastSeenAtMillis - a.relationship.lastSeenAtMillis ||
      (a.merchant.id < b.merchant.id ? -1 : 1),
  );
}

/**
 * How far a place is toward a routine: the purchases seen, of about the number a routine takes (the
 * numbers behind "Learning · 1 of about 4 purchases"), and the same as a fraction for its ring. The
 * ring closes only once the routine is learned, so a place with enough purchases but no steady pace
 * yet stops just short of full.
 */
export function learningOf(entry: IntelligenceEntry): { learned: boolean; seen: number; needed: number; fraction: number } {
  const needed = LEAD_MIN_PURCHASES_365D;
  const seen = Math.min(entry.events.length, needed);
  if (hasRoutine(entry)) return { learned: true, seen, needed, fraction: 1 };
  return { learned: false, seen, needed, fraction: Math.min(seen / needed, 1 - 1 / (2 * needed)) };
}

/** "every 7 days" for a learned routine with a usual gap, else null. */
function rhythmOf(entry: IntelligenceEntry): string | null {
  const hours = entry.relationship.features.medianIntervalHours;
  return hasRoutine(entry) && hours !== null ? `every ${formatInterval(hours)}` : null;
}

/** The last purchase's day, and whether it reads as a date ("28 Oct") rather than words ("Today"). */
function lastPurchase(entry: IntelligenceEntry, now: number): { day: string; dated: boolean } {
  const at = entry.relationship.lastSeenAtMillis;
  return { day: relativeDay(at, now), dated: daysAgo(at, now) >= 7 };
}

/**
 * A row's one secondary line: when the last purchase was, in words and without an amount ("Today",
 * "3 days ago", "28 Oct"); once a routine is learned, the routine first, "About every 7 days · 3 days ago".
 */
export function placeLine(entry: IntelligenceEntry, now: number = Date.now()): string {
  const last = lastPurchase(entry, now);
  const rhythm = rhythmOf(entry);
  if (rhythm === null) return last.day;
  // After the dot the day reads on in lower case; a date keeps its month's capital.
  return `About ${rhythm} · ${last.dated ? last.day : last.day.toLowerCase()}`;
}

/**
 * Everything the row shows, and what its ring, symbol and pin imply, in words for VoiceOver: the name,
 * the kind, the last purchase, the routine or how far learning is, and whether the place is on the map
 * (`onMap` is null while home shows no map).
 */
export function placeLabel(
  entry: IntelligenceEntry,
  about: { title: string; kind: string | null; onMap: boolean | null; subscribed: boolean },
  now: number = Date.now(),
): string {
  const last = lastPurchase(entry, now);
  const learning = learningOf(entry);
  const rhythm = rhythmOf(entry);
  const headline = stateHeadline(entry.relationship.state);
  return [
    about.title,
    about.kind,
    `Last purchase ${last.dated ? `on ${last.day}` : last.day.toLowerCase()}`,
    learning.learned
      ? rhythm === null
        ? `Routine learned. ${headline}`
        : `Routine learned, about ${rhythm}. ${headline}`
      : `Learning, ${learning.seen} of about ${learning.needed} purchases`,
    about.onMap === null ? null : about.onMap ? 'On the map' : 'Not on the map yet',
    about.subscribed ? 'Subscribed' : null,
  ]
    .filter((part) => part !== null)
    .join('. ');
}
