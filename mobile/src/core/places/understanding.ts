import { nameUuid } from '../ids';
import type { ObservationCandidate } from '../model';
import {
  isEvidenceKey,
  isPlaceKind,
  PLACE_KINDS,
  placeName,
  type PlaceConfidence,
  type PlaceKind,
  type PlaceProposal,
  type PlaceUnderstanding,
} from './kinds';

/**
 * What OX holds about a place's nature (docs/place-kinds-design.md, sections 3.4 and 4), stored as
 * observations and read back on every use:
 *
 * - PLACE_PROPOSAL: a proposal that passed the checks, at reduced confidence, naming the evidence
 *   observations it rests on. It counts only while that evidence is exactly the place's evidence
 *   now: a new purchase, visit or lookup replaces it, and deleting any of it removes it (guardrail 8).
 * - PLACE_DESCRIBED: the person's answer, a kind or a name. Only these are facts.
 * - PLACE_DESCRIBE_HIDDEN: Not sure, Skip, the card name, or Forget this. OX asks that step again
 *   only after evidence it hasn't seen yet.
 *
 * Pure and deterministic. A proposal never writes merchants.category (section 3.4).
 */

export const PLACE_SOURCES = ['PLACE_PROPOSAL', 'PLACE_DESCRIBED', 'PLACE_DESCRIBE_HIDDEN'] as const;

/** The two questions about a place: what kind it is, then what it's called on the sign. */
export type DescribeStep = 'kind' | 'name';
export type HiddenReason = 'NOT_SURE' | 'SKIP' | 'CARD_NAME' | 'FORGET';

export type StoredProposal = Readonly<{ observationId: string; merchantId: string; proposal: PlaceProposal; evidence: readonly string[]; atMillis: number }>;
export type StoredDescription = Readonly<{
  observationId: string;
  merchantId: string;
  step: DescribeStep;
  /** For a kind answer. */
  kind: PlaceKind | null;
  /** For a name answer. */
  knownAs: string | null;
  /** The question it answers, or '' when given without one. */
  round: string;
  atMillis: number;
}>;
export type StoredHidden = Readonly<{
  observationId: string;
  merchantId: string;
  step: DescribeStep;
  reason: HiddenReason;
  /** The place's evidence when it was dismissed; asked again only after evidence outside it. */
  evidence: readonly string[];
  round: string;
  atMillis: number;
}>;
export type PlaceRecords = Readonly<{ proposals: readonly StoredProposal[]; descriptions: readonly StoredDescription[]; hidden: readonly StoredHidden[] }>;
export const NO_RECORDS: PlaceRecords = { proposals: [], descriptions: [], hidden: [] };

/** A place with live purchases as it stands now: its card name and the evidence a pack is built from. */
export type PlaceBasis = Readonly<{ merchantId: string; cardName: string; purchases: number; evidence: readonly string[] }>;

/** Proposals count for less than the person's answers (section 3.4). */
export const PROPOSAL_CONFIDENCE = 0.5;
/** An `unsure` proposal is asked about only once the place has this many purchases (section 4). */
export const MIN_PURCHASES_FOR_UNSURE = 2;

const CONFIDENCES: readonly PlaceConfidence[] = ['low', 'medium', 'high'];
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = <T extends { atMillis: number; observationId: string }>(list: readonly T[]): T[] =>
  [...list].sort((a, b) => b.atMillis - a.atMillis || compare(a.observationId, b.observationId));
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
const sorted = (ids: readonly string[]) => [...new Set(ids)].sort();

// Observations.

const common = (merchantId: string, type: string) => ({ type, merchant_id: merchantId });

/** The accepted proposal for a place at `now`; `sequence` keeps IDs unique under a fixed clock. */
export function proposalObservation(merchantId: string, proposal: PlaceProposal, evidence: readonly string[], now: number, sequence = 0): ObservationCandidate {
  return {
    id: nameUuid(`place-proposal:${merchantId}:${now}:${sequence}`),
    source: 'PLACE_PROPOSAL',
    occurredAtMillis: now,
    sourcePackage: null,
    normalized: {
      ...common(merchantId, 'PLACE_PROPOSAL'),
      kind: proposal.kind,
      confidence: proposal.confidence,
      because: JSON.stringify(proposal.because),
      known_as: proposal.knownAs,
      evidence: JSON.stringify(sorted(evidence)),
    },
    confidence: PROPOSAL_CONFIDENCE,
    sensitivity: 'SENSITIVE',
  };
}

