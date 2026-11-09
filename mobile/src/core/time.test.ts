import { fixedClock, localDayName, UTC, wholeDaysBetween } from './time';

describe('core time', () => {
  it('fixed clocks are deterministic', () => {
    const clock = fixedClock(Date.UTC(2026, 2, 27, 8));
    expect(clock.now()).toBe(clock.now());
  });

  it('whole days truncate toward zero like Duration.toDays()', () => {
    const lastSeen = Date.UTC(2026, 1, 20, 8);
    expect(wholeDaysBetween(lastSeen, Date.UTC(2026, 2, 27, 8))).toBe(35);
    expect(wholeDaysBetween(lastSeen, Date.UTC(2026, 2, 27, 7, 59))).toBe(34);
    expect(wholeDaysBetween(Date.UTC(2026, 0, 2), Date.UTC(2026, 0, 1))).toBe(-1);
  });
});

describe('localDayName', () => {
  it('names the local day in fixed English, with the year when asked', () => {
    expect(localDayName(Date.UTC(2026, 10, 9, 10, 0))).toBe('Monday 9 November');
    expect(localDayName(Date.UTC(2026, 10, 9, 10, 0), UTC, true)).toBe('Monday 9 November 2026');
  });

  it('follows the offset at each instant, so summer and winter time both land on the right day', () => {
    const cyprus = (millis: number) => (millis < Date.UTC(2026, 9, 25, 1) ? 180 : 120);
    expect(localDayName(Date.UTC(2026, 9, 24, 21, 30), cyprus)).toBe('Sunday 25 October');
    expect(localDayName(Date.UTC(2026, 10, 8, 22, 30), cyprus)).toBe('Monday 9 November');
    expect(localDayName(Date.UTC(2026, 10, 8, 21, 30), cyprus)).toBe('Sunday 8 November');
  });
});
