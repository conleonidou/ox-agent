import { formatAmount } from '../presentation';

/**
 * The OX card's fixed day-one line (docs/welcome-setup-design.md, section 5 item 3, decision W11).
 * It takes the card ahead of the generic introduction while exactly one purchase is recorded and no
 * place is confirmed yet. Fixed text over records: the model never writes or rephrases it.
 */

export type FirstPurchaseInput = Readonly<{
  /** Live purchases recorded, Apple Pay and bank messages. */
  purchases: number;
  /** The one recorded purchase; null when there is none. */
  first: Readonly<{ merchant: string; amountMinor: number; currency: string }> | null;
  /** Places the person confirmed ("I shop here"). */
  confirmedPlaces: number;
  /** Purchases at one place before a routine can be learned (`MemoryProgress.routineAfter`). */
  routineAfter: number;
}>;

/** "Your first purchase reached OX: …", or null once a place is confirmed or a second purchase arrives. */
export function firstPurchaseLine(input: FirstPurchaseInput): string | null {
  const { purchases, first, confirmedPlaces, routineAfter } = input;
  if (purchases !== 1 || first === null || confirmedPlaces > 0) return null;
  return (
    `Your first purchase reached OX: ${first.merchant}, ${formatAmount(first.amountMinor, first.currency)}. ` +
    `Confirm the place below. I learn its routine after about ${routineAfter} purchases there.`
  );
}
