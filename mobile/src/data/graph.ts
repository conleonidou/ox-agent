import { isBlank } from '../core/model';
import type { Sql } from './sql';

/**
 * Atomic persistence constraints of the Life Graph, ported from the Kotlin reference
 * (core:database GraphTransactions and DAOs) with the same SQL. Not merchant scoring or inference.
 *
 * Derived records (events, relationships, negative events, merchant-bound agent messages) each own a
 * row in derived_records with provenance edges to the observations they rely on. Deleting an
 * observation deletes every derived record that cites it (cascading to its typed row), tombstones
 * the observation and queues affected merchants for recomputation, in one transaction.
 */

export type ObservationRow = {
  id: string;
  sourceType: string;
  occurredAt: string;
  receivedAt: string;
  sourcePackage: string | null;
  rawTextCiphertext: Uint8Array | null;
  normalizedPayloadJson: string;
  confidence: number;
  sensitivity: string;
  deletedAt: string | null;
};

export type MerchantRow = {
  id: string;
  displayName: string;
  normalizedName: string;
  category: string | null;
  externalRef: string | null;
  resolutionConfidence: number;
  userConfirmed: number;
};

export type AliasRow = { normalizedAlias: string; merchantId: string; version: number; userConfirmed: number };

export type DerivedRecordRow = { id: string; kind: string; merchantId: string };

export type EventRow = {
  id: string;
  merchantId: string;
  occurredAt: string;
  eventType: string;
  amountMinor: number | null;
  currency: string | null;
  confidence: number;
};

export type RelationshipRow = {
  merchantId: string;
  id: string;
  firstSeenAt: string;
  lastSeenAt: string;
  relationshipType: string;
  relationshipState: string;
  confidence: number;
  updatedAt: string;
};

export type FeaturesRow = {
  merchantId: string;
  eventCount30d: number;
  eventCount90d: number;
  eventCount365d: number;
  medianIntervalHours: number | null;
  intervalMadHours: number | null;
  dominantDayOfWeek: number | null;
  regularityScore: number;
};

export type NegativeEventRow = {
  id: string;
  merchantId: string;
  expectedAt: string;
  evaluatedAt: string;
  expectedIntervalHours: number;
  gapHours: number;
  confidence: number;
  severity: string;
};

export type AgentMessageRow = {
  id: string;
  derivedId: string | null;
  role: string;
  kind: string;
  text: string;
  merchantId: string | null;
  topic: string | null;
  modelPhrased: number;
  createdAt: string;
  notifiedAt: string | null;
};

export type PendingRow = { merchantId: string; requestedAt: string };

function require(condition: boolean, message = 'Invalid argument'): asserts condition {
  if (!condition) throw new RangeError(message);
}

const values = (n: number) => Array.from({ length: n }, () => '?').join(', ');

export class GraphTransactions {
  constructor(readonly sql: Sql) {}

  atomic<T>(block: () => T): T {
    return this.sql.atomic(block);
  }

  // Queries (DAO equivalents).

  findObservation(id: string): ObservationRow | undefined {
    return this.sql.get<ObservationRow>('SELECT * FROM observations WHERE id = ?', id);
  }

  recentObservations(limit: number): ObservationRow[] {
    return this.sql.all<ObservationRow>(
      'SELECT * FROM observations WHERE deletedAt IS NULL ORDER BY occurredAt DESC, id ASC LIMIT ?',
      limit,
    );
  }

  findMerchant(id: string): MerchantRow | undefined {
    return this.sql.get<MerchantRow>('SELECT * FROM merchants WHERE id = ?', id);
  }

  findAlias(alias: string): AliasRow | undefined {
    return this.sql.get<AliasRow>('SELECT * FROM merchant_aliases WHERE normalizedAlias = ?', alias);
  }

