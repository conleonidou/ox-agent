import { MAX_QUESTION } from '../core/agent/composer';
import type { AgentMessage, AgentMessageDraft } from '../core/agent/message';
import { trimKotlin, type IntelligenceEntry, type ObservationCandidate } from '../core/model';
import {
  describedObservation,
  dueQuestions,
  evidenceIds,
  hiddenObservation,
  lastAnsweredPlace,
  LEFT_AS_IS,
  needsProposal,
  offeredKinds,
  openPlaceQuestion,
  readPlaceStatement,
  replyText,
  unlistedKindText,
  parseDescription,
  parseHidden,
  parseProposal,
  PLACE_SOURCES,
  placeAnswerMessages,
  placeEvidence,
  placeName,
  planPlaceChat,
  placeUnderstandings,
  proposalObservation,
  staleRecords,
  type DescribedPlace,
  type DescribeStep,
  type DueQuestion,
  type EvidenceVisit,
  type HiddenReason,
  type PlaceBasis,
  type PlaceEvidence,
  type PlaceEvidenceInput,
  type PlaceKind,
  type PlaceProposal,
  type PlaceQuestion,
  type PlaceRecords,
  type PlaceReply,
  type PlaceUnderstanding,
  type StoredDescription,
  type StoredHidden,
  type StoredProposal,
} from '../core/places';
import type { Clock } from '../core/time';
import { decodeInstant, decodePayload } from './codec';
import { AgentConversationRepository, ObservationRepository } from './repositories';
import type { Sql } from './sql';

/**
 * Understanding places on this iPhone (docs/place-kinds-design.md): the evidence packs, the
 * model's checked proposals, the person's answers and dismissals, and the place questions in the
 * chat. Everything is read from live observations, so deleting evidence changes it at once
 * (guardrail 8). Without the model nothing is proposed and the answers still show (guardrail 12).
 */

const SOURCES = PLACE_SOURCES.map((s) => `'${s}'`).join(', ');

/** The landmark linked to each place, and the observations behind the link. */
export type PlaceLandmarks = ReadonlyMap<string, Readonly<{ name: string; observationIds: readonly string[] }>>;

/** What a pack is built from, by place: entries for purchases, visits and key places for the rest. */
export type PlaceInputs = Readonly<{
  entries: readonly IntelligenceEntry[];
  paidVisits: ReadonlyMap<string, readonly EvidenceVisit[]>;
  landmarks: PlaceLandmarks;
}>;

export class PlaceUnderstandingStore {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {}

  /** Every live proposal, answer and dismissal. */
  records(): PlaceRecords {
    const rows = this.sql.all<{ id: string; sourceType: string; occurredAt: string; json: string }>(
      `SELECT id, sourceType, occurredAt, normalizedPayloadJson AS json FROM observations WHERE deletedAt IS NULL AND sourceType IN (${SOURCES}) ORDER BY occurredAt, id`,
    );
    const proposals: StoredProposal[] = [];
    const descriptions: StoredDescription[] = [];
    const hidden: StoredHidden[] = [];
    for (const r of rows) {
      const at = decodeInstant(r.occurredAt);
      const p = decodePayload(r.json);
      if (r.sourceType === 'PLACE_PROPOSAL') {
        const proposal = parseProposal(r.id, at, p);
        if (proposal !== null) proposals.push(proposal);
      } else if (r.sourceType === 'PLACE_DESCRIBED') {
        const description = parseDescription(r.id, at, p);
        if (description !== null) descriptions.push(description);
      } else {
        const dismissal = parseHidden(r.id, at, p);
        if (dismissal !== null) hidden.push(dismissal);
      }
    }
    return { proposals, descriptions, hidden };
  }

