import type { IntelligenceEntry } from '../core/model';
import { evaluateLandmarkLookup, LANDMARK_LOOKUP_POLICY, type LandmarkLookupDecision } from '../core/privacy';
import type { Clock } from '../core/time';
import {
  answerObservation,
  cellKey,
  KEY_PLACE_SOURCES,
  keyPlaces,
  landmarksObservation,
  parseAnswer,
  parseLandmarks,
  validateLandmarks,
  type AnchoredPlace,
  type KeyPlace,
  type KeyPlaceAnswer,
  type KeyPlacesResult,
  type Landmark,
  type LandmarksResult,
  type PlacePin,
  type PlaceSummary,
  type Position,
  type StoredKeyPlaceAnswer,
} from '../core/visits';
import { answerMessages, openQuestions, planKeyPlaceChat, type OpenQuestion } from '../core/visits/key-place-chat';
import { decodeInstant, decodePayload, encodeInstant } from './codec';
import { AgentConversationRepository, ObservationRepository, SqlEgressAuditLog } from './repositories';
import type { Sql } from './sql';

/**
 * Key places on this iPhone (docs/key-places-design.md): the landmarks Apple Maps found near each
 * anchor cell, stored as PLACE_LANDMARKS observations, and the person's answers, stored as
 * KEY_PLACE_CONFIRMED, KEY_PLACE_DECLINED and KEY_PLACE_HIDDEN observations. Key places themselves
 * are computed when read, never stored.
 */

const DAY = 86_400_000;
const LIVE_LANDMARKS = "deletedAt IS NULL AND sourceType = 'PLACE_LANDMARKS'";
const ANSWER_SOURCES = KEY_PLACE_SOURCES.map((s) => `'${s}'`).join(', ');

/**
 * Audits every landmark-lookup decision in the local egress audit, with the payload-free columns of
 * the Privacy Gate's rows: never the position. The allowed rows are the rate limit, across restarts.
 */
export class LandmarkLookupAudit {
  private readonly log: SqlEgressAuditLog;

  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {
    this.log = new SqlEgressAuditLog(sql, clock, newId);
  }

  record(decision: LandmarkLookupDecision): void {
    this.log.insert({
      id: this.newId(),
      occurredAtMillis: this.clock.now(),
      purpose: 'LANDMARK_LOOKUP',
      destinationClass: 'APPLE_MAPS',
      payloadClass: 'PLACE_ANCHOR',
      decision: decision.kind,
      reasonCode: decision.reason,
      campaignId: null,
    });
  }

  /** Lookups allowed in the last 24 hours, and when the latest was. */
  allowedToday(): { count: number; last: number | null } {
    const row = this.sql.get<{ n: number; last: string | null }>(
      "SELECT COUNT(*) AS n, MAX(occurredAt) AS last FROM egress_audit WHERE purpose = 'LANDMARK_LOOKUP' AND decision = 'ALLOW' AND occurredAt >= ?",
      encodeInstant(this.clock.now() - DAY),
    )!;
    return { count: row.n, last: row.last === null ? null : decodeInstant(row.last) };
  }
}

export class LandmarkStore {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {}

  private rows(cell: Position, status: 'FOUND' | 'FAILED') {
    return this.sql.all<{ id: string; occurredAt: string; json: string }>(
      `SELECT id, occurredAt, normalizedPayloadJson AS json FROM observations WHERE ${LIVE_LANDMARKS}
       AND json_extract(normalizedPayloadJson, '$.cell') = ? AND json_extract(normalizedPayloadJson, '$.status') = ?
       ORDER BY occurredAt DESC, id`,
      cellKey(cell),
      status,
    );
  }

  /** The newest landmarks found for a cell and the observation that holds them; null before any. */
  forCell(cell: Position): { landmarks: Landmark[]; observationId: string } | null {
    const [row] = this.rows(cell, 'FOUND');
    return row === undefined ? null : { landmarks: parseLandmarks(decodePayload(row.json).landmarks, cell), observationId: row.id };
  }

  failedAttempts(cell: Position): number {
    return this.rows(cell, 'FAILED').length;
  }

  /** A cell to look up: no answer from the last 90 days, and fewer than 3 failed attempts. */
  isPending(cell: Position): boolean {
    const [found] = this.rows(cell, 'FOUND');
    const fresh = found !== undefined && decodeInstant(found.occurredAt) >= this.clock.now() - LANDMARK_LOOKUP_POLICY.cacheDays * DAY;
    return !fresh && this.failedAttempts(cell) < LANDMARK_LOOKUP_POLICY.maxAttempts;
  }

  /** Records a lookup's outcome now. A found answer replaces the cell's earlier ones and its failures. */
  record(cell: Position, result: LandmarksResult): void {
    this.sql.atomic(() => {
      const observations = new ObservationRepository(this.sql, this.clock);
      if (result.kind === 'found') {
        [...this.rows(cell, 'FOUND'), ...this.rows(cell, 'FAILED')].forEach((r) => observations.delete(r.id));
      }
      observations.ingest(landmarksObservation(cell, result, this.clock.now()));
    });
  }