  merchantSnapshot(): { merchants: MerchantRow[]; aliases: AliasRow[] } {
    return this.atomic(() => ({
      merchants: this.sql.all<MerchantRow>('SELECT * FROM merchants ORDER BY id'),
      aliases: this.sql.all<AliasRow>('SELECT * FROM merchant_aliases ORDER BY normalizedAlias'),
    }));
  }

  upsertMerchant(m: MerchantRow): void {
    this.sql.run(
      'INSERT INTO merchants (id, displayName, normalizedName, category, externalRef, resolutionConfidence, userConfirmed) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET displayName = excluded.displayName, normalizedName = excluded.normalizedName, category = excluded.category, ' +
        'externalRef = excluded.externalRef, resolutionConfidence = excluded.resolutionConfidence, userConfirmed = excluded.userConfirmed',
      m.id,
      m.displayName,
      m.normalizedName,
      m.category,
      m.externalRef,
      m.resolutionConfidence,
      m.userConfirmed,
    );
  }

  eventsSince(merchantId: string, since: string): EventRow[] {
    return this.sql.all<EventRow>(
      'SELECT * FROM merchant_events WHERE merchantId = ? AND occurredAt >= ? ORDER BY occurredAt, id',
      merchantId,
      since,
    );
  }

  /** Source observation IDs of a derived record, in key order. */
  edges(derivedId: string): string[] {
    return this.sql
      .all<{ sourceId: string }>('SELECT sourceId FROM provenance_edges WHERE derivedId = ? ORDER BY sourceId', derivedId)
      .map((e) => e.sourceId);
  }

  record(id: string): DerivedRecordRow | undefined {
    return this.sql.get<DerivedRecordRow>('SELECT * FROM derived_records WHERE id = ?', id);
  }

  relationships(): RelationshipRow[] {
    return this.sql.all<RelationshipRow>('SELECT * FROM relationships ORDER BY lastSeenAt DESC, merchantId');
  }

  findRelationship(merchantId: string): RelationshipRow | undefined {
    return this.sql.get<RelationshipRow>('SELECT * FROM relationships WHERE merchantId = ?', merchantId);
  }

  features(merchantId: string): FeaturesRow {
    const row = this.sql.get<FeaturesRow>('SELECT * FROM relationship_features WHERE merchantId = ?', merchantId);
    if (row === undefined) throw new Error(`Relationship ${merchantId} has no features`);
    return row;
  }

  negatives(): NegativeEventRow[] {
    return this.sql.all<NegativeEventRow>('SELECT * FROM negative_events ORDER BY merchantId');
  }

  findNegative(merchantId: string): NegativeEventRow | undefined {
    return this.sql.get<NegativeEventRow>('SELECT * FROM negative_events WHERE merchantId = ?', merchantId);
  }

  pending(): PendingRow[] {
    return this.sql.all<PendingRow>('SELECT * FROM pending_recomputations ORDER BY requestedAt, merchantId');
  }

  enqueue(merchantId: string, requestedAt: string): void {
    this.sql.run(
      'INSERT INTO pending_recomputations (merchantId, requestedAt) VALUES (?, ?) ON CONFLICT(merchantId) DO UPDATE SET requestedAt = excluded.requestedAt',
      merchantId,
      requestedAt,
    );
  }

  // Transactions (GraphTransactions equivalents).

  recomputeMerchant(merchantId: string, block: () => void): void {
    this.atomic(() => {
      require(this.findMerchant(merchantId) !== undefined, 'Unknown merchant');
      block();
      this.sql.run('DELETE FROM pending_recomputations WHERE merchantId = ?', merchantId);
    });
  }

  clearAnalysis(merchantId: string): void {
    this.sql.run(
      "DELETE FROM derived_records WHERE merchantId = ? AND kind IN ('RELATIONSHIP', 'NEGATIVE_EVENT')",
      merchantId,
    );
  }

