import { applePayQuiet, type ApplePayQuiet } from './quiet';

/**
 * The guided setup's steps and the home "Set up OX" card (docs/welcome-setup-design.md, section 4).
 * Every state is computed from records on the iPhone each time it is read, and never stored.
 *
 * OX cannot see whether the Shortcuts automation exists, so the only proof that Apple Pay works is
 * a purchase recorded from it (W6): an unread purchase reached OX but proves the fields are wrong,
 * and after a long, unusual gap OX says only that nothing has arrived (W10). Visits work while
 * recording is on with Always and Precise Location. Notifications are offered but don't count
 * toward the goal (W5): "OX is ready when Apple Pay and visits are working."
 */

/** Working, Not working yet, or Not working (section 4.1). */
export type StepState = 'working' | 'notYet' | 'notWorking';

/**
 * The one fix a step names (sections 4.3–4.5):
 * - `ADD_SHORTCUT`: open the ready-made iCloud shortcut link (only when one is set).
 * - `OPEN_SHORTCUTS`: open the Shortcuts app (`shortcuts://`).
 * - `ASK_LOCATION`: Continue; asks iOS for When In Use, then Always.
 * - `ASK_ALWAYS`: Continue; asks iOS for Always.
 * - `START_RECORDING`: Continue; turns visit recording on.
 * - `ASK_NOTIFICATIONS`: Continue; `setNotifications(true)`.
 * - `OPEN_SETTINGS`: open OX's page in Settings.
 */
export type SetupFix = 'ADD_SHORTCUT' | 'OPEN_SHORTCUTS' | 'ASK_LOCATION' | 'ASK_ALWAYS' | 'START_RECORDING' | 'ASK_NOTIFICATIONS' | 'OPEN_SETTINGS';

/** Where visit recording stands, as the visit sheet's `stepOf` reads it (section 4.4). */
export type VisitStage = 'start' | 'needsAlways' | 'needsPrecise' | 'blocked' | 'ready' | 'recording';

export type VisitPermissions = Readonly<{ authorization: string; precise: boolean; enabled: boolean }>;

export type ApplePayInput = Readonly<{
  /** When each live Apple Pay purchase was recorded (epoch ms), in any order. Bank messages don't count. */
  purchaseTimes: readonly number[];
  /** The oldest live Apple Pay purchase, for the Working line; null when there is none. */
  firstPurchase: Readonly<{ merchant: string; amountMinor: number; currency: string; atMillis: number }> | null;
  /** Apple Pay purchases in the inbox that OX could not read, newest first. */
  unread: readonly Readonly<{ receivedAt: number; reason: string; emptyFields: boolean }>[];
  /** When the person last tapped "I haven't paid" (epoch ms), or null. */
  quietDismissedAt: number | null;
  /** Whether a ready-made iCloud shortcut link is set (`SHORTCUT_LINK`). */
  shortcutLink: boolean;
}>;

export type NotificationsInput = Readonly<{
  /** iOS's answer; null while it hasn't been read yet. */
  authorization: string | null;
  /** OX's own switch: notifications were turned on (`OxNotifications.enabledSince() !== null`). */
  enabled: boolean;
}>;

export type SetupInput = Readonly<{
  now: number;
  applePay: ApplePayInput;
  visits: VisitPermissions & Readonly<{ lastVisitAt: number | null }>;
  notifications: NotificationsInput;
}>;

/**
 * Apple Pay's state. `reason` says which row of section 4.3 applies; `line` is the fixed text for
 * the rows without a time (the Working row shows `firstPurchase` with its time, formatted by the
 * screen). `quiet` is set while the gone-quiet row applies; `canDismiss` offers "I haven't paid".
 */
export type ApplePayStep = Readonly<{
  state: StepState;
  reason: 'NO_PURCHASE' | 'UNREAD' | 'RECORDED' | 'QUIET';
  line: string | null;
  fix: SetupFix | null;
  firstPurchase: ApplePayInput['firstPurchase'];
  quiet: ApplePayQuiet | null;
  canDismiss: boolean;
}>;

export type VisitsStep = Readonly<{
  state: StepState;
  stage: VisitStage;
  /** Fixed text; null for `recording`, whose line names `lastVisitAt` (or "No stop recorded yet"). */
  line: string | null;
  fix: SetupFix | null;
  lastVisitAt: number | null;
}>;

export type NotificationsStep = Readonly<{ state: StepState; line: string | null; fix: SetupFix | null }>;

export type SetupStepName = 'applePay' | 'visits' | 'notifications';

export type SetupSteps = Readonly<{
  applePay: ApplePayStep;
  visits: VisitsStep;
  notifications: NotificationsStep;
  /** Goal steps working (Apple Pay and visits), out of `total`. */
  working: number;
  total: 2;
  /** Both goal steps work: "OX is ready". */
  complete: boolean;
  /** Where the guided setup opens (W9): the first step not working, or 'done' when all three are. */
  firstNotWorking: SetupStepName | 'done';
}>;

