import { fixedClock, wholeDaysBetween } from './time';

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