  replaceNegative(event: NegativeEventRow, sources: readonly string[]): void {
    this.atomic(() => {
      this.requireSources(sources);
      this.insertRecord(event.id, 'NEGATIVE_EVENT', event.merchantId);
      this.sql.run(
        `INSERT INTO negative_events (id, merchantId, expectedAt, evaluatedAt, expectedIntervalHours, gapHours, confidence, severity) VALUES (${values(8)})`,
        event.id,
        event.merchantId,
        event.expectedAt,
        event.evaluatedAt,
        event.expectedIntervalHours,
        event.gapHours,
        event.confidence,
        event.severity,
      );
      this.insertEdges(event.id, sources);
    });
  }

  /** Explicit user correction: atomically confirms the target merchant and versions the alias. */
  confirmAlias(normalizedAlias: string, merchantId: string): void {
    this.atomic(() => {
      require(!isBlank(normalizedAlias), 'Blank alias');
      const merchant = this.findMerchant(merchantId);
      require(merchant !== undefined, 'Unknown merchant');
      const existing = this.findAlias(normalizedAlias);
      const version =
        existing === undefined
          ? 1
          : existing.merchantId === merchantId && existing.userConfirmed === 1
            ? existing.version
            : existing.version + 1;
      require(Number.isSafeInteger(version) && version <= 2_147_483_647, 'Alias version overflow');
      this.upsertMerchant({ ...merchant, userConfirmed: 1 });
      this.sql.run(
        'INSERT INTO merchant_aliases (normalizedAlias, merchantId, version, userConfirmed) VALUES (?, ?, ?, 1) ' +
          'ON CONFLICT(normalizedAlias) DO UPDATE SET merchantId = excluded.merchantId, version = excluded.version, userConfirmed = excluded.userConfirmed',
        normalizedAlias,
        merchantId,
        version,
      );
    });
  }

  /**
   * "Same place as…": the user says `fromId` is `intoId`. Its names become user-confirmed aliases of
   * `intoId`, then the merchant is removed, which deletes everything derived from it (events,
   * relationship, missed purchases, messages, provenance). Returns the purchase observations its
   * events cited, with their confidence, so the caller can derive them again under `intoId`.
   */
  mergeMerchant(fromId: string, intoId: string): { observationId: string; confidence: number }[] {
    return this.atomic(() => {
      require(fromId !== intoId, 'Same merchant');
      const from = this.findMerchant(fromId);
      require(from !== undefined && this.findMerchant(intoId) !== undefined, 'Unknown merchant');
      const sources = this.sql.all<{ observationId: string; confidence: number }>(
        `SELECT p.sourceId AS observationId, e.confidence AS confidence FROM merchant_events e
           JOIN provenance_edges p ON p.derivedId = e.id WHERE e.merchantId = ? ORDER BY p.sourceId`,
        fromId,
      );
      const names = new Set([
        from.normalizedName,
        ...this.sql.all<{ normalizedAlias: string }>('SELECT normalizedAlias FROM merchant_aliases WHERE merchantId = ?', fromId).map((a) => a.normalizedAlias),
      ]);
      for (const name of names) if (!isBlank(name)) this.confirmAlias(name, intoId);
      this.sql.run('DELETE FROM derived_records WHERE merchantId = ?', fromId);
      this.sql.run('DELETE FROM merchants WHERE id = ?', fromId);
      return sources;
    });
  }

  /** Returns false (and writes nothing) when the ID exists with different content or is deleted. */
  ingest(row: ObservationRow): boolean {
    return this.atomic(() => {
      require(row.rawTextCiphertext === null && row.deletedAt === null);
      const existing = this.findObservation(row.id);
      if (existing === undefined) {
        this.sql.run(
          `INSERT INTO observations (id, sourceType, occurredAt, receivedAt, sourcePackage, rawTextCiphertext, normalizedPayloadJson, confidence, sensitivity, deletedAt) VALUES (${values(10)})`,
          row.id,
          row.sourceType,
          row.occurredAt,
          row.receivedAt,
          row.sourcePackage,
          null,
          row.normalizedPayloadJson,
          row.confidence,
          row.sensitivity,
          null,
        );
        return true;
      }
      return (
        existing.deletedAt === null &&
        existing.rawTextCiphertext === null &&
        existing.sourceType === row.sourceType &&
        existing.occurredAt === row.occurredAt &&
        existing.sourcePackage === row.sourcePackage &&
        existing.normalizedPayloadJson === row.normalizedPayloadJson &&
        existing.confidence === row.confidence &&
        existing.sensitivity === row.sensitivity
      );
    });
  }

