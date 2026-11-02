import { requireInstant } from '../model';

/**
 * Validator for purchases forwarded by the Shortcuts "Wallet transaction" automation
 * (`WALLET_SHORTCUT`). This replaces the Android notification grammar for Apple Pay: Shortcuts hands
 * over structured fields (merchant, amount, card), so nothing is parsed from free text. Anything
 * unusual stays unresolved instead of being coerced (guardrail 7).
 */

export type WalletInput = Readonly<{
  merchant: string;
  /** The Shortcuts amount as text, e.g. "€4.20", "4,20 €" or "EUR 1,234.56". */
  amount: string;
  receivedAtMillis: number;
}>;

export type WalletPurchase = Readonly<{
  descriptor: string;
  amountMinor: number;
  currency: string;
  occurredAtMillis: number;
  confidence: number;
}>;

export type WalletResult =
  | Readonly<{ kind: 'purchase'; value: WalletPurchase }>
  | Readonly<{ kind: 'unresolved'; reason: WalletReason }>;

export type WalletReason =
  | 'INVALID_TIMESTAMP'
  | 'INPUT_TOO_LONG'
  | 'AMBIGUOUS_MERCHANT'
  | 'UNSUPPORTED_CURRENCY'
  | 'INVALID_AMOUNT'
  | 'NOT_A_PURCHASE';

/** Structured fields from Apple Pay; the same extraction confidence as the Kotlin parser. */
export const WALLET_CONFIDENCE = 0.98;
const MAX_FIELD = 256;
const CURRENCIES = new Set(['EUR', 'USD', 'GBP']);
/** "$" is shared by many currencies, so only € and £ are accepted as symbols. */
const SYMBOLS: Readonly<Record<string, string>> = { '€': 'EUR', '£': 'GBP' };

const collapse = (value: string) => value.normalize('NFKC').replace(/[\p{Z}\s]+/gu, ' ').trim();

export function validateWalletPurchase(input: WalletInput): WalletResult {
  try {
    requireInstant(input.receivedAtMillis);
  } catch {
    return unresolved('INVALID_TIMESTAMP');
  }
  if (input.merchant.length > MAX_FIELD || input.amount.length > MAX_FIELD) return unresolved('INPUT_TOO_LONG');
  const descriptor = collapse(input.merchant);
  if (descriptor.length < 2 || descriptor.length > 160 || !/\p{L}/u.test(descriptor)) return unresolved('AMBIGUOUS_MERCHANT');

  const amount = collapse(input.amount).replace(/ /g, '');
  // A refund or reversal arrives as a negative amount; it is not a purchase.
  if (/^[-−]|[-−]$|\([^)]*\)/.test(amount)) return unresolved('NOT_A_PURCHASE');
  const parts = /^(?:([A-Za-z]{3}|[^\d.,A-Za-z])?)([\d.,]+)(?:([A-Za-z]{3}|[^\d.,A-Za-z])?)$/.exec(amount);
  if (parts === null) return unresolved('INVALID_AMOUNT');
  const [, before, number, after] = parts;
  if ((before === undefined) === (after === undefined)) return unresolved('UNSUPPORTED_CURRENCY');
  const unit = before ?? after!;
  const currency = SYMBOLS[unit] ?? unit.toUpperCase();
  if (!CURRENCIES.has(currency)) return unresolved('UNSUPPORTED_CURRENCY');
  const minor = minorUnits(number!);
  if (minor === null) return unresolved('INVALID_AMOUNT');
  // Zero-value card verifications are not purchases.
  if (minor === 0) return unresolved('NOT_A_PURCHASE');
  return {
    kind: 'purchase',
    value: { descriptor, amountMinor: minor, currency, occurredAtMillis: input.receivedAtMillis, confidence: WALLET_CONFIDENCE },
  };
}

/** The Kotlin parser's accepted formats: "4", "4.20", "4,20", "1,234.56" and "1.234,56". */
function minorUnits(value: string): number | null {
  let canonical: string;
  if (/^\d+(?:[.,]\d{2})?$/.test(value)) canonical = value.replace(',', '.');
  else if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d{2}$/.test(value)) canonical = value.replace(/,/g, '');
  else if (/^[1-9]\d{0,2}(?:\.\d{3})+,\d{2}$/.test(value)) canonical = value.replace(/\./g, '').replace(',', '.');
  else return null;
  const [whole, fraction = ''] = canonical.split('.');
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : null;
}

const unresolved = (reason: WalletReason): WalletResult => ({ kind: 'unresolved', reason });

/** Why a purchase could not be read, in words for the person who made it. */
export function describeWalletReason(reason: WalletReason): string {
  switch (reason) {
    case 'INVALID_TIMESTAMP':
      return 'Its time could not be read';
    case 'INPUT_TOO_LONG':
      return 'The details were too long';
    case 'AMBIGUOUS_MERCHANT':
      return 'The place name was missing or unclear';
    case 'UNSUPPORTED_CURRENCY':
      return 'The amount had no currency OX knows (€, £, EUR, GBP or USD)';
    case 'INVALID_AMOUNT':
      return 'The amount was not a plain price';
    case 'NOT_A_PURCHASE':
      return 'It looked like a refund or a card check, not a purchase';
  }
}
