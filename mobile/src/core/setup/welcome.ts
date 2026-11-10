/**
 * When the welcome pages show (docs/welcome-setup-design.md, section 7.1, decision W3): at launch,
 * only while the welcome-done flag is absent and personal memory is empty, so people already using
 * OX never see it after an update. The flag is set on Set Up OX or Skip, whichever comes first.
 */

export type WelcomeInput = Readonly<{
  /** The welcome-done timestamp (epoch ms), or null while it was never set. */
  doneAt: number | null;
  /** Live purchases recorded, Apple Pay and bank messages. */
  purchases: number;
  /** Apple Pay purchases in the inbox that OX could not read. */
  unreadPurchases: number;
  /** Visit recording was ever turned on: on now, a recorded on-period, or a stored visit. */
  visitsEverOn: boolean;
}>;

export function showWelcome(input: WelcomeInput): boolean {
  return input.doneAt === null && input.purchases === 0 && input.unreadPurchases === 0 && !input.visitsEverOn;
}