  /** Tombstones the observation (scrubbing its content and timing) and invalidates what cites it. */
  deleteObservation(id: string, at: string): void {
    this.atomic(() => {
      const existing = this.findObservation(id);
      if (existing === undefined || existing.deletedAt !== null) return;
      const merchants = this.sql
        .all<{ merchantId: string }>(
          'SELECT DISTINCT merchantId FROM derived_records JOIN provenance_edges ON derived_records.id = provenance_edges.derivedId WHERE sourceId = ?',
          id,
        )
        .map((r) => r.merchantId);
      this.sql.run('DELETE FROM derived_records WHERE id IN (SELECT derivedId FROM provenance_edges WHERE sourceId = ?)', id);
      this.sql.run(
        "UPDATE observations SET deletedAt = ?, occurredAt = ?, receivedAt = ?, sourceType = 'DELETED', sensitivity = 'PERSONAL', normalizedPayloadJson = '{}', rawTextCiphertext = NULL, sourcePackage = NULL, confidence = 0 WHERE id = ? AND deletedAt IS NULL",
        at,
        at,
        at,
        id,
      );
      merchants.forEach((merchantId) => this.enqueue(merchantId, at));
    });
  }

  addAlias(alias: AliasRow): void {
    this.atomic(() => {
      const existing = this.findAlias(alias.normalizedAlias);
      require(
        existing === undefined ||
          (existing.merchantId === alias.merchantId &&
            existing.version === alias.version &&
            existing.userConfirmed === alias.userConfirmed),
        'Alias already exists; explicit corrections must use confirmAlias',
      );
      if (existing === undefined) {
        this.sql.run(
          'INSERT INTO merchant_aliases (normalizedAlias, merchantId, version, userConfirmed) VALUES (?, ?, ?, ?)',
          alias.normalizedAlias,
          alias.merchantId,
          alias.version,
          alias.userConfirmed,
        );
      }
    });
  }

  recordEvent(event: EventRow, sources: readonly string[], requestedAt: string | null = null): void {
    this.atomic(() => {
      this.requireSources(sources);
      this.insertRecord(event.id, 'EVENT', event.merchantId);
      this.sql.run(
        `INSERT INTO merchant_events (id, merchantId, occurredAt, eventType, amountMinor, currency, confidence) VALUES (${values(7)})`,
        event.id,
        event.merchantId,
        event.occurredAt,
        event.eventType,
        event.amountMinor,
        event.currency,
        event.confidence,
      );
      this.insertEdges(event.id, sources);
      if (requestedAt !== null) this.enqueue(event.merchantId, requestedAt);
    });
  }

