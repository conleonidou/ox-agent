import { KIND_LABEL, type PlaceKind } from './kinds';

/**
 * What the person types about a place, read by fixed rules (docs/place-kinds-design.md, section
 * 4.1): "Private Kindergarten Kids is a kids school" names one place and says what kind it is, so
 * it is the person's own answer and is recorded like a tapped one. No model reads it.
 *
 * The words below are everyday English names for OX's own kinds, the vocabulary the person may
 * answer in. They are not a table of answers: no merchant, chain or place name is mapped to a kind
 * anywhere (decision U6), and OX never applies them to what a card or a shop is called, only to
 * what the person says a place is.
 */

/** A kind with a name of its own; `other` means "none of them" and has no words. */
export type NamedKind = Exclude<PlaceKind, 'other'>;

/** The reviewed words for each kind, English only. Each word belongs to exactly one kind. */
export const KIND_WORDS: Readonly<Record<NamedKind, readonly string[]>> = {
  fuel: ['petrol station', 'gas station', 'fuel station', 'filling station', 'service station', 'charging station'],
  supermarket: ['supermarket', 'grocery store', 'grocery shop', 'grocery', 'grocer', 'greengrocer', 'mini market', 'minimarket', 'convenience store', 'hypermarket'],
  pharmacy: ['pharmacy', 'chemist', 'chemists', 'drugstore', 'drug store'],
  cafe: ['café', 'coffee shop', 'coffeeshop', 'coffee house', 'coffee place', 'tea room'],
  bakery: ['bakery', 'baker', 'bakers', 'pastry shop', 'patisserie', 'cake shop'],
  restaurant: ['restaurant', 'taverna', 'tavern', 'takeaway', 'take away', 'diner', 'eatery', 'pizzeria', 'bistro', 'steakhouse', 'fast food place', 'fast food restaurant'],
  bar: ['bar', 'pub', 'wine bar', 'cocktail bar', 'nightclub'],
  clothing: ['clothes shop', 'clothes store', 'clothing shop', 'clothing store', 'shoe shop', 'shoe store', 'boutique', 'fashion store'],
  electronics: ['electronics shop', 'electronics store', 'phone shop', 'phone store', 'computer shop', 'computer store'],
  home: ['home goods shop', 'home goods store', 'homeware shop', 'furniture shop', 'furniture store', 'hardware shop', 'hardware store', 'diy store', 'garden centre', 'garden center'],
  health: ['health practice', 'doctor', 'doctors', 'doctor’s', 'gp', 'dentist', 'clinic', 'hospital', 'medical centre', 'medical center', 'optician', 'opticians', 'physiotherapist', 'physio'],
  beauty: ['beauty salon', 'salon', 'hair salon', 'hairdresser', 'hairdressers', 'barber', 'barbers', 'barber shop', 'barbershop', 'nail salon', 'spa'],
  sport: ['sports place', 'gym', 'fitness centre', 'fitness center', 'sports centre', 'sports center', 'sports club', 'sports shop', 'swimming pool', 'yoga studio', 'pilates studio'],
  transport: ['transport service', 'taxi', 'taxi company', 'bus', 'bus company', 'train', 'airline', 'ferry', 'metro', 'car rental', 'car hire'],
  parking: ['car park', 'parking', 'parking lot', 'parking garage', 'car parking', 'parking meter'],
  entertainment: ['entertainment venue', 'cinema', 'movie theater', 'movie theatre', 'theatre', 'theater', 'museum', 'arcade', 'bowling alley', 'concert hall', 'amusement park', 'zoo'],
  education: [
    'place of education',
    'school',
    'kids school',
    'kindergarten',
    'nursery',
    'nursery school',
    'preschool',
    'pre-school',
    'daycare',
    'day care',
    'primary school',
    'secondary school',
    'high school',
    'language school',
    'university',
    'college',
    'tutoring',
    'tutoring centre',
    'tutoring center',
    'tutor',
  ],
  services: ['service', 'bank', 'post office', 'laundry', 'laundrette', 'dry cleaner', 'dry cleaners', 'car wash', 'mechanic', 'repair shop', 'tailor', 'locksmith', 'phone company', 'insurance company', 'courier'],
};

/**
 * Text as the rules compare it: lower case, accents and apostrophes dropped ("café" is "cafe",
 * "doctor's" is "doctors"), everything that isn't a letter or digit a single space.
 */
