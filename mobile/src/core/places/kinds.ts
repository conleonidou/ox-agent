/**
 * The words OX uses to describe a place (docs/place-kinds-design.md, section 3.2): a broad, fixed
 * vocabulary of kinds and a fixed label for each. This is a language, not a table of answers: no
 * merchant or chain is mapped to a kind anywhere (decision U6). The model proposes a kind from the
 * evidence pack, fixed checks decide whether it counts, and only the person's answer is a fact.
 */

export const PLACE_KINDS = [
  'fuel',
  'supermarket',
  'pharmacy',
  'cafe',
  'bakery',
  'restaurant',
  'bar',
  'clothing',
  'electronics',
  'home',
  'health',
  'beauty',
  'sport',
  'transport',
  'parking',
  'entertainment',
  'education',
  'services',
  'other',
] as const;

export type PlaceKind = (typeof PLACE_KINDS)[number];

/** How OX names each kind in a sentence: "Coral - Ps54 is a petrol station". */
export const KIND_LABEL: Readonly<Record<PlaceKind, string>> = {
  fuel: 'petrol station',
  supermarket: 'supermarket',
  pharmacy: 'pharmacy',
  cafe: 'café',
  bakery: 'bakery',
  restaurant: 'restaurant',
  bar: 'bar',
  clothing: 'clothes shop',
  electronics: 'electronics shop',
  home: 'home goods shop',
  health: 'health practice',
  beauty: 'beauty salon',
  sport: 'sports place',
  transport: 'transport service',
  parking: 'car park',
  entertainment: 'entertainment venue',
  education: 'place of education',
  services: 'service',
  other: 'place',
};

/** The label with its article: "a petrol station", "an electronics shop". */
export function kindPhrase(kind: PlaceKind): string {
  const label = KIND_LABEL[kind];
  return `${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label}`;
}

export const isPlaceKind = (v: unknown): v is PlaceKind => typeof v === 'string' && (PLACE_KINDS as readonly string[]).includes(v);

/** The keys of the evidence pack (section 3.1); a proposal may rest only on keys its pack has. */
export const EVIDENCE_KEYS = ['name', 'amounts', 'times', 'stays', 'nearby', 'landmark', 'similar'] as const;
export type EvidenceKey = (typeof EVIDENCE_KEYS)[number];

export const isEvidenceKey = (v: unknown): v is EvidenceKey => typeof v === 'string' && (EVIDENCE_KEYS as readonly string[]).includes(v);

export type PlaceConfidence = 'low' | 'medium' | 'high';

/** A proposal that passed validatePlaceProposal (section 3.3). knownAs is only ever a question. */
export type PlaceProposal = Readonly<{
  kind: PlaceKind | 'unsure';
  confidence: PlaceConfidence;
  because: readonly EvidenceKey[];
  /** A name the person might know it by, or ''. */
  knownAs: string;
}>;

/**
 * What the model reads about one place (section 3.1). `items` holds each key's short lines
 * ("20.00 EUR", "Sat 13:05"); a key with no lines is absent, and `keys` lists those present, in
 * EVIDENCE_KEYS order. `text` is the same lines as the model reads them, each prefixed by its key
 * ("amounts: 20.00 EUR"). No coordinates and no dates beyond weekday and hour.
 */
export type PlaceEvidence = Readonly<{
  merchantId: string;
  keys: readonly EvidenceKey[];
  items: Readonly<Partial<Record<EvidenceKey, readonly string[]>>>;
  text: string;
}>;

export const MAX_PLACE_NAME = 40;

/**
 * A name the person gives a place ("Shell"), cleaned: trimmed, spaces collapsed, 1 to 40 letters,
 * digits, spaces and ' & . -, with at least one letter or digit. Null when it isn't one. The field
 * and the store use this one rule.
 */
export function placeName(text: string): string | null {
  const name = text.replace(/\s+/g, ' ').trim();
  if (name.length === 0 || name.length > MAX_PLACE_NAME) return null;
  if (!/^[\p{L}\p{M}\p{N}' &.-]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) return null;
  return name;
}

export const isPlaceName = (text: string): boolean => placeName(text) !== null;

/** What OX holds about a place's nature, for the UI and the facts. */
export type PlaceUnderstanding = Readonly<{
  merchantId: string;
  /** The person's answer, else a shown proposal (none until the 5% gate passes). */
  kind: PlaceKind | null;
  /** True only for a shown, unanswered proposal. */
  probably: boolean;
  /** Only from the person. */
  knownAs: string | null;
  /** The latest accepted proposal (for the question's chips). */
  proposal: PlaceProposal | null;
  observationIds: readonly string[];
}>;
