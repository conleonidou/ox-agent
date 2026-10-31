import golden from '../../test/golden/storage.json';
import { nodeSqlite } from '../../test/node-sqlite';
import type { AgentMessage, AgentMessageDraft, AgentMessageKind } from '../core/agent/message';
import type {
  EventType,
  Merchant,
  MerchantEvent,
  MerchantRelationship,
  NegativeEvent,
  Observation,
  RelationshipState,
  RelationshipType,
  Sensitivity,
  SignalSource,
} from '../core/model';
import { fixedClock } from '../core/time';
import { decodeInstant, decodePayload } from './codec';
import { GraphTransactions } from './graph';
import {
  AgentConversationRepository,
  HabitRecomputation,
  IntelligenceRepository,
  MerchantEventRepository,
  MerchantRepository,
  ObservationRepository,
  RelationshipRepository,
  SqlEgressAuditLog,
} from './repositories';
import { SCHEMA_VERSION, openLifeGraph } from './schema';
import type { Sql, SqlValue } from './sql';

/**
 * Replays the operation log recorded from the Room reference (StorageGoldenExport) and requires the
 * same failures, the same results and the same table contents after every step.
 */

type Op = Record<string, unknown> & { op: string };
type Step = { op: Op; error: boolean; result: unknown; tables: Record<string, unknown[][]> | null };

const steps = golden.steps as unknown as Step[];
const num = (v: unknown) => v as number;
const str = (v: unknown) => v as string;
const strs = (v: unknown) => v as string[];
const sorted = (ids: readonly string[]) => [...ids].sort();

const obsRow = (o: Observation) => [
  o.candidate.id,
  o.candidate.source,
  o.candidate.occurredAtMillis,
  o.candidate.sourcePackage,
  Object.entries(o.candidate.normalized).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  o.candidate.confidence,
  o.candidate.sensitivity,
  o.receivedAtMillis,
];
const eventRow = (e: MerchantEvent) => [
  e.id,
  e.merchantId,
  e.occurredAtMillis,
  e.eventType,
  e.amountMinor ?? null,
  e.currency ?? null,
  e.confidence,
  sorted(e.observationIds),
];
const relationshipRow = (r: MerchantRelationship) => [
  r.id,
  r.merchantId,
  r.firstSeenAtMillis,
  r.lastSeenAtMillis,
  r.relationshipType,
  r.state,
  r.confidence,
  r.updatedAtMillis,
  [
    r.features.eventCount30d,
    r.features.eventCount90d,
    r.features.eventCount365d,
    r.features.medianIntervalHours,
    r.features.intervalMadHours,
    r.features.dominantDayOfWeek,
    r.features.regularityScore,
  ],
  sorted(r.observationIds),
];
const negativeRow = (n: NegativeEvent) => [
  n.id,
  n.merchantId,
  n.expectedAtMillis,
  n.evaluatedAtMillis,
  n.expectedIntervalHours,
  n.gapHours,
  n.confidence,
  n.severity,
  sorted(n.observationIds),
];
const merchantRow = (m: Merchant) => [
  m.id,
  m.displayName,
  m.normalizedName,
  m.category,
  m.externalRef ?? null,
  m.resolutionConfidence,
  m.userConfirmed ?? false,
];
const messageRow = (m: AgentMessage) => [
  m.id,
  m.role,
  m.kind,
  m.text,
  m.merchantId,
  m.topic,
  m.modelPhrased,
  m.createdAtMillis,
];