  replaceRelationship(relationship: RelationshipRow, features: FeaturesRow, sources: readonly string[]): void {
    this.atomic(() => {
      require(relationship.merchantId === features.merchantId);
      this.requireSources(sources);
      const previous = this.findRelationship(relationship.merchantId);
      const claimed = this.record(relationship.id);
      require(
        claimed === undefined || (previous?.id === relationship.id && claimed.kind === 'RELATIONSHIP'),
        'Derived ID already used',
      );
      if (previous !== undefined) this.sql.run('DELETE FROM derived_records WHERE id = ?', previous.id);
      this.insertRecord(relationship.id, 'RELATIONSHIP', relationship.merchantId);
      const r = relationship;
      this.sql.run(
        `INSERT INTO relationships (merchantId, id, firstSeenAt, lastSeenAt, relationshipType, relationshipState, confidence, updatedAt) VALUES (${values(8)}) ` +
          'ON CONFLICT(merchantId) DO UPDATE SET id = excluded.id, firstSeenAt = excluded.firstSeenAt, lastSeenAt = excluded.lastSeenAt, relationshipType = excluded.relationshipType, ' +
          'relationshipState = excluded.relationshipState, confidence = excluded.confidence, updatedAt = excluded.updatedAt',
        r.merchantId,
        r.id,
        r.firstSeenAt,
        r.lastSeenAt,
        r.relationshipType,
        r.relationshipState,
        r.confidence,
        r.updatedAt,
      );
      const f = features;
      this.sql.run(
        `INSERT INTO relationship_features (merchantId, eventCount30d, eventCount90d, eventCount365d, medianIntervalHours, intervalMadHours, dominantDayOfWeek, regularityScore) VALUES (${values(8)}) ` +
          'ON CONFLICT(merchantId) DO UPDATE SET eventCount30d = excluded.eventCount30d, eventCount90d = excluded.eventCount90d, eventCount365d = excluded.eventCount365d, ' +
          'medianIntervalHours = excluded.medianIntervalHours, intervalMadHours = excluded.intervalMadHours, dominantDayOfWeek = excluded.dominantDayOfWeek, regularityScore = excluded.regularityScore',
        f.merchantId,
        f.eventCount30d,
        f.eventCount90d,
        f.eventCount365d,
        f.medianIntervalHours,
        f.intervalMadHours,
        f.dominantDayOfWeek,
        f.regularityScore,
      );
      this.insertEdges(relationship.id, sources);
    });
  }

  /**
   * Appends conversation messages atomically. A message whose topic already exists is skipped, so
   * proactive sends are idempotent. Merchant-bound messages become derived records with provenance
   * edges to live observations; their deletion propagates through deleteObservation.
   */
  appendAgentMessages(messages: readonly [AgentMessageRow, readonly string[]][]): void {
    this.atomic(() => {
      for (const [message, sources] of messages) {
        if (message.topic !== null && this.sql.get('SELECT 1 AS found FROM agent_messages WHERE topic = ?', message.topic)) {
          continue;
        }
        if (message.merchantId !== null) {
          require(message.derivedId === message.id);
          require(this.findMerchant(message.merchantId) !== undefined, 'Unknown merchant');
          this.requireSources(sources);
          this.insertRecord(message.id, 'AGENT_MESSAGE', message.merchantId);
        } else {
          require(message.derivedId === null && sources.length === 0);
        }
        const m = message;
        this.sql.run(
          `INSERT INTO agent_messages (id, derivedId, role, kind, text, merchantId, topic, modelPhrased, createdAt, notifiedAt) VALUES (${values(10)})`,
          m.id,
          m.derivedId,
          m.role,
          m.kind,
          m.text,
          m.merchantId,
          m.topic,
          m.modelPhrased,
          m.createdAt,
          m.notifiedAt,
        );
        if (message.merchantId !== null) this.insertEdges(message.id, sources);
      }
    });
  }

  private insertRecord(id: string, kind: string, merchantId: string): void {
    this.sql.run('INSERT INTO derived_records (id, kind, merchantId) VALUES (?, ?, ?)', id, kind, merchantId);
  }

  private insertEdges(derivedId: string, sources: readonly string[]): void {
    for (const sourceId of sources) {
      this.sql.run(
        "INSERT INTO provenance_edges (derivedId, sourceId, sourceKind) VALUES (?, ?, 'OBSERVATION')",
        derivedId,
        sourceId,
      );
    }
  }

  private requireSources(sources: readonly string[]): void {
    require(sources.length > 0, 'Derived records require provenance');
    for (const id of sources) {
      const source = this.findObservation(id);
      require(source !== undefined && source.deletedAt === null, 'Missing or deleted source observation');
    }
  }
}
