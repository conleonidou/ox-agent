import { validateWalletPurchase, type WalletPurchase } from './wallet';

/**
 * Bank text messages (owner decision, 1 November 2026, guardrail 2): the on-device model reads the
 * message and proposes a purchase; it counts only after these deterministic checks, and is stored at
 * reduced confidence (a new place still waits for the user's confirmation). Without the model, or
 * when a check fails, the message stays unresolved.
 */

/** What the model read in one message. */
export type MessageProposal = Readonly<{ isPurchase: boolean; merchant: string; amount: string; currency: string }>;

export type MessageResult =
  | Readonly<{ kind: 'purchase'; value: WalletPurchase }>
  | Readonly<{ kind: 'unresolved'; reason: MessageReason }>;

export type MessageReason =
  | 'INPUT_TOO_LONG'
  | 'NOT_A_PURCHASE'
  | 'NO_PURCHASE_WORDING'
  | 'REFUND_OR_PENDING'
  | 'MERCHANT_NOT_IN_MESSAGE'
  | 'AMOUNT_NOT_IN_MESSAGE'
  | 'CURRENCY_NOT_IN_MESSAGE'
  | 'INVALID_PURCHASE';

/**
 * Reduced against Apple Pay's structured 0.98, yet above the engines' 0.8 event floor so a confirmed
 * place's message purchases count toward its routine.
 */
export const MESSAGE_CONFIDENCE = 0.85;
export const MAX_MESSAGE = 1000;

const PURCHASE_WORDING = /\b(purchase[ds]?|paid|payment|spent|spend|charged?|debit(?:ed)?|card transaction|transaction at|used (?:at|for))\b/i;
const NOT_COMPLETED =
  /\b(refund(?:ed)?|revers(?:al|ed)|pending|declined|failed|cancell?ed|authori[sz]ation hold|pre-?auth|credited|deposit(?:ed)?|received|incoming|transfer(?:red)?|one[- ]time|OTP|verification code|passcode)\b/i;
/** Accepted currencies and how a message may write them; "$" alone is too ambiguous to count. */
const CURRENCY_MARKS: Readonly<Record<string, readonly string[]>> = {
  EUR: ['EUR', '€'],
  GBP: ['GBP', '£'],
  USD: ['USD', 'US$'],
};

const collapse = (value: string) => value.normalize('NFKC').replace(/[\p{Z}\s]+/gu, ' ').trim();

export function validateMessagePurchase(message: string, proposal: MessageProposal, receivedAtMillis: number): MessageResult {
  if (message.length > MAX_MESSAGE) return unresolved('INPUT_TOO_LONG');
  const text = collapse(message);
  if (!proposal.isPurchase) return unresolved('NOT_A_PURCHASE');
  if (NOT_COMPLETED.test(text)) return unresolved('REFUND_OR_PENDING');
  if (!PURCHASE_WORDING.test(text)) return unresolved('NO_PURCHASE_WORDING');

  const lower = text.toLowerCase();
  const merchant = collapse(proposal.merchant);
  if (merchant.length < 2 || !lower.includes(merchant.toLowerCase())) return unresolved('MERCHANT_NOT_IN_MESSAGE');
  const amount = collapse(proposal.amount).replace(/ /g, '');
  const swapped = amount.replace(/[.,]/g, (c) => (c === '.' ? ',' : '.'));
  if (!/\d/.test(amount) || !(text.includes(amount) || text.includes(swapped))) return unresolved('AMOUNT_NOT_IN_MESSAGE');
  const currency = collapse(proposal.currency).toUpperCase();
  const marks = CURRENCY_MARKS[currency];
  if (marks === undefined || !marks.some((m) => text.includes(m) || lower.includes(m.toLowerCase()))) return unresolved('CURRENCY_NOT_IN_MESSAGE');

  // The amount itself is parsed by the same rules as Apple Pay amounts.
  const parsed = validateWalletPurchase({ merchant, amount: `${currency}${amount}`, receivedAtMillis });
  if (parsed.kind !== 'purchase') return unresolved('INVALID_PURCHASE');
  return { kind: 'purchase', value: { ...parsed.value, confidence: MESSAGE_CONFIDENCE } };
}

const unresolved = (reason: MessageReason): MessageResult => ({ kind: 'unresolved', reason });

const NOT_A_PURCHASE: MessageProposal = { isPurchase: false, merchant: '', amount: '', currency: '' };

/** An amount with its currency written before or after it: "EUR 12.40", "€4.20", "3,20 €", "US$ 9.99". */
const MONEY = /(EUR|GBP|USD|US\$|€|£)\s?(\d[\d.,]*\d|\d)|(\d[\d.,]*\d|\d)\s?(EUR|GBP|USD|€|£)/g;
const CODE: Readonly<Record<string, string>> = { EUR: 'EUR', '€': 'EUR', GBP: 'GBP', '£': 'GBP', USD: 'USD', US$: 'USD' };
/** A balance or a limit just before an amount is not what was paid. */
const NOT_PAID = /\b(balance|limit|available)\b[^.\d]{0,20}$/i;

/**
 * The amount and currency of a bank message, by fixed rules (docs/ox-model-design.md, section 3):
 * the one amount written next to a currency, leaving out balances and limits. Null when there is none
 * or more than one, so the message stays unread (guardrail 7).
 */
export function readMoney(message: string): { amount: string; currency: string } | null {
  const text = collapse(message);
  const found = new Map<string, { amount: string; currency: string }>();
  for (const m of text.matchAll(MONEY)) {
    if (NOT_PAID.test(text.slice(0, m.index))) continue;
    const amount = (m[2] ?? m[3])!;
    const currency = CODE[(m[1] ?? m[4])!]!;
    found.set(`${currency} ${amount}`, { amount, currency });
  }
  return found.size === 1 ? [...found.values()][0]! : null;
}

/**
 * A proposal from the OX model's one-line reply, the merchant's name or "none", and the amount and
 * currency read by readMoney. The first non-empty line counts; quotes, backticks and a final full stop
 * are dropped. Null when the reply or the money can't be read. It still has to pass
 * validateMessagePurchase.
 */
export function proposalFromMerchant(message: string, reply: string | null): MessageProposal | null {
  if (reply === null) return null;
  const merchant = reply
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s`"'*]+|[\s`"'*.]+$/g, ''))
    .find((l) => l.length > 0);
  if (merchant === undefined) return null;
  if (/^none$/i.test(merchant)) return NOT_A_PURCHASE;
  const money = readMoney(message);
  return money === null ? null : { isPurchase: true, merchant, ...money };
}
