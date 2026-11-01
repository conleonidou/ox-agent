import { MESSAGE_CONFIDENCE, validateMessagePurchase, type MessageProposal } from './message';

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