export const APPLE_PAY_LINES = {
  NO_PURCHASE: 'Pay once with Apple Pay to check it works. Any small purchase will do.',
  EMPTY_FIELDS: 'In the OX action, set Merchant and Amount to Shortcut Input.',
  unread: (reason: string) => `A purchase reached OX, but OX couldn't read it: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`,
  quiet: (days: number) => `No purchase has reached OX in ${days} days. If you've paid with Apple Pay since, check the OX automation in Shortcuts.`,
} as const;

export const VISIT_LINES: Readonly<Record<Exclude<VisitStage, 'recording'>, string>> = {
  start: 'iOS asks twice. Choose Always the second time.',
  needsAlways: "OX needs Always. Without it, iOS can't report visits.",
  needsPrecise: 'Turn on Precise Location. Without it, visits are too rough to tell shops apart.',
  blocked: 'Location is off for OX. Settings › Location › Always, with Precise Location.',
  ready: 'Location is set up.',
};

export const NOTIFICATIONS_DENIED_LINE = 'Notifications are off for OX in Settings.';

/** The visit sheet's `stepOf` (docs/visits-design.md, 5.1). */
export function visitStage(s: VisitPermissions): VisitStage {
  if (s.authorization === 'denied' || s.authorization === 'restricted') return 'blocked';
  if (s.authorization === 'notDetermined') return 'start';
  if (s.authorization === 'whenInUse') return 'needsAlways';
  if (!s.precise) return 'needsPrecise';
  return s.enabled ? 'recording' : 'ready';
}

export function applePayStep(input: ApplePayInput, now: number): ApplePayStep {
  const { firstPurchase, unread, shortcutLink } = input;
  const base = { firstPurchase, quiet: null, canDismiss: false };
  if (input.purchaseTimes.length === 0) {
    const newest = unread[0];
    if (newest === undefined) {
      return { ...base, state: 'notYet', reason: 'NO_PURCHASE', line: APPLE_PAY_LINES.NO_PURCHASE, fix: shortcutLink ? 'ADD_SHORTCUT' : 'OPEN_SHORTCUTS' };
    }
    const line = newest.emptyFields ? `${APPLE_PAY_LINES.unread(newest.reason)} ${APPLE_PAY_LINES.EMPTY_FIELDS}` : APPLE_PAY_LINES.unread(newest.reason);
    return { ...base, state: 'notWorking', reason: 'UNREAD', line, fix: 'OPEN_SHORTCUTS' };
  }
  // An unread purchase also reached OX: the automation ran then, even if its fields were wrong.
  const quiet = applePayQuiet([...input.purchaseTimes], unread.map((u) => u.receivedAt), input.quietDismissedAt, now);
  if (quiet !== null) {
    return { ...base, state: 'notWorking', reason: 'QUIET', line: APPLE_PAY_LINES.quiet(quiet.days), fix: 'OPEN_SHORTCUTS', quiet, canDismiss: true };
  }
  return { ...base, state: 'working', reason: 'RECORDED', line: null, fix: null };
}

export function visitsStep(input: SetupInput['visits']): VisitsStep {
  const stage = visitStage(input);
  const lastVisitAt = input.lastVisitAt;
  switch (stage) {
    case 'start':
      return { state: 'notYet', stage, line: VISIT_LINES.start, fix: 'ASK_LOCATION', lastVisitAt };
    case 'needsAlways':
      return { state: 'notWorking', stage, line: VISIT_LINES.needsAlways, fix: 'ASK_ALWAYS', lastVisitAt };
    case 'needsPrecise':
    case 'blocked':
      return { state: 'notWorking', stage, line: VISIT_LINES[stage], fix: 'OPEN_SETTINGS', lastVisitAt };
    case 'ready':
      // Turned on, then a permission was taken away and given back: still "ready" until switched on.
      return { state: 'notYet', stage, line: VISIT_LINES.ready, fix: 'START_RECORDING', lastVisitAt };
    case 'recording':
      return { state: 'working', stage, line: null, fix: null, lastVisitAt };
  }
}

export function notificationsStep(input: NotificationsInput): NotificationsStep {
  const { authorization, enabled } = input;
  if (authorization === 'denied') return { state: 'notWorking', line: NOTIFICATIONS_DENIED_LINE, fix: 'OPEN_SETTINGS' };
  const allowed = authorization === 'authorized' || authorization === 'provisional' || authorization === 'ephemeral';
  // Allowed by iOS but switched off in OX is "not yet": Continue turns OX's switch on.
  if (allowed && enabled) return { state: 'working', line: null, fix: null };
  return { state: 'notYet', line: null, fix: 'ASK_NOTIFICATIONS' };
}

export function setupSteps(input: SetupInput): SetupSteps {
  const applePay = applePayStep(input.applePay, input.now);
  const visits = visitsStep(input.visits);
  const notifications = notificationsStep(input.notifications);
  const working = [applePay, visits].filter((s) => s.state === 'working').length;
  const order: [SetupStepName, StepState][] = [
    ['applePay', applePay.state],
    ['visits', visits.state],
    ['notifications', notifications.state],
  ];
  const first = order.find(([, state]) => state !== 'working');
  return { applePay, visits, notifications, working, total: 2, complete: working === 2, firstNotWorking: first?.[0] ?? 'done' };
}
