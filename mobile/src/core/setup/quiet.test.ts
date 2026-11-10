import { applePayQuiet } from './quiet';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-10T12:00:00Z');

describe('Apple Pay gone quiet', () => {
  it('needs at least one recorded purchase', () => {
    expect(applePayQuiet([], [NOW - 30 * DAY], null, NOW)).toBeNull();
  });

  it('needs at least 14 days without a purchase', () => {
    expect(applePayQuiet([NOW - 13 * DAY], [], null, NOW)).toBeNull();
    expect(applePayQuiet([NOW - 14 * DAY], [], null, NOW)).toEqual({ lastAt: NOW - 14 * DAY, days: 14, longestGapMs: 0 });
  });

  it('needs the silence to be longer than twice the longest gap between purchases', () => {
    // A 10-day gap seen before: 20 days of silence isn't unusual yet, 21 is.
    const times = [NOW - 40 * DAY, NOW - 30 * DAY];
    expect(applePayQuiet(times, [], null, NOW - 10 * DAY)).toBeNull();
    expect(applePayQuiet(times, [], null, NOW - 9 * DAY - 1)).toMatchObject({ days: 20, longestGapMs: 10 * DAY });
    expect(applePayQuiet([...times].reverse(), [], null, NOW - 9 * DAY - 1)).toMatchObject({ days: 20 });
  });

  it('counts an unread purchase as reaching OX', () => {
    expect(applePayQuiet([NOW - 30 * DAY], [NOW - 2 * DAY], null, NOW)).toBeNull();
  });

  it('stays hidden after I haven’t paid until the next purchase reaches OX', () => {
    const times = [NOW - 30 * DAY];
    expect(applePayQuiet(times, [], NOW - 5 * DAY, NOW)).toBeNull();
    // A purchase after the dismissal, then quiet again: it shows again.
    expect(applePayQuiet([...times, NOW - 27 * DAY], [], NOW - 28 * DAY, NOW)).toMatchObject({ days: 27 });
  });
});
