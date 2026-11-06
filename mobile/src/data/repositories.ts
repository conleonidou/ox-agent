import {
  validateDraft,
  type AgentMessage,
  type AgentMessageDraft,
  type AgentMessageKind,
  type AgentRole,
} from '../core/agent/message';
import { NegativeEventEngine, RelationshipEngine } from '../core/habits';
import {
  validateAlias,
  validateEvent,
  validateMerchant,
  validateObservationCandidate,
  validateRelationship,
  type EventType,
  type IntelligenceEntry,
  type Merchant,
  type MerchantAlias,
  type MerchantCatalog,
  type MerchantEvent,
  type MerchantRelationship,
  type NegativeEvent,
  type NegativeEventSeverity,
  type Observation,
  type ObservationCandidate,
  type RelationshipState,
  type RelationshipType,
  type Sensitivity,
  type SignalSource,
} from '../core/model';
import type { EgressAuditLog, EgressDecision, EgressRequest } from '../core/privacy';
import { fixedClock, type Clock } from '../core/time';
import { decodeInstant, decodeOptionalInstant, decodePayload, encodeInstant, encodePayload } from './codec';
import {
  GraphTransactions,
  type AgentMessageRow,
  type EventRow,
  type MerchantRow,
  type NegativeEventRow,
  type ObservationRow,
  type RelationshipRow,
} from './graph';
import type { Sql } from './sql';

/**
 * Life Graph repositories over SQLite, ported from the Kotlin reference (data:observations,
 * data:merchants, data:relationships). Reads are consistent snapshots; every write is one
 * transaction. IDs and time are injected so behaviour is reproducible.
 */

const EPOCH_START = encodeInstant(-62_135_596_800_000); // 0001-01-01T00:00:00Z

export class ObservationConflictError extends Error {
  constructor(id: string) {
    super(`Observation ID conflict: ${id}`);
  }
}

const unique = (ids: readonly string[]) => [...new Set(ids)];

function toObservation(row: ObservationRow): Observation {
  return {
    candidate: {
      id: row.id,
      source: row.sourceType as SignalSource,
      occurredAtMillis: decodeInstant(row.occurredAt),
      sourcePackage: row.sourcePackage,
      normalized: decodePayload(row.normalizedPayloadJson),
      confidence: row.confidence,
      sensitivity: row.sensitivity as Sensitivity,
    },
    receivedAtMillis: decodeInstant(row.receivedAt),
  };
}

function toMerchant(row: MerchantRow): Merchant {
  return {
    id: row.id,
    displayName: row.displayName,
    normalizedName: row.normalizedName,
    category: row.category,
    externalRef: row.externalRef,
    resolutionConfidence: row.resolutionConfidence,
    userConfirmed: row.userConfirmed === 1,
  };
}

function toEvent(row: EventRow, observationIds: string[]): MerchantEvent {
  return {
    id: row.id,
    merchantId: row.merchantId,
    occurredAtMillis: decodeInstant(row.occurredAt),
    eventType: row.eventType as EventType,
    amountMinor: row.amountMinor,
    currency: row.currency,
    confidence: row.confidence,
    observationIds,
  };
}

function toNegative(row: NegativeEventRow, observationIds: string[]): NegativeEvent {
  return {
    id: row.id,
    merchantId: row.merchantId,
    expectedAtMillis: decodeInstant(row.expectedAt),
    evaluatedAtMillis: decodeInstant(row.evaluatedAt),
    expectedIntervalHours: row.expectedIntervalHours,
    gapHours: row.gapHours,
    confidence: row.confidence,
    severity: row.severity as NegativeEventSeverity,
    observationIds,
  };
}