export function foldWords(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const BY_WORDS: ReadonlyMap<string, NamedKind> = new Map(
  (Object.keys(KIND_WORDS) as NamedKind[]).flatMap((kind) => [KIND_LABEL[kind], ...KIND_WORDS[kind]].map((w) => [foldWords(w), kind] as const)),
);
const LONGEST = Math.max(...[...BY_WORDS.keys()].map((w) => w.split(' ').length));

/** Words that only describe the kind that follows: "a private school", "a kids school". */
const DESCRIBING = new Set(['private', 'public', 'local', 'small', 'kids', 'childrens']);

function withoutDescribing(words: readonly string[]): string[] {
  let from = 0;
  while (from < words.length - 1 && DESCRIBING.has(words[from]!)) from++;
  return words.slice(from);
}

/** The kind these words name, all of them: "kids school" is education, "school run" is nothing. */
export function kindOfWords(words: string): NamedKind | null {
  const folded = foldWords(words).split(' ');
  return BY_WORDS.get(folded.join(' ')) ?? BY_WORDS.get(withoutDescribing(folded).join(' ')) ?? null;
}

/** The kind the words begin with, longest name first: "service station on the corner" is fuel. */
export function kindAtStart(words: string): NamedKind | null {
  const folded = foldWords(words).split(' ');
  for (const list of [folded, withoutDescribing(folded)]) {
    for (let n = Math.min(LONGEST, list.length); n > 0; n--) {
      const kind = BY_WORDS.get(list.slice(0, n).join(' '));
      if (kind !== undefined) return kind;
    }
  }
  return null;
}

/** A place the person may name: its card name and, if they gave one, the name on the sign. */
export type NamedPlace = Readonly<{ merchantId: string; names: readonly string[] }>;

/**
 * What a typed message says about a place: its kind, or a kind OX has no word for (`unlisted`).
 * Null when it isn't such a statement; the message then goes to OX as a question, as before.
 */
export type PlaceStatement = Readonly<{ type: 'kind'; merchantId: string; kind: NamedKind }> | Readonly<{ type: 'unlisted'; merchantId: string }> | null;

/** Stands for the one place named, once its name is taken out of the text. */
const PLACE = '§';
const LEAD = '(?:(?:no|actually|well|ox|fyi|i think|i said|remember that|remember|note that) )*';
const STATEMENT = new RegExp(`^${LEAD}(?:(${PLACE}) (?:is|was)|(it|that|this) is|(its|thats)) (.+)$`);
const DENIED = /^(?:not|no longer|never|no)\b/;
const ADVERBS = /^(?:(?:actually|really|just|definitely|now|in fact) )+/;
const ARTICLE = /^(a|an|the) /;
/** "…, not a café", "… actually": what may follow the kind. */
const TAIL = / (?:not (?:an? |the )?.+|actually|now|though|by the way|btw|thanks|thank you|please)$/;
/** After "a", these begin an amount or an opinion, not a kind: "a bit expensive", "a great place". */
const NOT_A_KIND = new Set(['bit', 'lot', 'little', 'few', 'couple', 'while', 'long', 'short', 'good', 'great', 'nice', 'bad', 'big', 'favourite', 'favorite', 'place', 'regular', 'habit', 'routine', 'mess', 'joke', 'shame', 'pity']);
const MAX_UNLISTED_WORDS = 4;

/** The places whose full name the folded text contains, the most specific only, with the names taken out. */
function named(folded: string, places: readonly NamedPlace[]): { ids: string[]; rest: string } {
  const all = places.flatMap((p) => p.names.map((n) => ({ merchantId: p.merchantId, name: foldWords(n) }))).filter((n) => n.name.length > 0);
  all.sort((a, b) => b.name.length - a.name.length);
  let rest = ` ${folded} `;
  const ids: string[] = [];
  for (const { merchantId, name } of all) {
    if (!rest.includes(` ${name} `)) continue;
    if (!ids.includes(merchantId)) ids.push(merchantId);
    rest = rest.split(` ${name} `).join(` ${PLACE} `);
  }
  return { ids, rest: rest.trim() };
}

/**
 * Reads one typed message. It is a statement only when it names exactly one known place by its
 * full name and says "… is a …" about it, or says "it's a …" while `context` is the place OX last
 * asked about. A question, a denial ("isn't a café"), two places, or anything else is null
 * (guardrail 7: unclear text is never forced into a kind).
 *
 * - The words after "is a" name one kind, all of them: that kind.
 * - "X is a …" with a short phrase OX has no kind for: `unlisted`, so OX can say so and offer its
 *   list. Never for "it's a …", which is too often about something else ("it's a shame").
 */
export function readPlaceStatement(text: string, places: readonly NamedPlace[], context: string | null = null): PlaceStatement {
  if (text.includes('?')) return null;
  const { ids, rest } = named(foldWords(text), places);
  if (ids.length > 1 || rest.split(PLACE).length > 2) return null;
  const m = STATEMENT.exec(rest);
  if (m === null) return null;
  const byName = m[1] !== undefined;
  // A name anywhere else ("it's a school near Coffee Lab") is not a plain statement.
  if (byName !== (ids.length === 1)) return null;
  const merchantId = byName ? ids[0]! : context;
  if (merchantId === null || !places.some((p) => p.merchantId === merchantId)) return null;
  let said = m[4]!;
  if (DENIED.test(said)) return null;
  said = said.replace(ADVERBS, '');
  if (DENIED.test(said)) return null;
  const article = ARTICLE.exec(said)?.[1] ?? null;
  said = said.replace(ARTICLE, '').replace(TAIL, '');
  if (said.length === 0 || said.includes(PLACE)) return null;
  const kind = kindOfWords(said);
  if (kind !== null) return { type: 'kind', merchantId, kind };
  const words = said.split(' ');
  const unlisted = byName && (article === 'a' || article === 'an') && words.length <= MAX_UNLISTED_WORDS && !NOT_A_KIND.has(words[0]!) && !/^\p{N}/u.test(said);
  return unlisted ? { type: 'unlisted', merchantId } : null;
}
