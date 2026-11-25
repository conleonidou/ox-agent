/** Dates and counts in the user's own time zone, British English, as in the prototype. */

export const DAY = 86_400_000;

const format = (ms: number, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', opts).format(ms);
const dayKey = (ms: number) => new Intl.DateTimeFormat('en-CA').format(ms);

export const fmtTime = (ms: number) => format(ms, { hour: '2-digit', minute: '2-digit' });
export const fmtDate = (ms: number, year = false) => format(ms, year ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });

export function fmtWhen(ms: number): string {
  const d = dayKey(ms);
  if (d === dayKey(Date.now())) return `Today, ${fmtTime(ms)}`;
  if (d === dayKey(Date.now() - DAY)) return `Yesterday, ${fmtTime(ms)}`;
  return `${fmtDate(ms, new Date(ms).getFullYear() !== new Date().getFullYear())}, ${fmtTime(ms)}`;
}

/** A wire instant ("2026-11-01T10:00:00Z") as epoch milliseconds. */
export const instant = (s: string) => Date.parse(s);

export const daysUntil = (ms: number) => Math.ceil((ms - Date.now()) / DAY);
export const inDays = (n: number) =>
  n < 0 ? `${Math.abs(n)} ${Math.abs(n) === 1 ? 'day' : 'days'} overdue` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "YYYY-MM-DD" in local time, for date inputs. */
export function ymd(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A UTC date ("2026-12-01") shown as "1 Dec 2026". */
export const fmtUtcDay = (s: string) => {
  const t = Date.parse(s.length === 10 ? `${s}T00:00:00Z` : s);
  return Number.isNaN(t) ? s : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(t);
};

export const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

/** Up to two initials from letters or digits only, so "Eleni (Owner)" gives "EO", never "E(". */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w))
    .slice(0, 2)
    .map((w) => w.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? '')
    .join('') || '?';