  /** Stores an accepted proposal for the evidence it was made from, replacing earlier ones. */
  recordProposal(basis: PlaceBasis, proposal: PlaceProposal): string {
    return this.sql.atomic(() => {
      this.records()
        .proposals.filter((p) => p.merchantId === basis.merchantId)
        .forEach((p) => this.delete(p.observationId));
      return this.ingest((now, seq) => proposalObservation(basis.merchantId, proposal, basis.evidence, now, seq));
    });
  }

  /** Stores the person's kind or name, replacing their earlier one for that step. */
  describe(merchantId: string, answer: { step: 'kind'; kind: PlaceKind } | { step: 'name'; name: string }, round: string): string {
    return this.sql.atomic(() => {
      // An answer outranks any earlier dismissal of the step, which stays in the chat as history.
      this.records()
        .descriptions.filter((d) => d.merchantId === merchantId && d.step === answer.step)
        .forEach((d) => this.delete(d.observationId));
      return this.ingest((now, seq) => describedObservation(merchantId, answer, round, now, seq));
    });
  }

  /** Not sure, Skip or the card name: asks that step again only after newer evidence. */
  hide(basis: PlaceBasis, step: DescribeStep, reason: HiddenReason, round: string): string {
    return this.ingest((now, seq) => hiddenObservation(basis.merchantId, step, reason, basis.evidence, round, now, seq));
  }

  /** "Use the card name": deletes the person's name for the place and doesn't ask it again. */
  useCardName(basis: PlaceBasis): void {
    this.sql.atomic(() => {
      const records = this.records();
      [...records.descriptions, ...records.hidden]
        .filter((r) => r.merchantId === basis.merchantId && r.step === 'name')
        .forEach((r) => this.delete(r.observationId));
      this.hide(basis, 'name', 'CARD_NAME', '');
    });
  }

  /**
   * "Forget this": deletes every answer, dismissal and proposal about the place, so nothing it was
   * told remains, and asks again only after evidence newer than the forgetting.
   */
  forget(basis: PlaceBasis): void {
    this.sql.atomic(() => {
      const records = this.records();
      [...records.proposals, ...records.descriptions, ...records.hidden]
        .filter((r) => r.merchantId === basis.merchantId)
        .forEach((r) => this.delete(r.observationId));
      this.hide(basis, 'kind', 'FORGET', '');
    });
  }

  /**
   * "Same place as…": the person's kind and name for `fromId` move to `intoId` where `intoId` has
   * none of its own (its own answer wins). Proposals and dismissals of `fromId` are deleted; the
   * merged evidence is proposed about afresh.
   */
  merge(fromId: string, intoId: string): void {
    this.sql.atomic(() => {
      const records = this.records();
      for (const step of ['kind', 'name'] as const) {
        const own = records.descriptions.some((d) => d.merchantId === intoId && d.step === step);
        const [moved] = records.descriptions.filter((d) => d.merchantId === fromId && d.step === step).sort((a, b) => b.atMillis - a.atMillis);
        if (own || moved === undefined) continue;
        const answer = step === 'kind' ? (moved.kind === null ? null : { step, kind: moved.kind }) : moved.knownAs === null ? null : { step, name: moved.knownAs };
        if (answer !== null) this.ingest((now, seq) => describedObservation(intoId, answer, '', now, seq));
      }
      [...records.proposals, ...records.descriptions, ...records.hidden].filter((r) => r.merchantId === fromId).forEach((r) => this.delete(r.observationId));
    });
  }

  /** The daily check: deletes proposals whose evidence changed and records of places now gone. */
  prune(bases: readonly PlaceBasis[]): number {
    return this.sql.atomic(() => {
      const ids = staleRecords(bases, this.records());
      ids.forEach((id) => this.delete(id));
      return ids.length;
    });
  }

  private delete(id: string): void {
    new ObservationRepository(this.sql, this.clock).delete(id);
  }