function readRelationship(tx: GraphTransactions, row: RelationshipRow): MerchantRelationship {
  const f = tx.features(row.merchantId);
  return {
    id: row.id,
    merchantId: row.merchantId,
    firstSeenAtMillis: decodeInstant(row.firstSeenAt),
    lastSeenAtMillis: decodeInstant(row.lastSeenAt),
    relationshipType: row.relationshipType as RelationshipType,
    state: row.relationshipState as RelationshipState,
    confidence: row.confidence,
    updatedAtMillis: decodeInstant(row.updatedAt),
    features: {
      eventCount30d: f.eventCount30d,
      eventCount90d: f.eventCount90d,
      eventCount365d: f.eventCount365d,
      medianIntervalHours: f.medianIntervalHours,
      intervalMadHours: f.intervalMadHours,
      dominantDayOfWeek: f.dominantDayOfWeek,
      regularityScore: f.regularityScore,
    },
    observationIds: tx.edges(row.id),
  };
}

export class ObservationRepository {
  private readonly tx: GraphTransactions;

  constructor(
    sql: Sql,
    private readonly clock: Clock,
    private readonly onDeleted: () => void = () => {},
  ) {
    this.tx = new GraphTransactions(sql);
  }

  /** Idempotent: re-ingesting identical content is a no-op; different content under the ID fails. */
  ingest(candidate: ObservationCandidate): string {
    validateObservationCandidate(candidate);
    const accepted = this.tx.ingest({
      id: candidate.id,
      sourceType: candidate.source,
      occurredAt: encodeInstant(candidate.occurredAtMillis),
      receivedAt: encodeInstant(this.clock.now()),
      sourcePackage: candidate.sourcePackage,
      rawTextCiphertext: null,
      normalizedPayloadJson: encodePayload(candidate.normalized),
      confidence: candidate.confidence,
      sensitivity: candidate.sensitivity,
      deletedAt: null,
    });
    if (!accepted) throw new ObservationConflictError(candidate.id);
    return candidate.id;
  }

  delete(id: string): void {
    this.tx.deleteObservation(id, encodeInstant(this.clock.now()));
    this.onDeleted();
  }

  recent(limit: number): Observation[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Limit must be 1..1000');
    return this.tx.recentObservations(limit).map(toObservation);
  }
}

export class MerchantRepository {
  private readonly tx: GraphTransactions;

  constructor(sql: Sql) {
    this.tx = new GraphTransactions(sql);
  }

  snapshot(): MerchantCatalog {
    const { merchants, aliases } = this.tx.merchantSnapshot();
    return {
      merchants: merchants.map(toMerchant),
      aliases: aliases.map((a) => ({
        normalizedAlias: a.normalizedAlias,
        merchantId: a.merchantId,
        version: a.version,
        userConfirmed: a.userConfirmed === 1,
      })),
    };
  }

  /** Explicit user correction; atomically confirms the target and replaces the alias. */
  confirmAlias(normalizedAlias: string, merchantId: string): void {
    this.tx.confirmAlias(normalizedAlias, merchantId);
  }

  /** Folds `fromId` into `intoId`; returns the observations to derive again (GraphTransactions.mergeMerchant). */
  merge(fromId: string, intoId: string): { observationId: string; confidence: number }[] {
    return this.tx.mergeMerchant(fromId, intoId);
  }

  save(merchant: Merchant): void {
    validateMerchant(merchant);
    this.tx.upsertMerchant({
      id: merchant.id,
      displayName: merchant.displayName,
      normalizedName: merchant.normalizedName,
      category: merchant.category,
      externalRef: merchant.externalRef ?? null,
      resolutionConfidence: merchant.resolutionConfidence,
      userConfirmed: merchant.userConfirmed ? 1 : 0,
    });
  }

  find(id: string): Merchant | null {
    const row = this.tx.findMerchant(id);
    return row === undefined ? null : toMerchant(row);
  }

  addAlias(alias: MerchantAlias): void {
    validateAlias(alias);
    this.tx.addAlias({
      normalizedAlias: alias.normalizedAlias,
      merchantId: alias.merchantId,
      version: alias.version ?? 1,
      userConfirmed: alias.userConfirmed ? 1 : 0,
    });
  }

  findByAlias(normalizedAlias: string): Merchant | null {
    const alias = this.tx.findAlias(normalizedAlias);
    return alias === undefined ? null : this.find(alias.merchantId);
  }
}

export class MerchantEventRepository {
  private readonly tx: GraphTransactions;