export type DescribedAnswer = Readonly<{ step: 'kind'; kind: PlaceKind }> | Readonly<{ step: 'name'; name: string }>;

/** The person's answer about a place at `now`, tied to the question it answers. */
export function describedObservation(merchantId: string, answer: DescribedAnswer, round: string, now: number, sequence = 0): ObservationCandidate {
  const value: Record<string, string> = answer.step === 'kind' ? { kind: answer.kind } : { known_as: answer.name };
  return {
    id: nameUuid(`place-described:${merchantId}:${answer.step}:${now}:${sequence}`),
    source: 'PLACE_DESCRIBED',
    occurredAtMillis: now,
    sourcePackage: null,
    normalized: { ...common(merchantId, 'PLACE_DESCRIBED'), step: answer.step, ...value, round },
    confidence: 1,
    sensitivity: 'SENSITIVE',
  };
}

/** Not sure, Skip, the card name or Forget this, at `now`, with the evidence it was given on. */
export function hiddenObservation(
  merchantId: string,
  step: DescribeStep,
  reason: HiddenReason,
  evidence: readonly string[],
  round: string,
  now: number,
  sequence = 0,
): ObservationCandidate {
  return {
    id: nameUuid(`place-describe-hidden:${merchantId}:${step}:${now}:${sequence}`),
    source: 'PLACE_DESCRIBE_HIDDEN',
    occurredAtMillis: now,
    sourcePackage: null,
    normalized: { ...common(merchantId, 'PLACE_DESCRIBE_HIDDEN'), step, reason, round, evidence: JSON.stringify(sorted(evidence)) },
    confidence: 1,
    sensitivity: 'SENSITIVE',
  };
}

function ids(json: string | undefined, sort = true): string[] | null {
  if (json === undefined) return null;
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) && value.every((v) => typeof v === 'string') ? (sort ? sorted(value as string[]) : [...new Set(value as string[])]) : null;
  } catch {
    return null;
  }
}

const isStep = (v: unknown): v is DescribeStep => v === 'kind' || v === 'name';
const REASONS: readonly HiddenReason[] = ['NOT_SURE', 'SKIP', 'CARD_NAME', 'FORGET'];

/** Reads a stored proposal back; null when malformed, so it counts as none. */
export function parseProposal(observationId: string, atMillis: number, p: Readonly<Record<string, string>>): StoredProposal | null {
  const merchantId = p.merchant_id ?? '';
  const kind = p.kind;
  const confidence = CONFIDENCES.find((c) => c === p.confidence);
  const because = ids(p.because, false);
  const evidence = ids(p.evidence);
  const knownAs = p.known_as ?? '';
  if (merchantId.length === 0 || !(kind === 'unsure' || isPlaceKind(kind)) || confidence === undefined) return null;
  if (because === null || !because.every(isEvidenceKey) || evidence === null || evidence.length === 0) return null;
  const name = knownAs.length === 0 ? '' : (placeName(knownAs) ?? '');
  return { observationId, merchantId, proposal: { kind, confidence, because: because.filter(isEvidenceKey), knownAs: name }, evidence, atMillis };
}

/** Reads a stored answer back; null when malformed. */
export function parseDescription(observationId: string, atMillis: number, p: Readonly<Record<string, string>>): StoredDescription | null {
  const merchantId = p.merchant_id ?? '';
  if (merchantId.length === 0 || !isStep(p.step)) return null;
  const round = p.round ?? '';
  if (p.step === 'kind') return isPlaceKind(p.kind) ? { observationId, merchantId, step: 'kind', kind: p.kind, knownAs: null, round, atMillis } : null;
  const name = placeName(p.known_as ?? '');
  return name === null ? null : { observationId, merchantId, step: 'name', kind: null, knownAs: name, round, atMillis };
}