  /** A deleted record keeps its ID, so the next free sequence number makes this one new. */
  private ingest(make: (now: number, sequence: number) => ObservationCandidate): string {
    const now = this.clock.now();
    let sequence = 0;
    while (this.sql.get('SELECT 1 FROM observations WHERE id = ?', make(now, sequence).id) !== undefined) sequence++;
    return new ObservationRepository(this.sql, this.clock).ingest(make(now, sequence));
  }
}

/** The pack inputs of every place with live purchases, by merchant ID. */
export function evidenceInputs(inputs: PlaceInputs, records: PlaceRecords): Map<string, PlaceEvidenceInput> {
  const names = new Map(inputs.entries.map((e) => [e.merchant.id, e.merchant.displayName]));
  const described = describedPlaces(records, names);
  const out = new Map<string, PlaceEvidenceInput>();
  for (const e of inputs.entries) {
    if (e.events.length === 0) continue;
    out.set(e.merchant.id, {
      merchantId: e.merchant.id,
      name: e.merchant.displayName,
      purchases: e.events.flatMap((ev) =>
        ev.observationIds.map((observationId) => ({ observationId, occurredAtMillis: ev.occurredAtMillis, amountMinor: ev.amountMinor ?? null, currency: ev.currency ?? null })),
      ),
      paidVisits: inputs.paidVisits.get(e.merchant.id) ?? [],
      landmark: inputs.landmarks.get(e.merchant.id) ?? null,
      described,
    });
  }
  return out;
}

/** The person's described places, for `similar`. */
function describedPlaces(records: PlaceRecords, names: ReadonlyMap<string, string>): DescribedPlace[] {
  const byPlace = new Map<string, { kind: PlaceKind | null; knownAs: string | null; at: number }>();
  for (const d of [...records.descriptions].sort((a, b) => a.atMillis - b.atMillis)) {
    const seen = byPlace.get(d.merchantId) ?? { kind: null, knownAs: null, at: 0 };
    byPlace.set(d.merchantId, { kind: d.kind ?? seen.kind, knownAs: d.knownAs ?? seen.knownAs, at: Math.max(seen.at, d.atMillis) });
  }
  return [...byPlace].flatMap(([merchantId, d]) => {
    const name = names.get(merchantId);
    return name === undefined ? [] : [{ merchantId, name, kind: d.kind, knownAs: d.knownAs, answeredAtMillis: d.at }];
  });
}

/** Each place as it stands now: its card name, purchases and the evidence a proposal rests on. */
export function placeBases(inputs: ReadonlyMap<string, PlaceEvidenceInput>): PlaceBasis[] {
  return [...inputs.values()].map((i) => ({
    merchantId: i.merchantId,
    cardName: i.name,
    purchases: new Set(i.purchases.map((p) => p.observationId)).size,
    evidence: evidenceIds(i),
  }));
}

/** Everything state needs about places, read once. */
export type PlacesNow = Readonly<{
  inputs: ReadonlyMap<string, PlaceEvidenceInput>;
  bases: readonly PlaceBasis[];
  records: PlaceRecords;
  understandingOf: Readonly<Record<string, PlaceUnderstanding>>;
  due: readonly DueQuestion[];
}>;

export function readPlaces(store: PlaceUnderstandingStore, inputs: PlaceInputs, showUnaskedHigh = false): PlacesNow {
  const records = store.records();
  const byPlace = evidenceInputs(inputs, records);
  const bases = placeBases(byPlace);
  return {
    inputs: byPlace,
    bases,
    records,
    understandingOf: placeUnderstandings(bases, records, showUnaskedHigh),
    due: dueQuestions(bases, records, showUnaskedHigh),
  };
}

/**
 * What a typed message turned out to say about a place (`PlaceChat.tell`): its kind, now recorded,
 * or a kind OX has no word for, with the message to offer OX's list under (`offer`), if any.
 */
export type ToldPlace = Readonly<{ type: 'kind' | 'unlisted'; merchantId: string; offer: string | null }>;

/** The person's kind answer: Yes to the guess, a chosen kind, or Not sure. */
export type KindAnswer = 'YES' | 'NOT_SURE' | PlaceKind;