  constructor(
    sql: Sql,
    private readonly clock: Clock,
    private readonly onRecorded: (merchantId: string) => void = () => {},
  ) {
    this.tx = new GraphTransactions(sql);
  }

  /** Records the event with provenance and queues its merchant for recomputation. */
  record(event: MerchantEvent): void {
    validateEvent(event);
    this.tx.recordEvent(
      {
        id: event.id,
        merchantId: event.merchantId,
        occurredAt: encodeInstant(event.occurredAtMillis),
        eventType: event.eventType,
        amountMinor: event.amountMinor ?? null,
        currency: event.currency ?? null,
        confidence: event.confidence,
      },
      unique(event.observationIds),
      encodeInstant(this.clock.now()),
    );
    this.onRecorded(event.merchantId);
  }

  /** Events at or after `sinceMillis`, oldest first. */
  history(merchantId: string, sinceMillis: number): MerchantEvent[] {
    return this.tx.atomic(() =>
      this.tx.eventsSince(merchantId, encodeInstant(sinceMillis)).map((row) => toEvent(row, this.tx.edges(row.id))),
    );
  }
}

export class RelationshipRepository {
  private readonly tx: GraphTransactions;

  constructor(sql: Sql) {
    this.tx = new GraphTransactions(sql);
  }

  /** Most recently seen first; one consistent snapshot of relationships, features and provenance. */
  all(): MerchantRelationship[] {
    return this.tx.atomic(() => this.tx.relationships().map((row) => readRelationship(this.tx, row)));
  }

  one(merchantId: string): MerchantRelationship | null {
    return this.tx.atomic(() => {
      const row = this.tx.findRelationship(merchantId);
      return row === undefined ? null : readRelationship(this.tx, row);
    });
  }

  replace(relationship: MerchantRelationship): void {
    validateRelationship(relationship);
    const r = relationship;
    const f = r.features;
    this.tx.replaceRelationship(
      {
        merchantId: r.merchantId,
        id: r.id,
        firstSeenAt: encodeInstant(r.firstSeenAtMillis),
        lastSeenAt: encodeInstant(r.lastSeenAtMillis),
        relationshipType: r.relationshipType,
        relationshipState: r.state,
        confidence: r.confidence,
        updatedAt: encodeInstant(r.updatedAtMillis),
      },
      {
        merchantId: r.merchantId,
        eventCount30d: f.eventCount30d,
        eventCount90d: f.eventCount90d,
        eventCount365d: f.eventCount365d,
        medianIntervalHours: f.medianIntervalHours,
        intervalMadHours: f.intervalMadHours,
        dominantDayOfWeek: f.dominantDayOfWeek,
        regularityScore: f.regularityScore,
      },
      unique(r.observationIds),
    );
  }
}

/** Recomputes a merchant's relationship and negative event from its stored history, atomically. */
export class HabitRecomputation {
  private readonly tx: GraphTransactions;

  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
  ) {
    this.tx = new GraphTransactions(sql);
  }

  recompute(merchantId: string): void {
    this.tx.recomputeMerchant(merchantId, () => {
      const now = this.clock.now();
      const history = new MerchantEventRepository(this.sql, this.clock).history(merchantId, decodeInstant(EPOCH_START));
      const analysis = new RelationshipEngine(fixedClock(now)).evaluate(merchantId, history);
      const negative = new NegativeEventEngine().evaluate(analysis);
      this.tx.clearAnalysis(merchantId);
      if (analysis !== null) new RelationshipRepository(this.sql).replace(analysis.relationship);
      if (negative !== null) {
        this.tx.replaceNegative(
          {
            id: negative.id,
            merchantId,
            expectedAt: encodeInstant(negative.expectedAtMillis),
            evaluatedAt: encodeInstant(negative.evaluatedAtMillis),
            expectedIntervalHours: negative.expectedIntervalHours,
            gapHours: negative.gapHours,
            confidence: negative.confidence,
            severity: negative.severity,
          },
          unique(negative.observationIds),
        );
      }
    });
  }

  recomputeAll(): void {
    this.tx.merchantSnapshot().merchants.forEach((m) => this.recompute(m.id));
  }

  recomputePending(): void {
    this.tx.pending().forEach((p) => this.recompute(p.merchantId));
  }

  negativeEvents(): NegativeEvent[] {
    return this.tx.atomic(() => this.tx.negatives().map((row) => toNegative(row, this.tx.edges(row.id))));
  }
}

