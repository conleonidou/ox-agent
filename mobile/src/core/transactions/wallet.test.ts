import { describeWalletReason, validateWalletPurchase, type WalletResult } from './wallet';

const AT = Date.parse('2026-11-01T10:00:00Z');
const check = (merchant: string, amount: string, at = AT): WalletResult => validateWalletPurchase({ merchant, amount, receivedAtMillis: at });
const purchase = (amountMinor: number, currency: string, descriptor = 'Coffee Lab') => ({
  kind: 'purchase',
  value: { descriptor, amountMinor, currency, occurredAtMillis: AT, confidence: 0.98 },
});

describe('Wallet purchase validator', () => {
  it.each([
    ['€4.20', 420, 'EUR'],
    ['4,20 €', 420, 'EUR'],
    ['4,20 €', 420, 'EUR'],
    ['4,20 €', 420, 'EUR'],
    ['EUR 1,234.56', 123456, 'EUR'],
    ['1.234,56 EUR', 123456, 'EUR'],
    ['£12', 1200, 'GBP'],
    ['usd 3.05', 305, 'USD'],
  ])('reads %s', (amount, minor, currency) => {
    expect(check('Coffee Lab', amount)).toEqual(purchase(minor, currency));
  });

  it('normalizes the merchant name without guessing', () => {
    expect(check('  Coffee  Lab ', '€4.20')).toEqual(purchase(420, 'EUR'));
  });

  it.each([
    ['$4.20', 'UNSUPPORTED_CURRENCY'],
    ['4.20', 'UNSUPPORTED_CURRENCY'],
    ['€4.20 EUR', 'UNSUPPORTED_CURRENCY'],
    ['CHF 4.20', 'UNSUPPORTED_CURRENCY'],
    ['€4.2', 'INVALID_AMOUNT'],
    ['€1,23,4.00', 'INVALID_AMOUNT'],
    ['€', 'INVALID_AMOUNT'],
    ['-€4.20', 'NOT_A_PURCHASE'],
    ['€4.20-', 'NOT_A_PURCHASE'],
    ['(€4.20)', 'NOT_A_PURCHASE'],
    ['€0.00', 'NOT_A_PURCHASE'],
  ])('leaves %s unresolved (%s)', (amount, reason) => {
    expect(check('Coffee Lab', amount)).toEqual({ kind: 'unresolved', reason });
  });

  it.each([['X'], ['1234'], [''], ['a'.repeat(161)]])('rejects merchant %j', (merchant) => {
    expect(check(merchant, '€4.20')).toEqual({ kind: 'unresolved', reason: 'AMBIGUOUS_MERCHANT' });
  });

  it('rejects oversized fields and invalid times', () => {
    expect(check('a'.repeat(257), '€4.20')).toEqual({ kind: 'unresolved', reason: 'INPUT_TOO_LONG' });
    expect(check('Coffee Lab', '€4.20', Number.NaN)).toEqual({ kind: 'unresolved', reason: 'INVALID_TIMESTAMP' });
  });

  it('explains why a purchase could not be read', () => {
    const result = check('Revolut', '10.00');
    expect(result).toEqual({ kind: 'unresolved', reason: 'UNSUPPORTED_CURRENCY' });
    if (result.kind === 'unresolved') expect(describeWalletReason(result.reason)).toMatch(/currency/);
  });
});
