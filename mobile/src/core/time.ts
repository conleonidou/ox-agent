/**
 * Injected time for the deterministic core (mirrors java.time.Clock in the Kotlin reference).
 * Core code never reads the wall clock directly; ESLint rejects Date.now() and new Date() here.
 */
export interface Clock {
  /** Milliseconds since the Unix epoch, UTC. */
  now(): number;
}

export const fixedClock = (epochMillis: number): Clock => ({ now: () => epochMillis });

const DAY_MS = 86_400_000;

/** Whole days between two instants, rounded down like java.time.Duration.toDays(). */
export function wholeDaysBetween(fromMillis: number, toMillis: number): number {
  return Math.trunc((toMillis - fromMillis) / DAY_MS);
}