/**
 * Keeps the chat in step with the places (docs/place-kinds-design.md, section 4): asks the first
 * due question once, at most one at a time, removes place messages with nothing behind them, and
 * records the person's one-tap answers with OX's fixed acknowledgement. No model is involved.
 */
export class PlaceChat {
  constructor(
    private readonly store: PlaceUnderstandingStore,
    private readonly messages: AgentConversationRepository,
  ) {}

  /** Applies the plan; returns the open question, if any. */
  sync(now: PlacesNow, keyPlaceOpen: boolean): PlaceQuestion | null {
    const plan = planPlaceChat(now.due, keyPlaceOpen, now.records, this.messages.messages());
    this.messages.remove(plan.remove);
    if (plan.append.length > 0) this.messages.append(plan.append, { atEnd: true });
    return this.open(now);
  }

  open(now: PlacesNow, messages: readonly AgentMessage[] = this.messages.messages()): PlaceQuestion | null {
    return openPlaceQuestion(now.due, now.records, messages);
  }

  /**
   * The person's kind answer. With the kind question open it answers that question and adds the
   * exchange to the chat; a chosen kind without a question (the place page) is stored alone.
   * Anything else is ignored.
   *
   * `told` is for a kind the person gave in the chat outside a tapped reply to the question: their
   * typed sentence, or '' for a chip of the list OX offered after one (section 4.1). The exchange
   * then goes in the chat with or without an open question, their sentence as their bubble. Without
   * one it answers again the question their earlier answer was to, so that question stays as history
   * while the earlier answer, its reply and its acknowledgement go.
   */
  answerKind(now: PlacesNow, merchantId: string, answer: KindAnswer, told?: string): boolean {
    const basis = now.bases.find((b) => b.merchantId === merchantId);
    if (basis === undefined) return false;
    const question = this.openFor(now, merchantId, 'kind');
    if (told !== undefined) {
      if (answer === 'YES' || answer === 'NOT_SURE') return false;
      const earlier = now.records.descriptions.filter((d) => d.merchantId === merchantId && d.step === 'kind').sort((a, b) => b.atMillis - a.atMillis)[0];
      const id = this.store.describe(merchantId, { step: 'kind', kind: answer }, question?.round ?? earlier?.round ?? '');
      const reply: PlaceReply = { type: 'kind', kind: answer, guessed: question !== null && question.asked !== null };
      this.messages.append(placeAnswerMessages(merchantId, basis.cardName, reply, id, told === '' ? null : told), { atEnd: true });
      return true;
    }
    if (question === null) {
      if (answer === 'YES' || answer === 'NOT_SURE') return false;
      this.store.describe(merchantId, { step: 'kind', kind: answer }, '');
      return true;
    }
    let id: string;
    let reply: PlaceReply;
    if (answer === 'NOT_SURE') {
      id = this.store.hide(basis, 'kind', 'NOT_SURE', question.round);
      reply = { type: 'not-sure' };
    } else if (answer === 'YES') {
      if (question.asked === null) return false;
      id = this.store.describe(merchantId, { step: 'kind', kind: question.asked }, question.round);
      reply = { type: 'yes', kind: question.asked };
    } else {
      id = this.store.describe(merchantId, { step: 'kind', kind: answer }, question.round);
      reply = { type: 'kind', kind: answer, guessed: question.asked !== null };
    }
    this.messages.append(placeAnswerMessages(merchantId, basis.cardName, reply, id), { atEnd: true });
    return true;
  }