  /** The daily check: deletes the landmarks of every cell no live anchor uses (guardrail 8). */
  prune(liveCells: readonly Position[]): number {
    const live = new Set(liveCells.map(cellKey));
    return this.sql.atomic(() => {
      const observations = new ObservationRepository(this.sql, this.clock);
      const gone = this.sql
        .all<{ id: string; json: string }>(`SELECT id, normalizedPayloadJson AS json FROM observations WHERE ${LIVE_LANDMARKS}`)
        .filter((r) => !live.has(decodePayload(r.json).cell ?? ''));
      gone.forEach((r) => observations.delete(r.id));
      return gone.length;
    });
  }

  /** "Delete all visits" deletes every landmark lookup; answers stay until "Delete key places". */
  deleteLandmarks(): number {
    return this.deleteWhere(`${LIVE_LANDMARKS}`);
  }

  /** "Delete key places": every landmark lookup and every answer. */
  deleteKeyPlaces(): number {
    return this.sql.atomic(() => this.deleteLandmarks() + this.deleteWhere(`deletedAt IS NULL AND sourceType IN (${ANSWER_SOURCES})`));
  }

  /** Every live answer. */
  answers(): StoredKeyPlaceAnswer[] {
    return this.sql
      .all<{ id: string; sourceType: string; occurredAt: string; json: string }>(
        `SELECT id, sourceType, occurredAt, normalizedPayloadJson AS json FROM observations WHERE deletedAt IS NULL AND sourceType IN (${ANSWER_SOURCES}) ORDER BY occurredAt, id`,
      )
      .flatMap((r) => parseAnswer(r.id, r.sourceType, decodeInstant(r.occurredAt), decodePayload(r.json)) ?? []);
  }

  /**
   * Stores Yes, No or Not now for a key place and returns the answer's observation ID. Yes and No
   * replace an earlier Yes or No; each Not now is kept as its own dismissal, so the chat keeps its
   * exchange (docs/key-places-design.md, section 6.2).
   */
  answer(place: KeyPlace, answer: KeyPlaceAnswer): string {
    return this.sql.atomic(() => {
      const observations = new ObservationRepository(this.sql, this.clock);
      if (answer !== 'NOT_NOW') {
        this.answers()
          .filter((a) => a.keyPlaceId === place.id && a.answer !== 'NOT_NOW')
          .forEach((a) => observations.delete(a.observationId));
      }
      return this.ingestAnswer(place, answer);
    });
  }

  /**
   * "Forget this": deletes every answer about a key place, so no fact about the person remains, and
   * at the same time records a Not now from this moment, so OX asks again only after a purchase at a
   * linked place newer than the forgetting (docs/key-places-design.md, section 6.2).
   */
  forget(place: KeyPlace): number {
    return this.sql.atomic(() => {
      const observations = new ObservationRepository(this.sql, this.clock);
      const own = this.answers().filter((a) => a.keyPlaceId === place.id);
      own.forEach((a) => observations.delete(a.observationId));
      this.ingestAnswer(place, 'NOT_NOW', Math.max(place.lastPurchaseMillis, this.clock.now()));
      return own.length;
    });
  }

  private ingestAnswer(place: KeyPlace, answer: KeyPlaceAnswer, untilMillis?: number): string {
    const now = this.clock.now();
    // A deleted answer keeps its ID, so the next free sequence number makes this one new.
    let sequence = 0;
    while (this.sql.get('SELECT 1 FROM observations WHERE id = ?', answerObservation(place, answer, now, sequence, untilMillis).id) !== undefined) sequence++;
    return new ObservationRepository(this.sql, this.clock).ingest(answerObservation(place, answer, now, sequence, untilMillis));
  }

  private deleteWhere(condition: string): number {
    return this.sql.atomic(() => {
      const observations = new ObservationRepository(this.sql, this.clock);
      const ids = this.sql.all<{ id: string }>(`SELECT id FROM observations WHERE ${condition}`).map((r) => r.id);
      ids.forEach((id) => observations.delete(id));
      return ids.length;
    });
  }
}

/** What the person sees of each place: its name and its live purchases. */
export function placeSummaries(entries: readonly IntelligenceEntry[]): PlaceSummary[] {
  return entries
    .filter((e) => e.events.length > 0)
    .map((e) => ({
      merchantId: e.merchant.id,
      name: e.merchant.displayName,
      purchases: e.events.length,
      lastPurchaseMillis: Math.max(...e.events.map((v) => v.occurredAtMillis)),
      observationIds: e.observations.map((o) => o.candidate.id),
    }));
}

/**
 * The key places of personal memory: each place's map position (its anchor, or the one visit made
 * during an Apple Pay purchase there; owner decision of 6 November 2026), the landmarks stored for
 * that cell, and the answers.
 */
