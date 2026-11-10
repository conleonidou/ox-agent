import { firstPurchaseLine } from './first-purchase';
import { showWelcome } from './welcome';

const coral = { merchant: 'Coral - Ps54', amountMinor: 2000, currency: 'EUR' };
const base = { purchases: 1, first: coral, confirmedPlaces: 0, routineAfter: 4 };

describe('first-purchase line (W11)', () => {
  it('says what just happened in fixed words', () => {
    expect(firstPurchaseLine(base)).toBe(
      'Your first purchase reached OX: Coral - Ps54, EUR 20.00. Confirm the place below. I learn its routine after about 4 purchases there.',
    );
  });

  it('goes once a place is confirmed or a second purchase arrives, and needs a purchase', () => {
    expect(firstPurchaseLine({ ...base, confirmedPlaces: 1 })).toBeNull();
    expect(firstPurchaseLine({ ...base, purchases: 2 })).toBeNull();
    expect(firstPurchaseLine({ ...base, purchases: 0, first: null })).toBeNull();
  });
});

describe('show welcome (7.1)', () => {
  const empty = { doneAt: null, purchases: 0, unreadPurchases: 0, visitsEverOn: false };

  it('shows only while the flag is absent and memory is empty', () => {
    expect(showWelcome(empty)).toBe(true);
    expect(showWelcome({ ...empty, doneAt: 1 })).toBe(false);
    expect(showWelcome({ ...empty, purchases: 1 })).toBe(false);
    expect(showWelcome({ ...empty, unreadPurchases: 1 })).toBe(false);
    expect(showWelcome({ ...empty, visitsEverOn: true })).toBe(false);
  });
});
