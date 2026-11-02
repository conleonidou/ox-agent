/**
 * The home screen's "Set up OX" checklist. OX cannot see whether the Shortcuts automation exists, so
 * Apple Pay counts as set up once a purchase has reached OX (recorded or not readable); visits count
 * once recording is on with the permissions it needs.
 */

export type StepState = 'todo' | 'done' | 'needsAttention';

export type SetupInput = Readonly<{
  /** Purchases recorded from Apple Pay or bank messages. */
  purchases: number;
  /** Apple Pay purchases that reached OX but could not be read. */
  unreadPurchases: number;
  visits: Readonly<{ authorization: string; precise: boolean; enabled: boolean }>;
}>;

export type SetupSteps = Readonly<{ applePay: StepState; visits: StepState; done: number; total: number; complete: boolean }>;

export function setupSteps(input: SetupInput): SetupSteps {
  const applePay: StepState = input.purchases > 0 || input.unreadPurchases > 0 ? 'done' : 'todo';
  const { authorization, precise, enabled } = input.visits;
  const allowed = authorization === 'always' && precise;
  // Turned on, then a permission was taken away in Settings: recording has stopped.
  const visits: StepState = enabled && allowed ? 'done' : enabled ? 'needsAttention' : 'todo';
  const done = [applePay, visits].filter((s) => s === 'done').length;
  return { applePay, visits, done, total: 2, complete: done === 2 };
}