export type { IntelligenceEntry };

export class IntelligenceRepository {
  private readonly tx: GraphTransactions;

  constructor(sql: Sql) {
    this.tx = new GraphTransactions(sql);
  }

  /**
   * Each relationship with the events and live observations that support it. Events recorded after
   * the relationship was computed (still pending) are excluded, so a conclusion is never shown next
   * to evidence it did not consider.
   */
  snapshot(): IntelligenceEntry[] {
    return this.tx.atomic(() =>
      this.tx.relationships().map((row) => {
        const relationship = readRelationship(this.tx, row);
        const sources = new Set(relationship.observationIds);
        const merchant = this.tx.findMerchant(row.merchantId);
        if (merchant === undefined) throw new Error(`Relationship without merchant ${row.merchantId}`);
        const negative = this.tx.findNegative(row.merchantId);
        return {
          merchant: toMerchant(merchant),
          relationship,
          events: this.tx
            .eventsSince(row.merchantId, EPOCH_START)
            .map((e) => toEvent(e, this.tx.edges(e.id)))
            .filter((e) => e.observationIds.some((id) => sources.has(id))),
          observations: relationship.observationIds
            .map((id) => this.tx.findObservation(id))
            .filter((o): o is ObservationRow => o !== undefined && o.deletedAt === null)
            .map(toObservation),
          negativeEvent: negative === undefined ? null : toNegative(negative, this.tx.edges(negative.id)),
        };
      }),
    );
  }
}

/**
 * Local conversation store. Merchant-bound agent messages are provenance-backed derived records, so
 * deleting a supporting observation or the merchant removes them.
 */
export class AgentConversationRepository {
  private readonly tx: GraphTransactions;

  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {
    this.tx = new GraphTransactions(sql);
  }

  /** The whole thread, oldest first. */
  messages(): AgentMessage[] {
    return this.sql.all<AgentMessageRow>('SELECT * FROM agent_messages ORDER BY createdAt, rowid').map(toMessage);
  }

  /**
   * Appends atomically, all at one time; drafts whose topic already exists are skipped. With
   * `atEnd`, that time is also after the newest message, so the drafts sort last even where earlier
   * messages carry later times (the sample's fixed clock).
   */
  append(drafts: readonly AgentMessageDraft[], options: { atEnd?: boolean } = {}): void {
    drafts.forEach(validateDraft);
    let at = this.clock.now();
    if (options.atEnd) {
      const newest = this.sql.get<{ last: string | null }>('SELECT MAX(createdAt) AS last FROM agent_messages')!.last;
      if (newest !== null) at = Math.max(at, decodeInstant(newest) + 1);
    }
    const now = encodeInstant(at);
    this.tx.appendAgentMessages(
      drafts.map((d) => {
        const id = `agent-message:${this.newId()}`;
        const merchantId = d.merchantId ?? null;
        return [
          {
            id,
            derivedId: merchantId !== null ? id : null,
            role: d.role,
            kind: d.kind,
            text: d.text,
            merchantId,
            topic: d.topic ?? null,
            modelPhrased: d.modelPhrased ? 1 : 0,
            createdAt: now,
            notifiedAt: null,
          },
          unique(d.evidence ?? []),
        ];
      }),
    );
  }

  /**
   * Removes messages whose basis is gone (a key place's question or answer, for example). A message
   * bound to a merchant goes with its derived record, which also drops its provenance edges.
   */
  remove(ids: readonly string[]): void {
    this.sql.atomic(() => {
      for (const id of ids) {
        const row = this.sql.get<{ derivedId: string | null }>('SELECT derivedId FROM agent_messages WHERE id = ?', id);
        if (row === undefined) continue;
        if (row.derivedId !== null) this.sql.run('DELETE FROM derived_records WHERE id = ?', row.derivedId);
        this.sql.run('DELETE FROM agent_messages WHERE id = ?', id);
      }
    });
  }