function run(sql: Sql, o: Op): unknown {
  const clock = fixedClock(num(o.now ?? 0));
  const observations = new ObservationRepository(sql, clock);
  const merchants = new MerchantRepository(sql);
  const relationships = new RelationshipRepository(sql);
  const habits = new HabitRecomputation(sql, clock);
  const conversation = (ids: string[] = []) => new AgentConversationRepository(sql, clock, () => ids.shift()!);
  switch (o.op) {
    case 'saveMerchant':
      return merchants.save({
        id: str(o.id),
        displayName: str(o.displayName),
        normalizedName: str(o.normalizedName),
        category: o.category as string | null,
        resolutionConfidence: num(o.resolutionConfidence),
      });
    case 'ingest':
      return observations.ingest({
        id: str(o.id),
        source: o.source as SignalSource,
        occurredAtMillis: num(o.occurredAt),
        sourcePackage: o.sourcePackage as string | null,
        normalized: o.normalized as Record<string, string>,
        confidence: num(o.confidence),
        sensitivity: o.sensitivity as Sensitivity,
      });
    case 'delete':
      return observations.delete(str(o.id));
    case 'recent':
      return observations.recent(num(o.limit)).map(obsRow);
    case 'record':
      return new MerchantEventRepository(sql, clock).record({
        id: str(o.id),
        merchantId: str(o.merchantId),
        occurredAtMillis: num(o.occurredAt),
        eventType: o.eventType as EventType,
        amountMinor: o.amountMinor as number | null,
        currency: o.currency as string | null,
        confidence: num(o.confidence),
        observationIds: strs(o.sources),
      });
    case 'history':
      return new MerchantEventRepository(sql, clock).history(str(o.merchantId), num(o.since)).map(eventRow);
    case 'replaceRelationship': {
      const f = o.features as (number | null)[];
      return relationships.replace({
        id: str(o.id),
        merchantId: str(o.merchantId),
        firstSeenAtMillis: num(o.firstSeenAt),
        lastSeenAtMillis: num(o.lastSeenAt),
        relationshipType: o.relationshipType as RelationshipType,
        state: o.state as RelationshipState,
        confidence: num(o.confidence),
        updatedAtMillis: num(o.updatedAt),
        features: {
          eventCount30d: f[0]!,
          eventCount90d: f[1]!,
          eventCount365d: f[2]!,
          medianIntervalHours: f[3],
          intervalMadHours: f[4],
          dominantDayOfWeek: f[5],
          regularityScore: f[6]!,
        },
        observationIds: strs(o.sources),
      });
    }
    case 'relationships':
      return relationships.all().map(relationshipRow);
    case 'one': {
      const r = relationships.one(str(o.merchantId));
      return r === null ? null : relationshipRow(r);
    }
    case 'negatives':
      return habits.negativeEvents().map(negativeRow);
    case 'pending':
      return new GraphTransactions(sql).pending().map((p) => [p.merchantId, decodeInstant(p.requestedAt)]);
    case 'recompute':
      return habits.recompute(str(o.merchantId));
    case 'recomputePending':
      return habits.recomputePending();
    case 'recomputeAll':
      return habits.recomputeAll();
    case 'clearAnalysis':
      return new GraphTransactions(sql).clearAnalysis(str(o.merchantId));
    case 'intelligence':
      return new IntelligenceRepository(sql)
        .snapshot()
        .map((e) => [
          merchantRow(e.merchant),
          relationshipRow(e.relationship),
          e.events.map(eventRow),
          e.observations.map(obsRow),
          e.negativeEvent === null ? null : negativeRow(e.negativeEvent),
        ]);
    case 'addAlias':
      return merchants.addAlias({ normalizedAlias: str(o.alias), merchantId: str(o.merchantId) });
    case 'confirmAlias':
      return merchants.confirmAlias(str(o.alias), str(o.merchantId));
    case 'findByAlias': {
      const m = merchants.findByAlias(str(o.alias));
      return m === null ? null : merchantRow(m);
    }
    case 'find': {
      const m = merchants.find(str(o.id));
      return m === null ? null : merchantRow(m);
    }
    case 'catalog': {
      const c = merchants.snapshot();
      return {
        merchants: c.merchants.map(merchantRow),
        aliases: c.aliases.map((a) => [a.normalizedAlias, a.merchantId, a.version, a.userConfirmed]),
      };
    }
    case 'append':
      return conversation([...strs(o.ids)]).append(o.messages as AgentMessageDraft[]);
    case 'messages':
      return conversation().messages().map(messageRow);
    case 'recentMessages':
      return conversation().recent(num(o.limit)).map(messageRow);
    case 'unnotified':
      return conversation()
        .unnotified(o.kinds as AgentMessageKind[], num(o.since))
        .map(messageRow);
    case 'markNotified':
      return conversation().markNotified(str(o.id));
    case 'audit':
      return new SqlEgressAuditLog(sql, clock, () => str(o.id)).insert({
        id: str(o.id),
        occurredAtMillis: num(o.now),
        purpose: str(o.purpose),
        destinationClass: str(o.destination),
        payloadClass: str(o.payload),
        decision: str(o.decision),
        reasonCode: str(o.reason),
        campaignId: o.campaignId as string | null,
      });
    case 'auditRecent':
      return new SqlEgressAuditLog(sql, clock, () => '')
        .recent(num(o.limit))
        .map((r) => [r.id, r.occurredAtMillis, r.purpose, r.destinationClass, r.payloadClass, r.decision, r.reasonCode, r.campaignId]);
    case 'sql':
      return sql.driver.exec(str(o.sql));
    default:
      throw new Error(`Unknown op ${o.op}`);
  }
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const canonical = (rows: unknown[][]) => rows.map((r) => JSON.stringify(r)).sort();

function dump(sql: Sql): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const table of Object.keys(golden.columns)) {
    const columns = (golden.columns as Record<string, string[]>)[table]!;
    out[table] = canonical(
      sql.all(`SELECT * FROM \`${table}\``).map((row) =>
        columns.map((c) => {
          const v = row[c] as SqlValue;
          if (v instanceof Uint8Array) return hex(v);
          if (c === 'normalizedPayloadJson') return Object.entries(decodePayload(v as string)).sort(([a], [b]) => (a < b ? -1 : 1));
          return v;
        }),
      ),
    );
  }
  return out;
}

describe('storage golden parity with the Room reference', () => {
  it('creates the identical schema', () => {
    const sql = openLifeGraph(nodeSqlite());
    expect(golden.schemaVersion).toBe(SCHEMA_VERSION);
    const actual = sql.all<{ type: string; name: string; tbl_name: string; sql: string }>(
      "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name",
    );
    expect(actual.map((o) => [o.type, o.name, o.tbl_name, o.sql])).toEqual(golden.schema);
    for (const [table, columns] of Object.entries(golden.columns)) {
      expect(sql.all<{ name: string }>(`PRAGMA table_info(\`${table}\`)`).map((c) => c.name)).toEqual(columns);
    }
  });

  it(`reproduces all ${steps.length} recorded operations`, () => {
    const sql = openLifeGraph(nodeSqlite());
    let expectedTables: Record<string, string[]> = {};
    steps.forEach((step, index) => {
      const label = `step ${index} (${step.op.op})`;
      let error = false;
      let result: unknown = null;
      try {
        result = run(sql, step.op) ?? null;
      } catch {
        error = true;
      }
      expect({ label, error }).toEqual({ label, error: step.error });
      expect({ label, result }).toEqual({ label, result: step.result });
      if (step.tables !== null) {
        expectedTables = Object.fromEntries(Object.entries(step.tables).map(([t, rows]) => [t, canonical(rows)]));
      }
      expect({ label, tables: dump(sql) }).toEqual({ label, tables: expectedTables });
    });
  });
});