export function readKeyPlaces(store: LandmarkStore, pins: Iterable<PlacePin>, entries: readonly IntelligenceEntry[]): KeyPlacesResult {
  const placed: AnchoredPlace[] = [...pins].flatMap((p) => {
    const found = store.forCell(p);
    if (found === null) return [];
    return [{ merchantId: p.merchantId, latE4: p.latE4, lonE4: p.lonE4, landmarks: found.landmarks, observationIds: [...p.observationIds, found.observationId] }];
  });
  return keyPlaces(placed, placeSummaries(entries), store.answers());
}

/** Asks Apple Maps; implemented by the ox-places module, faked in tests. */
export type NearbyLandmarks = (decision: LandmarkLookupDecision, latE4: number, lonE4: number) => Promise<unknown>;

/**
 * Looks up the landmarks near each anchor cell, one lookup at a time (docs/key-places-design.md,
 * section 4.1). A cell answered in the last 90 days is not asked again; otherwise the check decides,
 * the decision is audited, and only an ALLOW reaches Apple Maps. A failure is retried on a later
 * run, at most 3 times in all.
 */
export class LandmarkLookupRunner {
  private running = false;

  constructor(
    private readonly store: LandmarkStore,
    private readonly audit: LandmarkLookupAudit,
    private readonly clock: Clock,
    /** Read fresh before each cell: visit recording and the "Find key places" switch. */
    private readonly switches: () => { recording: boolean; keyPlacesOn: boolean },
    /** The cells of personal memory's place positions now. */
    private readonly cells: () => readonly Position[],
    private readonly landmarks: NearbyLandmarks,
    private readonly wait: (ms: number) => Promise<void>,
  ) {}

  /** Cells answered in this run. Never runs twice at once. */
  async run(limit: number = LANDMARK_LOOKUP_POLICY.maxPerDay): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let answered = 0;
    try {
      const seen = new Set<string>();
      const cells = this.cells().filter((c) => !seen.has(cellKey(c)) && seen.add(cellKey(c)) !== undefined);
      for (const cell of cells.slice(0, limit)) {
        const { recording, keyPlacesOn } = this.switches();
        // Nothing is asked while either is off, so no request is attempted.
        if (!recording || !keyPlacesOn) break;
        if (!this.store.isPending(cell)) continue;
        const previous = this.audit.allowedToday().last;
        const gap = previous === null ? 0 : previous + LANDMARK_LOOKUP_POLICY.minSpacingMs - this.clock.now();
        if (gap > 0) await this.wait(gap);
        // The anchor may have gone while waiting.
        if (!this.cells().some((c) => cellKey(c) === cellKey(cell))) continue;
        const today = this.audit.allowedToday();
        const decision = evaluateLandmarkLookup(
          { purpose: 'LANDMARK_LOOKUP', destination: 'APPLE_MAPS', payload: 'PLACE_ANCHOR', latE4: cell.latE4, lonE4: cell.lonE4, radiusM: LANDMARK_LOOKUP_POLICY.radiusM },
          { personal: true, ...this.switches(), requestsToday: today.count, lastRequestAt: today.last, now: this.clock.now() },
        );
        // An unauditable decision throws here, before any request (fail closed).
        this.audit.record(decision);
        if (decision.kind !== 'ALLOW') break;
        let found: Landmark[] | null;
        try {
          found = validateLandmarks(await this.landmarks(decision, cell.latE4, cell.lonE4), cell);
        } catch {
          found = null;
        }
        if (found === null) {
          this.store.record(cell, { kind: 'failed', attempt: this.store.failedAttempts(cell) + 1 });
        } else {
          this.store.record(cell, { kind: 'found', landmarks: found });
          answered++;
        }
      }
    } finally {
      this.running = false;
    }
    return answered;
  }
}

/**
 * Keeps the chat in step with the key places (docs/key-places-design.md, section 6.1): appends each
 * due question once per round, removes key place messages with nothing behind them, and records the
 * person's one-tap answer with OX's fixed acknowledgement. Deterministic; no model is involved.
 */
export class KeyPlaceChat {
  constructor(
    private readonly store: LandmarkStore,
    private readonly messages: AgentConversationRepository,
  ) {}

  /** `ask` false holds new questions back while another question (about a place) is open. */
  sync(result: KeyPlacesResult, ask = true): void {
    const plan = planKeyPlaceChat(result, this.store.answers(), this.messages.messages());
    this.messages.remove(plan.remove);
    if (ask && plan.append.length > 0) this.messages.append(plan.append, { atEnd: true });
  }

  answer(place: KeyPlace, answer: KeyPlaceAnswer): void {
    const id = this.store.answer(place, answer);
    // The reply and the acknowledgement share one time, after everything else in the thread.
    this.messages.append(answerMessages(place, answer, id), { atEnd: true });
  }

  open(result: KeyPlacesResult): OpenQuestion[] {
    return openQuestions(result, this.store.answers(), this.messages.messages());
  }
}
