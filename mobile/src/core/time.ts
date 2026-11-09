/**
 * Injected time for the deterministic core (mirrors java.time.Clock in the Kotlin reference).
 * Core code never reads the wall clock directly; ESLint rejects Date.now() and new Date() here.
 */
export interface Clock {
  /** Milliseconds since the Unix epoch, UTC. */
  now(): number;
  /** The person's time zone, for showing a day; absent means UTC (tests, the fictional example). */
  zone?: TimeZone;
}

/** The local offset from UTC, in minutes, at an instant (daylight saving changes it). */
export type TimeZone = (millis: number) => number;
export const UTC: TimeZone = () => 0;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The local day of an instant, "Friday 6 November", with the year when asked: fixed English
 * wording, independent of the device's language, so the same instant and zone always read the same.
 */
export function localDayName(millis: number, zone: TimeZone = UTC, withYear = false): string {
  const local = new Date(millis + zone(millis) * 60_000);
  const day = `${WEEKDAYS[local.getUTCDay()]} ${local.getUTCDate()} ${MONTHS[local.getUTCMonth()]}`;
  return withYear ? `${day} ${local.getUTCFullYear()}` : day;
}

export const fixedClock = (epochMillis: number): Clock => ({ now: () => epochMillis });

const DAY_MS = 86_400_000;

/** Whole days between two instants, rounded down like java.time.Duration.toDays(). */
export function wholeDaysBetween(fromMillis: number, toMillis: number): number {
  return Math.trunc((toMillis - fromMillis) / DAY_MS);
}