  /**
   * A message the person typed, read by fixed rules before any model (section 4.1). `offered` is
   * the place whose list OX is offering, if any; "it's a …" is about that place, else the open
   * question's, else the one OX just acknowledged.
   *
   * - It says what kind one known place is: recorded as `answerKind` records a chip, with OX's same
   *   fixed acknowledgement.
   * - It says a place is something OX has no kind for: OX's fixed line, nothing recorded. `offer`
   *   is then the message to show the list under, unless that place's kind question is open already.
   * - Anything else: null, nothing written; the message goes to OX as a question.
   */
  tell(now: PlacesNow, text: string, offered: string | null = null): ToldPlace | null {
    const said = trimKotlin(text);
    if (said.length === 0 || said.length > MAX_QUESTION) return null;
    const messages = this.messages.messages();
    const places = now.bases.map((b) => ({ merchantId: b.merchantId, names: [b.cardName, now.understandingOf[b.merchantId]?.knownAs ?? ''] }));
    const statement = readPlaceStatement(said, places, offered ?? this.open(now, messages)?.merchantId ?? lastAnsweredPlace(messages));
    const basis = statement === null ? undefined : now.bases.find((b) => b.merchantId === statement.merchantId);
    if (statement === null || basis === undefined) return null;
    if (statement.type === 'kind') {
      this.answerKind(now, basis.merchantId, statement.kind, said);
      return { type: 'kind', merchantId: basis.merchantId, offer: null };
    }
    const line: AgentMessageDraft =
      basis.evidence.length === 0
        ? { role: 'AGENT', kind: 'ANSWER', text: unlistedKindText(basis.cardName) }
        : { role: 'AGENT', kind: 'ANSWER', text: unlistedKindText(basis.cardName), merchantId: basis.merchantId, evidence: basis.evidence };
    this.messages.append([{ role: 'USER', kind: 'QUESTION', text: said }, line], { atEnd: true });
    const asked = this.openFor(now, basis.merchantId, 'kind') !== null;
    return { type: 'unlisted', merchantId: basis.merchantId, offer: asked ? null : (this.messages.messages().at(-1)?.id ?? null) };
  }

  /** The list OX offered under `messageId`, as a question for the replies; null once the line or the place is gone. */
  offered(now: PlacesNow, merchantId: string, messageId: string): PlaceQuestion | null {
    const basis = now.bases.find((b) => b.merchantId === merchantId);
    if (basis === undefined || !this.messages.messages().some((m) => m.id === messageId)) return null;
    return offeredKinds(basis, messageId, now.records.descriptions);
  }

  /** Not sure, to the list OX offered: the exchange goes in the chat and nothing else changes. */
  leaveAsIs(now: PlacesNow, merchantId: string): void {
    const basis = now.bases.find((b) => b.merchantId === merchantId);
    const line: AgentMessageDraft =
      basis === undefined || basis.evidence.length === 0
        ? { role: 'AGENT', kind: 'ANSWER', text: LEFT_AS_IS }
        : { role: 'AGENT', kind: 'ANSWER', text: LEFT_AS_IS, merchantId, evidence: basis.evidence };
    this.messages.append([{ role: 'USER', kind: 'ANSWER', text: replyText({ type: 'not-sure' }, basis?.cardName ?? '') }, line], { atEnd: true });
  }

  /**
   * The person's name: null is Skip, the card name keeps the card name (no name is stored), and an
   * invalid name is ignored. Without the name question open, a valid name is stored alone.
   */
  answerName(now: PlacesNow, merchantId: string, name: string | null): boolean {
    const basis = now.bases.find((b) => b.merchantId === merchantId);
    if (basis === undefined) return false;
    const question = this.openFor(now, merchantId, 'name');
    const round = question?.round ?? '';
    const clean = name === null ? null : placeName(name);
    if (name !== null && clean === null) return false;
    let id: string;
    let reply: PlaceReply;
    if (clean === null) {
      if (question === null) return false;
      id = this.store.hide(basis, 'name', 'SKIP', round);
      reply = { type: 'skip' };
    } else if (clean.toLocaleLowerCase() === basis.cardName.replace(/\s+/g, ' ').trim().toLocaleLowerCase()) {
      if (question === null) {
        this.store.useCardName(basis);
        return true;
      }
      id = this.store.hide(basis, 'name', 'CARD_NAME', round);
      reply = { type: 'card-name' };
    } else {
      id = this.store.describe(merchantId, { step: 'name', name: clean }, round);
      if (question === null) return true;
      reply = { type: 'name', name: clean };
    }
    this.messages.append(placeAnswerMessages(merchantId, basis.cardName, reply, id), { atEnd: true });
    return true;
  }

