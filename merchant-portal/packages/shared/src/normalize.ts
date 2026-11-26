// Copied from ox-agent mobile/src/core/merchants/normalize.ts at 4a63ea9 (non-null assertions added for strict index access).
/**
 * Merchant descriptor normalization, ported from the Kotlin reference (MerchantNormalizer). The JVM
 * semantics are reproduced exactly:
 * - Java's regex `\s` is ASCII-only: [ \t\n\x0B\f\r];
 * - Kotlin's trim() removes Character.isWhitespace or isSpaceChar: \p{Z} plus \t\n\x0B\f\r\x1C-\x1F;
 * - Java's `$` also matches before a final line terminator (\n, \r\n, \r, \u0085,  ,  ).
 */

const JAVA_SPACE = '[ \\t\\n\\x0B\\f\\r]';
const SPACE_RUNS = /[\p{Z}\t\n\x0B\f\r]+/gu;
const KOTLIN_WHITESPACE = /[\p{Z}\t\n\x0B\f\r\x1C-\x1F]/u;
const PAYMENT_PREFIX = new RegExp(`^(?:PAYPAL|SQ)${JAVA_SPACE}*\\*${JAVA_SPACE}*`, 'u');
const TERMINAL_SUFFIX = new RegExp(
  `${JAVA_SPACE}+(?:TERM(?:INAL)?|STORE)${JAVA_SPACE}*#${JAVA_SPACE}*[A-Z0-9-]+(?=(?:\\r\\n|[\\n\\r\\u0085\\u2028\\u2029])?$)`,
  'u',
);
const NON_ALPHANUMERIC = /[^\p{L}\p{N}]+/gu;

export const MAX_DESCRIPTOR_LENGTH = 512;

/** Kotlin String.trim(): strips leading and trailing chars where Char.isWhitespace() is true. */
export function kotlinTrim(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && KOTLIN_WHITESPACE.test(value[start]!)) start++;
  while (end > start && KOTLIN_WHITESPACE.test(value[end - 1]!)) end--;
  return value.slice(start, end);
}

export function normalizeMerchant(raw: string): string {
  if (raw.length > MAX_DESCRIPTOR_LENGTH) throw new RangeError('Descriptor too long');
  let s = raw.normalize('NFKC').toUpperCase();
  s = kotlinTrim(s.replace(SPACE_RUNS, ' '));
  s = s.replace(PAYMENT_PREFIX, '').replace(TERMINAL_SUFFIX, '');
  return kotlinTrim(s.replace(NON_ALPHANUMERIC, ' '));
}
