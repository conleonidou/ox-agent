/** "Mon 2 Nov, 10:42" in the iPhone's own time zone: when the person was there. */
export const visitWhen = (millis: number) =>
  new Date(millis).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "25 min" or "1 h 20 min". */
export function visitStay(visit: Readonly<{ arrival: number; departure: number }>): string {
  const minutes = Math.round((visit.departure - visit.arrival) / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 === 0 ? '' : ` ${minutes % 60} min`}`;
}

/** "2 Nov 2026" in the iPhone's own time zone: the day something happened. */
export const localDay = (millis: number) => new Date(millis).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** "today at 13:05", "yesterday at 09:10" or "Mon 2 Nov at 10:42", in the iPhone's own time zone. */
export function relativeWhen(millis: number, now: number = Date.now()): string {
  const at = new Date(millis);
  const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(new Date(now)) - startOf(at)) / 86_400_000);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `yesterday at ${time}`;
  return `${at.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} at ${time}`;
}