  private openFor(now: PlacesNow, merchantId: string, step: DescribeStep): DueQuestion | null {
    const open = this.open(now);
    if (open === null || open.merchantId !== merchantId || open.step !== step) return null;
    return now.due.find((q) => q.merchantId === merchantId && q.step === step) ?? null;
  }
}

/** What a cancelled proposal resolves to: the person asked something, so the model stopped. */
export const PROPOSAL_CANCELLED = 'cancelled';

/**
 * Proposes a place from its pack through the model: a checked proposal, null for none, or
 * PROPOSAL_CANCELLED when the person's own request stopped it. Injected, so tests fake it.
 */
export type ProposePlace = (pack: PlaceEvidence) => Promise<PlaceProposal | null | typeof PROPOSAL_CANCELLED>;

export type RunnerOptions = Readonly<{
  /** True while the person is using the model (the chat is open): no new place is started. */
  paused?: () => boolean;
  /** Called after each ask the model finished, stored or not; never for a cancelled one. */
  onAsked?: () => void;
}>;

/**
 * Asks the model about the places whose evidence changed and that have no answer, one at a time
 * (docs/place-kinds-design.md, section 3). Personal memory only, after the daily check. A proposal
 * is stored only if the place's evidence is still what it was built from. Without the model,
 * nothing happens (guardrail 12). A place the model gave no proposal for is not asked again in
 * this app session until its evidence changes. The person comes first: nothing starts while
 * `paused`, and a cancelled proposal is not stored, not counted, and asked again on a later run.
 */
export class PlaceProposalRunner {
  private running = false;
  private readonly tried = new Set<string>();

  constructor(
    private readonly store: PlaceUnderstandingStore,
    /** The places as they stand now, read fresh before and after each proposal. */
    private readonly read: () => PlacesNow,
    private readonly available: () => boolean,
    private readonly propose: ProposePlace,
    private readonly zone?: Clock['zone'],
    private readonly options: RunnerOptions = {},
  ) {}

  /** Proposals stored in this run; `limit` caps the finished asks. Never runs twice at once. */
  async run(limit = 5): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let stored = 0;
    try {
      this.store.prune(this.read().bases);
      let asked = 0;
      while (asked < limit) {
        if (!this.available() || this.options.paused?.() === true) break;
        const now = this.read();
        const basis = now.bases.find((b) => needsProposal(b, now.records) && !this.tried.has(key(b)));
        const input = basis === undefined ? undefined : now.inputs.get(basis.merchantId);
        if (basis === undefined || input === undefined) break;
        let proposal: PlaceProposal | null | typeof PROPOSAL_CANCELLED;
        try {
          proposal = await this.propose(placeEvidence(input, this.zone));
        } catch {
          proposal = null;
        }
        // Stopped for the person: not tried, not counted, asked again on a later run.
        if (proposal === PROPOSAL_CANCELLED) break;
        this.tried.add(key(basis));
        asked++;
        this.options.onAsked?.();
        if (proposal === null) continue;
        // The evidence may have changed, or the person answered, while the model worked.
        const after = this.read().bases.find((b) => b.merchantId === basis.merchantId);
        if (after === undefined || key(after) !== key(basis) || !needsProposal(after, this.read().records)) continue;
        this.store.recordProposal(after, proposal);
        stored++;
      }
    } finally {
      this.running = false;
    }
    return stored;
  }
}

const key = (b: PlaceBasis) => `${b.merchantId}|${b.evidence.join(',')}`;