  /** The latest `limit` messages, oldest first. */
  recent(limit: number): AgentMessage[] {
    return this.sql
      .all<AgentMessageRow>('SELECT * FROM agent_messages ORDER BY createdAt DESC, rowid DESC LIMIT ?', limit)
      .reverse()
      .map(toMessage);
  }

  /** Agent messages of `kinds` created at or after `sinceMillis` that were never shown as a notification. */
  unnotified(kinds: readonly AgentMessageKind[], sinceMillis: number): AgentMessage[] {
    const list = [...new Set(kinds)];
    if (list.length === 0) return [];
    return this.sql
      .all<AgentMessageRow>(
        `SELECT * FROM agent_messages WHERE role = 'AGENT' AND kind IN (${list.map(() => '?').join(', ')}) AND notifiedAt IS NULL AND createdAt >= ? ORDER BY createdAt, rowid`,
        ...list,
        encodeInstant(sinceMillis),
      )
      .map(toMessage);
  }

  /** Records the first notification time; later calls leave it unchanged. */
  markNotified(id: string): void {
    this.sql.run(
      'UPDATE agent_messages SET notifiedAt = ? WHERE id = ? AND notifiedAt IS NULL',
      encodeInstant(this.clock.now()),
      id,
    );
  }

  notifiedAt(id: string): number | null {
    const row = this.sql.get<AgentMessageRow>('SELECT * FROM agent_messages WHERE id = ?', id);
    return row === undefined ? null : decodeOptionalInstant(row.notifiedAt);
  }
}

function toMessage(row: AgentMessageRow): AgentMessage {
  return {
    id: row.id,
    role: row.role as AgentRole,
    kind: row.kind as AgentMessageKind,
    text: row.text,
    merchantId: row.merchantId,
    topic: row.topic,
    modelPhrased: row.modelPhrased === 1,
    createdAtMillis: decodeInstant(row.createdAt),
  };
}

export type EgressAuditRecord = Readonly<{
  id: string;
  occurredAtMillis: number;
  purpose: string;
  destinationClass: string;
  payloadClass: string;
  decision: string;
  reasonCode: string;
  campaignId: string | null;
}>;

/**
 * Persists gate decisions to egress_audit. Only policy metadata is written: payload digests and
 * consent receipt IDs stay out of the audit so it cannot be joined back to a reviewed summary. Each
 * record gets a fresh ID; the table rejects ID reuse, so rows are never overwritten.
 */
export class SqlEgressAuditLog implements EgressAuditLog {
  constructor(
    private readonly sql: Sql,
    private readonly clock: Clock,
    private readonly newId: () => string,
  ) {}

  async record(request: EgressRequest, decision: EgressDecision): Promise<void> {
    this.insert({
      id: this.newId(),
      occurredAtMillis: this.clock.now(),
      purpose: request.purpose,
      destinationClass: request.destination,
      payloadClass: request.payloadClass,
      decision: decision.kind,
      reasonCode: decision.reason,
      campaignId: request.campaignId ?? null,
    });
  }

  insert(r: EgressAuditRecord): void {
    this.sql.run(
      'INSERT INTO egress_audit (id, occurredAt, purpose, destinationClass, payloadClass, decision, reasonCode, campaignId) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      r.id,
      encodeInstant(r.occurredAtMillis),
      r.purpose,
      r.destinationClass,
      r.payloadClass,
      r.decision,
      r.reasonCode,
      r.campaignId,
    );
  }

  recent(limit: number): EgressAuditRecord[] {
    return this.sql
      .all<{ id: string; occurredAt: string; purpose: string; destinationClass: string; payloadClass: string; decision: string; reasonCode: string; campaignId: string | null }>(
        'SELECT * FROM egress_audit ORDER BY occurredAt DESC, id LIMIT ?',
        limit,
      )
      .map((r) => ({ ...r, occurredAtMillis: decodeInstant(r.occurredAt) }))
      .map(({ occurredAt: _, ...r }) => r);
  }
}
