import { APPLE_PAY_LINES, setupSteps, visitStage, type SetupInput } from './steps';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-10T12:00:00Z');

const off = { authorization: 'notDetermined', precise: false, enabled: false, lastVisitAt: null };
const on = { authorization: 'always', precise: true, enabled: true, lastVisitAt: NOW - DAY };
const coral = { merchant: 'Coral - Ps54', amountMinor: 2000, currency: 'EUR', atMillis: NOW - DAY };

const input = (change: { applePay?: Partial<SetupInput['applePay']>; visits?: Partial<SetupInput['visits']>; notifications?: Partial<SetupInput['notifications']> } = {}): SetupInput => ({
  now: NOW,
  applePay: { purchaseTimes: [], firstPurchase: null, unread: [], quietDismissedAt: null, shortcutLink: false, ...change.applePay },
  visits: { ...off, ...change.visits },
  notifications: { authorization: 'notDetermined', enabled: false, ...change.notifications },
});

describe('setup steps', () => {
  it('starts with nothing working, and opens at Apple Pay', () => {
    const steps = setupSteps(input());
    expect(steps).toMatchObject({ working: 0, total: 2, complete: false, firstNotWorking: 'applePay' });
    expect(steps.applePay).toMatchObject({ state: 'notYet', reason: 'NO_PURCHASE', line: APPLE_PAY_LINES.NO_PURCHASE, fix: 'OPEN_SHORTCUTS' });
    expect(steps.visits).toMatchObject({ state: 'notYet', stage: 'start', fix: 'ASK_LOCATION' });
    expect(steps.notifications).toMatchObject({ state: 'notYet', fix: 'ASK_NOTIFICATIONS' });
  });

  describe('Apple Pay', () => {
    it('offers the ready-made shortcut when its link is set', () => {
      expect(setupSteps(input({ applePay: { shortcutLink: true } })).applePay.fix).toBe('ADD_SHORTCUT');
    });

    it('is working only once a purchase was recorded, with the purchase that proved it (W6)', () => {
      const steps = setupSteps(input({ applePay: { purchaseTimes: [coral.atMillis], firstPurchase: coral } }));
      expect(steps.applePay).toMatchObject({ state: 'working', reason: 'RECORDED', line: null, fix: null, firstPurchase: coral });
      expect(steps.working).toBe(1);
    });

    it('is not working when only unread purchases reached OX, naming the newest one’s reason and the fix', () => {
      const unread = [
        { receivedAt: NOW - DAY, reason: 'Place name missing or unclear', emptyFields: true },
        { receivedAt: NOW - 2 * DAY, reason: "Amount wasn't a plain price", emptyFields: false },
      ];
      const step = setupSteps(input({ applePay: { unread } })).applePay;
      expect(step).toMatchObject({ state: 'notWorking', reason: 'UNREAD', fix: 'OPEN_SHORTCUTS' });
      expect(step.line).toBe("A purchase reached OX, but OX couldn't read it: place name missing or unclear. In the OX action, set Merchant and Amount to Shortcut Input.");
      const other = setupSteps(input({ applePay: { unread: [unread[1]!] } })).applePay;
      expect(other.line).toBe("A purchase reached OX, but OX couldn't read it: amount wasn't a plain price.");
    });

    it('stays working when a recorded purchase and an unread one both exist', () => {
      const step = setupSteps(input({ applePay: { purchaseTimes: [NOW - DAY], firstPurchase: coral, unread: [{ receivedAt: NOW, reason: 'x', emptyFields: true }] } })).applePay;
      expect(step.state).toBe('working');
    });

    it('is not working once gone quiet, with I haven’t paid, until dismissed (W10)', () => {
      const quiet = input({ applePay: { purchaseTimes: [NOW - 20 * DAY, NOW - 16 * DAY], firstPurchase: coral } });
      const steps = setupSteps(quiet);
      expect(steps.applePay).toMatchObject({ state: 'notWorking', reason: 'QUIET', fix: 'OPEN_SHORTCUTS', canDismiss: true, quiet: { days: 16 } });
      expect(steps.applePay.line).toBe("No purchase has reached OX in 16 days. If you've paid with Apple Pay since, check the OX automation in Shortcuts.");
      expect(steps.complete).toBe(false);
      const dismissed = setupSteps({ ...quiet, applePay: { ...quiet.applePay, quietDismissedAt: NOW - DAY } });
      expect(dismissed.applePay.state).toBe('working');
    });
  });

  describe('visits', () => {
    it('reads the visit sheet’s stages', () => {
      expect(visitStage(off)).toBe('start');
      expect(visitStage({ ...off, authorization: 'whenInUse' })).toBe('needsAlways');
      expect(visitStage({ ...off, authorization: 'always' })).toBe('needsPrecise');
      expect(visitStage({ ...off, authorization: 'denied' })).toBe('blocked');
      expect(visitStage({ ...off, authorization: 'restricted' })).toBe('blocked');
      expect(visitStage({ ...off, authorization: 'always', precise: true })).toBe('ready');
      expect(visitStage(on)).toBe('recording');
    });

    it('names each stage’s state and its one fix', () => {
      const at = (visits: Partial<SetupInput['visits']>) => setupSteps(input({ visits })).visits;
      expect(at({ authorization: 'whenInUse' })).toMatchObject({ state: 'notWorking', fix: 'ASK_ALWAYS' });
      expect(at({ authorization: 'always' })).toMatchObject({ state: 'notWorking', fix: 'OPEN_SETTINGS' });
      expect(at({ authorization: 'denied' })).toMatchObject({ state: 'notWorking', fix: 'OPEN_SETTINGS' });
      expect(at({ authorization: 'always', precise: true })).toMatchObject({ state: 'notYet', fix: 'START_RECORDING', line: 'Location is set up.' });
      expect(at(on)).toMatchObject({ state: 'working', fix: null, line: null, lastVisitAt: NOW - DAY });
      // Turned on, then Precise Location was taken away in Settings.
      expect(at({ ...on, precise: false })).toMatchObject({ state: 'notWorking', stage: 'needsPrecise' });
    });
  });

  describe('notifications', () => {
    it('works only when iOS allows them and OX’s switch is on, and never counts toward the goal (W5)', () => {
      const at = (notifications: Partial<SetupInput['notifications']>) => setupSteps(input({ notifications })).notifications;
      expect(at({ authorization: 'authorized', enabled: true }).state).toBe('working');
      expect(at({ authorization: 'authorized', enabled: false })).toMatchObject({ state: 'notYet', fix: 'ASK_NOTIFICATIONS' });
      expect(at({ authorization: 'denied' })).toMatchObject({ state: 'notWorking', fix: 'OPEN_SETTINGS', line: 'Notifications are off for OX in Settings.' });
      expect(at({ authorization: null })).toMatchObject({ state: 'notYet' });
    });
  });

  it('is complete when Apple Pay and visits work, and opens at the first step not working', () => {
    const ready = input({ applePay: { purchaseTimes: [NOW - DAY], firstPurchase: coral }, visits: on });
    expect(setupSteps(ready)).toMatchObject({ working: 2, complete: true, firstNotWorking: 'notifications' });
    expect(setupSteps({ ...ready, notifications: { authorization: 'authorized', enabled: true } }).firstNotWorking).toBe('done');
    expect(setupSteps({ ...ready, visits: off }).firstNotWorking).toBe('visits');
  });
});