/** Reads a stored dismissal back; null when malformed. */
export function parseHidden(observationId: string, atMillis: number, p: Readonly<Record<string, string>>): StoredHidden | null {
  const merchantId = p.merchant_id ?? '';
  const reason = REASONS.find((r) => r === p.reason);
  const evidence = ids(p.evidence);
  if (merchantId.length === 0 || !isStep(p.step) || reason === undefined || evidence === null) return null;
  return { observationId, merchantId, step: p.step, reason, evidence, round: p.round ?? '', atMillis };
}

// Reading.

type Own = Readonly<{
  proposal: StoredProposal | null;
  kind: StoredDescription | null;
  name: StoredDescription | null;
  kindHidden: boolean;
  nameHidden: boolean;
}>;

/** A dismissal still holds while every piece of the place's evidence is one it was given on. */
const covers = (h: StoredHidden, basis: PlaceBasis) => basis.evidence.every((id) => h.evidence.includes(id));

/** A proposal counts only while its evidence is exactly the place's evidence now. */
export const isLiveProposal = (p: StoredProposal, basis: PlaceBasis) => p.merchantId === basis.merchantId && sameIds(p.evidence, sorted(basis.evidence));

function own(basis: PlaceBasis, records: PlaceRecords): Own {
  const id = basis.merchantId;
  const [proposal] = newestFirst(records.proposals.filter((p) => isLiveProposal(p, basis)));
  const [kind] = newestFirst(records.descriptions.filter((d) => d.merchantId === id && d.step === 'kind'));
  const [name] = newestFirst(records.descriptions.filter((d) => d.merchantId === id && d.step === 'name'));
  const hidden = records.hidden.filter((h) => h.merchantId === id && covers(h, basis));
  return {
    proposal: proposal ?? null,
    kind: kind ?? null,
    name: name ?? null,
    kindHidden: hidden.some((h) => h.step === 'kind'),
    nameHidden: hidden.some((h) => h.step === 'name'),
  };
}

/** A proposal shown unasked: only `high`, only a kind, and only once the gate has passed (section 8). */
const shownUnasked = (p: PlaceProposal | null, showUnaskedHigh: boolean): p is PlaceProposal & { kind: PlaceKind } =>
  showUnaskedHigh && p !== null && p.confidence === 'high' && p.kind !== 'unsure';

/**
 * What OX holds about each place now, by merchant ID: the person's answers, else a shown proposal.
 * While the gate is closed (`showUnaskedHigh` false) a proposal is never shown, only asked about.
 * Places with nothing at all are left out.
 */
export function placeUnderstandings(bases: readonly PlaceBasis[], records: PlaceRecords, showUnaskedHigh = false): Record<string, PlaceUnderstanding> {
  const out: Record<string, PlaceUnderstanding> = {};
  for (const basis of bases) {
    const o = own(basis, records);
    if (o.proposal === null && o.kind === null && o.name === null) continue;
    const shown = o.kind === null && shownUnasked(o.proposal?.proposal ?? null, showUnaskedHigh);
    out[basis.merchantId] = {
      merchantId: basis.merchantId,
      kind: o.kind?.kind ?? (shown ? (o.proposal!.proposal.kind as PlaceKind) : null),
      probably: shown,
      knownAs: o.name?.knownAs ?? null,
      proposal: o.proposal?.proposal ?? null,
      observationIds: sorted([
        ...(o.kind === null ? [] : [o.kind.observationId]),
        ...(o.name === null ? [] : [o.name.observationId]),
        ...(o.proposal === null ? [] : [o.proposal.observationId, ...o.proposal.evidence]),
      ]),
    };
  }
  return out;
}

/** The places OX should ask the model about: evidence, no answer, no live proposal, not dismissed. */
export function needsProposal(basis: PlaceBasis, records: PlaceRecords): boolean {
  const o = own(basis, records);
  return basis.evidence.length > 0 && o.kind === null && o.proposal === null && !o.kindHidden;
}

/**
 * What the daily check deletes: proposals whose evidence changed, and everything about a place that
 * no longer has live purchases (guardrail 8).
 */
