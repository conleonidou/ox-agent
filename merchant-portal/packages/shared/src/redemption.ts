import { checkOffer } from './offers';

/**
 * Redemption codes (docs/api-contract-v2.md §6). A code such as `CL-7K2Q-9M3X` is made in the
 * merchant's browser, written into the sealed offer text and typed in at the counter. The prefix is
 * the business's initials (not secret); the 8-character random part is Crockford base32, 40 bits.
 * The portal API stores only an HMAC of the normalised code, never the code itself.
 */

export const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_RANDOM_CHARS = 8;
export const CODE_RANDOM_BITS = CODE_RANDOM_CHARS * 5;
/** Placeholder the browser puts where the code was, in the copy of the offer text the API keeps. */
export const CODE_PLACEHOLDER = '{code}';

/** Up to three initials from the business name, A–Z only (accents dropped). "Coffee Lab" → "CL". */
export function codePrefix(displayName: string): string {
  const words = displayName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .split(/[^A-Z]+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return 'OX';
  if (words.length === 1) return words[0]!.slice(0, 2).padEnd(2, 'X');
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('');
}

function randomPart(bytes: Uint8Array): string {
  // 5 bytes → 40 bits → 8 Crockford characters.
  let bits = 0n;
  for (const b of bytes.slice(0, 5)) bits = (bits << 8n) | BigInt(b);
  let out = '';
  for (let i = CODE_RANDOM_CHARS - 1; i >= 0; i--) out += CROCKFORD[Number((bits >> BigInt(i * 5)) & 31n)];
  return out;
}

const formatCode = (prefix: string, random: string) => `${prefix}-${random.slice(0, 4)}-${random.slice(4)}`;

/**
 * A new code for an offer. `random(n)` must be a cryptographic source (crypto.getRandomValues).
 * Codes that the offer checks would mistake for a phone number (long digit runs) are drawn again,
 * which costs far less than one bit of entropy.
 */
export function generateRedemptionCode(prefix: string, random: (n: number) => Uint8Array): string {
  if (!/^[A-Z]{1,4}$/.test(prefix)) throw new RangeError('The code prefix must be 1–4 letters A–Z.');
  for (;;) {
    const code = formatCode(prefix, randomPart(random(5)));
    if (checkOffer('Code', `Code ${code}`, null, new Date(0)).errors.length === 0) return code;
  }
}

/**
 * What staff typed, in canonical form `PREFIX-RANDOM8`, or null if it can't be a code. Case,
 * spaces and dashes don't matter; in the random part O reads as 0 and I or L as 1 (Crockford).
 */
export function normaliseRedemptionCode(input: string): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  const s = input.toUpperCase().replace(/[\s\-_.]/g, '');
  const m = /^([A-Z]{1,4})([0-9A-Z]{8})$/.exec(s);
  if (!m) return null;
  const random = m[2]!.replace(/O/g, '0').replace(/[IL]/g, '1');
  if ([...random].some((c) => !CROCKFORD.includes(c))) return null;
  return `${m[1]}-${random}`;
}

/** Display form of a normalised code: `CL-7K2Q-9M3X`. */
export function displayRedemptionCode(normalised: string): string {
  const [prefix, random] = normalised.split('-');
  return formatCode(prefix!, random!);
}
