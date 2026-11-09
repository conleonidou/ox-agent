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

export type ProposalConfidence = 'low' | 'medium' | 'high';

/** A proposal that passed validatePlaceProposal (section 3.3). knownAs is only ever a question. */
export type PlaceProposal = Readonly<{
  kind: PlaceKind | 'unsure';
  confidence: ProposalConfidence;
  because: readonly EvidenceKey[];
  /** A name the person might know it by, or ''. */
  knownAs: string;
}>;

/** What the model reads about one place: the lines of `text`, each prefixed by its key. */
export type PlaceEvidencePack = Readonly<{ merchantId: string; keys: readonly EvidenceKey[]; text: string }>;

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