export function staleRecords(bases: readonly PlaceBasis[], records: PlaceRecords): string[] {
  const live = new Map(bases.map((b) => [b.merchantId, b]));
  const gone = (merchantId: string) => !live.has(merchantId);
  return sorted([
    ...records.proposals.filter((p) => gone(p.merchantId) || !isLiveProposal(p, live.get(p.merchantId)!)).map((p) => p.observationId),
    ...records.descriptions.filter((d) => gone(d.merchantId)).map((d) => d.observationId),
    ...records.hidden.filter((h) => gone(h.merchantId)).map((h) => h.observationId),
  ]);
}

/** A place question that may be asked now. */
export type DueQuestion = Readonly<{
  merchantId: string;
  step: DescribeStep;
  /** The kind question's proposal, or the name question's kind answer. */
  round: string;
  cardName: string;
  /** The proposed kind, or null for `unsure`. */
  asked: PlaceKind | null;
  knownAs: string;
  /** The live observations the question rests on. */
  evidence: readonly string[];
}>;

const fold = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Every place question that may be asked now, the one to ask first leading: a name question right
 * after its kind answer, then kind questions, most purchases first.
 */
export function dueQuestions(bases: readonly PlaceBasis[], records: PlaceRecords, showUnaskedHigh = false): DueQuestion[] {
  const names: DueQuestion[] = [];
  const kinds: (DueQuestion & { purchases: number })[] = [];
  for (const basis of bases) {
    const o = own(basis, records);
    const proposal = o.proposal?.proposal ?? null;
    if (o.kind !== null) {
      const knownAs = proposal?.knownAs ?? '';
      if (o.name === null && !o.nameHidden && knownAs.length > 0 && fold(knownAs) !== fold(basis.cardName)) {
        names.push({ merchantId: basis.merchantId, step: 'name', round: o.kind.observationId, cardName: basis.cardName, asked: o.kind.kind, knownAs, evidence: [o.kind.observationId] });
      }
      continue;
    }
    if (o.proposal === null || proposal === null || o.kindHidden || shownUnasked(proposal, showUnaskedHigh)) continue;
    if (proposal.kind === 'unsure' && basis.purchases < MIN_PURCHASES_FOR_UNSURE) continue;
    kinds.push({
      merchantId: basis.merchantId,
      step: 'kind',
      round: o.proposal.observationId,
      cardName: basis.cardName,
      asked: proposal.kind === 'unsure' ? null : proposal.kind,
      knownAs: proposal.knownAs,
      evidence: sorted(basis.evidence),
      purchases: basis.purchases,
    });
  }
  const byMerchant = (a: DueQuestion, b: DueQuestion) => compare(a.merchantId, b.merchantId);
  kinds.sort((a, b) => b.purchases - a.purchases || byMerchant(a, b));
  return [...names.sort(byMerchant), ...kinds.map(({ purchases: _, ...q }) => q)];
}

/**
 * The three kinds offered after "No, it's…": the kinds the person has given other places, most
 * used first, then the vocabulary in its own order. Never the asked kind or 'other' (its own chip).
 */
export function kindChoices(asked: PlaceKind | null, descriptions: readonly StoredDescription[]): PlaceKind[] {
  const used = new Map<PlaceKind, number>();
  for (const d of descriptions) if (d.kind !== null) used.set(d.kind, (used.get(d.kind) ?? 0) + 1);
  const known = [...used].sort((a, b) => b[1] - a[1] || PLACE_KINDS.indexOf(a[0]) - PLACE_KINDS.indexOf(b[0])).map(([k]) => k);
  return [...new Set([...known, ...PLACE_KINDS])].filter((k) => k !== asked && k !== 'other').slice(0, 3);
}

/**
 * The kinds "something else" opens after the three offered: the rest of the vocabulary in its own
 * order, so with the three every kind can be chosen. Never the asked kind or 'other', which is the
 * last chip ("none of these").
 */
export function moreKindChoices(asked: PlaceKind | null, offered: readonly PlaceKind[]): PlaceKind[] {
  return PLACE_KINDS.filter((k) => k !== asked && k !== 'other' && !offered.includes(k));
}
