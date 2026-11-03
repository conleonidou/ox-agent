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

/**
 * The OX model's one-line reply ("merchant | amount | currency", or "none") as a proposal, by fixed
 * rules. The first non-empty line counts; surrounding quotes and backticks are dropped. Anything else
 * is null, so the message stays unread. The result still has to pass validateMessagePurchase.
 */
export function parsePurchaseLine(reply: string | null): MessageProposal | null {
  if (reply === null) return null;
  const line = reply
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s`"'*]+|[\s`"'*.]+$/g, ''))
    .find((l) => l.length > 0);
  if (line === undefined) return null;
  if (/^none$/i.test(line)) return NOT_A_PURCHASE;
  const parts = line.split('|').map((p) => p.trim());
  if (parts.length !== 3 || parts.some((p) => p.length === 0)) return null;
  const [merchant, amount, currency] = parts as [string, string, string];
  return { isPurchase: true, merchant, amount, currency: currency.toUpperCase() };
}
