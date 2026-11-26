import { isBlank } from './campaigns/model';
import { MAX_REPLY_BODY, MAX_REPLY_TITLE } from './payloads';

/**
 * Content rules for offers (decision P6, product spec FR-12). Hard errors block sending; warnings
 * flag wording that implies the merchant knows something about the customer it must not know.
 */

export type OfferCheck = Readonly<{ errors: readonly string[]; warnings: readonly string[] }>;

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|cy|eu|app|shop|store|co)\b/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /(?:\+|00)?\d[\d\s().-]{6,}\d/;
const IMPLIED_KNOWLEDGE = /\b(?:your last (?:visit|purchase|order)|you (?:bought|spent|visited|ordered)|since you (?:last|were)|we noticed|we saw)\b/i;

export function checkOffer(title: string, body: string, validUntil: string | null, now: Date): OfferCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (isBlank(title)) errors.push('Add a title.');
  if (title.length > MAX_REPLY_TITLE) errors.push(`Keep the title to ${MAX_REPLY_TITLE} characters.`);
  if (isBlank(body)) errors.push('Add a message.');
  if (body.length > MAX_REPLY_BODY) errors.push(`Keep the message to ${MAX_REPLY_BODY} characters.`);
  const text = `${title}\n${body}`;
  if (LINK.test(text)) errors.push('Remove links. Offers can’t contain web addresses.');
  if (EMAIL.test(text)) errors.push('Remove email addresses. Customers reply through OX, not by email.');
  if (PHONE.test(text)) errors.push('Remove phone numbers. Customers reply through OX.');
  if (validUntil !== null) {
    const until = Date.parse(validUntil);
    if (Number.isNaN(until)) errors.push('Choose a valid end date.');
    else if (until <= now.getTime()) errors.push('The end date must be in the future.');
    else if (until - now.getTime() > 366 * 86_400_000) errors.push('Offers can run for at most a year.');
  }
  if (IMPLIED_KNOWLEDGE.test(text)) warnings.push('This wording suggests you know when or what the customer bought. You don’t, so it may confuse or worry them.');
  return { errors, warnings };
}
