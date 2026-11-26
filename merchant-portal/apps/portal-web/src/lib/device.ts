/**
 * Per-device preferences (a convenience, so browser storage is fine; nothing secret is stored).
 * The lock time limit is chosen in Settings; without an API field for it, each device keeps its own.
 */

export const LOCK_CHOICES = [5, 15, 30, 60] as const;
export type LockMinutes = (typeof LOCK_CHOICES)[number];
const LOCK_KEY = 'oxp.lockAfterMinutes';

export function storedLockMinutes(): LockMinutes {
  try {
    const n = Number(localStorage.getItem(LOCK_KEY));
    return (LOCK_CHOICES as readonly number[]).includes(n) ? (n as LockMinutes) : 15;
  } catch {
    return 15;
  }
}

export function saveLockMinutes(n: LockMinutes) {
  try {
    localStorage.setItem(LOCK_KEY, String(n));
  } catch {
    // Storage unavailable (private mode): the choice lasts for this page only.
  }
}

export const lockLabel = (n: number) => (n >= 60 ? `${n / 60} hour` : `${n} minutes`);

/** Browser notifications: counts only, never customer content (contract §5). */
export const notificationsSupported = () => typeof window !== 'undefined' && 'Notification' in window;
export const notificationsOn = () => notificationsSupported() && Notification.permission === 'granted';
