import { MESSAGE_CONFIDENCE, proposalFromMerchant, readMoney, validateMessagePurchase, type MessageProposal } from './message';

const AT = Date.parse('2026-11-01T09:00:00Z');
const propose = (merchant: string, amount: string, currency: string, isPurchase = true): MessageProposal => ({
  isPurchase,
  merchant,
  amount,
  currency,
});

describe('validateMessagePurchase', () => {
  it('accepts a purchase whose every value appears in the message, at reduced confidence', () => {
    const text = 'Bank of Cyprus: Card ending 1234 used for EUR 4,20 at Coffee Lab on 01/11.';
    expect(validateMessagePurchase(text, propose('Coffee Lab', '4,20', 'EUR'), AT)).toEqual({
      kind: 'purchase',
      value: { descriptor: 'Coffee Lab', amountMinor: 420, currency: 'EUR', occurredAtMillis: AT, confidence: MESSAGE_CONFIDENCE },
    });
    expect(validateMessagePurchase('You spent £12.50 at Corner Shop.', propose('Corner Shop', '12.50', 'GBP'), AT).kind).toBe('purchase');
  });

  it.each([
    ['the model says it is not a purchase', 'You spent €4.20 at Coffee Lab.', propose('Coffee Lab', '4.20', 'EUR', false), 'NOT_A_PURCHASE'],
    ['the merchant is not in the message', 'You spent €4.20 at Coffee Lab.', propose('Coffee Lab Annex', '4.20', 'EUR'), 'MERCHANT_NOT_IN_MESSAGE'],
    ['the amount is not in the message', 'You spent €4.20 at Coffee Lab.', propose('Coffee Lab', '42.00', 'EUR'), 'AMOUNT_NOT_IN_MESSAGE'],
    ['the currency is not in the message', 'You spent €4.20 at Coffee Lab.', propose('Coffee Lab', '4.20', 'GBP'), 'CURRENCY_NOT_IN_MESSAGE'],
    ['"$" alone is ambiguous', 'You spent $4.20 at Coffee Lab.', propose('Coffee Lab', '4.20', 'USD'), 'CURRENCY_NOT_IN_MESSAGE'],
    ['a refund', 'Refund of €4.20 from Coffee Lab to your card.', propose('Coffee Lab', '4.20', 'EUR'), 'REFUND_OR_PENDING'],
    ['a pending payment', 'Pending payment of €4.20 at Coffee Lab.', propose('Coffee Lab', '4.20', 'EUR'), 'REFUND_OR_PENDING'],
    ['a one-time code', 'Your one-time code for €4.20 at Coffee Lab is 482913.', propose('Coffee Lab', '4.20', 'EUR'), 'REFUND_OR_PENDING'],
    ['no purchase wording', 'Coffee Lab €4.20', propose('Coffee Lab', '4.20', 'EUR'), 'NO_PURCHASE_WORDING'],
    ['an unparseable amount', 'You spent €4.2.0 at Coffee Lab.', propose('Coffee Lab', '4.2.0', 'EUR'), 'INVALID_PURCHASE'],
    ['an over-long message', `You spent €4.20 at Coffee Lab. ${'x'.repeat(1000)}`, propose('Coffee Lab', '4.20', 'EUR'), 'INPUT_TOO_LONG'],
  ])('leaves the message unresolved when %s', (_, text, proposal, reason) => {
    expect(validateMessagePurchase(text, proposal, AT)).toEqual({ kind: 'unresolved', reason });
  });
});

describe('readMoney', () => {
  it('reads the one amount next to a currency, before or after it', () => {
    expect(readMoney('purchase of EUR 12.40 at ALPHAMEGA')).toEqual({ amount: '12.40', currency: 'EUR' });
    expect(readMoney('You paid €4.20 at Coffee Lab')).toEqual({ amount: '4.20', currency: 'EUR' });
    expect(readMoney('Purchased: 3,20 € at CAFE NERO')).toEqual({ amount: '3,20', currency: 'EUR' });
    expect(readMoney('Paid US$ 9.99 to SPOTIFY')).toEqual({ amount: '9.99', currency: 'USD' });
    expect(readMoney('Card 3310 used at METRO PHARMACY for USD 14.25.')).toEqual({ amount: '14.25', currency: 'USD' });
  });

  it('leaves out balances and limits', () => {
    expect(readMoney('Spent £42.10 at Waitrose. Available balance £812.30.')).toEqual({ amount: '42.10', currency: 'GBP' });
  });

  it('is null with no amount, a bare dollar sign, or two amounts', () => {
    expect(readMoney('Your one-time code is 482913.')).toBeNull();
    expect(readMoney('Paid $5.00 at a shop')).toBeNull();
    expect(readMoney('Paid EUR 5.00 and EUR 7.00')).toBeNull();
  });
});

describe('proposalFromMerchant', () => {
  const text = 'You paid €4.20 at Coffee Lab with your debit card.';

  it('combines the named merchant with the money read by rules', () => {
    expect(proposalFromMerchant(text, '"Coffee Lab."')).toEqual({ isPurchase: true, merchant: 'Coffee Lab', amount: '4.20', currency: 'EUR' });
    expect(validateMessagePurchase(text, proposalFromMerchant(text, 'Coffee Lab')!, 0).kind).toBe('purchase');
  });

  it('reads "none" as not a purchase', () => {
    expect(proposalFromMerchant(text, 'none')).toEqual({ isPurchase: false, merchant: '', amount: '', currency: '' });
  });

  it('leaves the message unread without a reply or readable money', () => {
    expect(proposalFromMerchant(text, null)).toBeNull();
    expect(proposalFromMerchant(text, '  ')).toBeNull();
    expect(proposalFromMerchant('Paid at Coffee Lab', 'Coffee Lab')).toBeNull();
  });

  it('still has to pass validation', () => {
    expect(validateMessagePurchase(text, proposalFromMerchant(text, 'Starbucks')!, 0)).toEqual({ kind: 'unresolved', reason: 'MERCHANT_NOT_IN_MESSAGE' });
  });
});
