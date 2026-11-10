/**
 * "Apple Pay gone quiet" (docs/welcome-setup-design.md, section 6.2, decision W10). After Apple Pay
 * has worked, OX can't tell a broken automation from a quiet week, so it speaks only after an
 * unusually long gap: no purchase for at least 14 days, and for longer than twice the longest gap
 * between purchases OX has recorded. "I haven't paid" hides it until the next purchase reaches OX.
 */

export const QUIET_POLICY = {
  minDays: 14,
  /** The silence must be longer than this many times the longest recorded gap. */
  gapFactor: 2,
} as const;

const DAY = 86_400_000;

export type ApplePayQuiet = Readonly<{
  /** When the newest purchase reached OX (epoch ms). */
  lastAt: number;
  /** Whole days since then, for "No purchase has reached OX in 16 days". */
  days: number;
  /** The longest gap between recorded purchases (ms); 0 with a single purchase. */
  longestGapMs: number;
}>;

/**
 * Null unless the gone-quiet rule applies now. `recorded` are the recorded Apple Pay purchase times
 * (at least one, or nothing is quiet); `reached` adds the times unread purchases reached OX, which
 * also prove the automation ran. `dismissedAt` hides it while no purchase reached OX after it.
 */
export function applePayQuiet(
  recorded: readonly number[],
  reached: readonly number[],
  dismissedAt: number | null,
  now: number,
  policy: typeof QUIET_POLICY = QUIET_POLICY,
): ApplePayQuiet | null {
  if (recorded.length === 0) return null;
  const times = [...recorded].sort((a, b) => a - b);
  let longestGapMs = 0;
  for (let i = 1; i < times.length; i++) longestGapMs = Math.max(longestGapMs, times[i]! - times[i - 1]!);
  const lastAt = Math.max(times[times.length - 1]!, ...reached);
  const silence = now - lastAt;
  if (silence < policy.minDays * DAY || silence <= policy.gapFactor * longestGapMs) return null;
  if (dismissedAt !== null && dismissedAt >= lastAt) return null;
  return { lastAt, days: Math.floor(silence / DAY), longestGapMs };
}
