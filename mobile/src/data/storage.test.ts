import { nodeSqlite } from '../../test/node-sqlite';
import { AuditedPrivacyGate, DeterministicPrivacyGate } from '../core/privacy';
import { fixedClock } from '../core/time';
import { decodeInstant, decodePayload, encodeInstant, encodePayload } from './codec';
import { MerchantEventRepository, MerchantRepository, ObservationRepository, SqlEgressAuditLog } from './repositories';
import { SCHEMA, SchemaError, openLifeGraph } from './schema';

/** Storage behaviour beyond the golden log, ported from the Kotlin SchemaContract and repository tests. */

const now = Date.parse('2026-10-16T09:00:00.123Z');
const clock = fixedClock(now);

function tempFile(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { mkdtempSync } = require('node:fs') as { mkdtempSync(prefix: string): string };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { tmpdir } = require('node:os') as { tmpdir(): string };
  return `${mkdtempSync(`${tmpdir()}/ox-graph-`)}/graph.db`;
}

const source = (id: string, normalized: Record<string, string> = { merchant: 'Fictional Coffee' }) => ({
  id,
  source: 'SYNTHETIC' as const,
  occurredAtMillis: now - 100_000,
  sourcePackage: 'fictional.bank',
  normalized,
  confidence: 1,
  sensitivity: 'PERSONAL' as const,
});

describe('schema', () => {
  it('creates version 5 with foreign keys on and reopens without changes', () => {
    const path = tempFile();
    const first = nodeSqlite(path);
    const sql = openLifeGraph(first);
    expect(sql.get('PRAGMA user_version')).toEqual({ user_version: 5 });
    new MerchantRepository(sql).save({ id: 'm', displayName: 'Test', normalizedName: 'TEST', category: null, resolutionConfidence: 1 });
    const observations = new ObservationRepository(sql, clock);
    observations.ingest(source('o'));
    new MerchantEventRepository(sql, clock).record({
      id: 'e',
      merchantId: 'm',
      occurredAtMillis: now,
      eventType: 'PURCHASE_AT_MERCHANT',
      confidence: 1,
      observationIds: ['o'],
    });
    observations.delete('o');
    first.close();

    const reopened = openLifeGraph(nodeSqlite(path));
    expect(reopened.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(reopened.get<{ deletedAt: string }>('SELECT deletedAt FROM observations WHERE id = ?', 'o')?.deletedAt).toBe(encodeInstant(now));
    expect(reopened.all('SELECT merchantId FROM pending_recomputations')).toEqual([{ merchantId: 'm' }]);
    expect(new MerchantEventRepository(reopened, clock).history('m', 0)).toEqual([]);
    expect(() => new ObservationRepository(reopened, clock).ingest(source('o'))).toThrow('Observation ID conflict');
  });

  it('rejects an unsupported version without touching the data', () => {
    const path = tempFile();
    const driver = nodeSqlite(path);
    openLifeGraph(driver);
    driver.exec("INSERT INTO merchants VALUES ('m', 'Preserve', 'PRESERVE', NULL, NULL, 1, 0)");
    driver.exec('PRAGMA user_version = 6');
    driver.close();
    const raw = nodeSqlite(path);
    expect(() => openLifeGraph(raw)).toThrow(SchemaError);
    expect(raw.get("SELECT displayName FROM merchants WHERE id = 'm'")).toEqual({ displayName: 'Preserve' });
  });

  it('rejects a modified schema or a foreign database instead of adopting it', () => {
    const altered = nodeSqlite();
    openLifeGraph(altered);
    altered.exec('ALTER TABLE merchants ADD COLUMN unexpected TEXT');
    expect(() => openLifeGraph(altered)).toThrow(SchemaError);

    const foreign = nodeSqlite();
    foreign.exec('CREATE TABLE notes (id TEXT)');
    expect(() => openLifeGraph(foreign)).toThrow(SchemaError);
  });

  it('creates the schema atomically', () => {
    expect(SCHEMA.length).toBe(28);
    const driver = nodeSqlite();
    const failing = { ...driver, exec: (s: string) => (s.startsWith('CREATE INDEX `index_relationships') ? (() => { throw new Error('disk full'); })() : driver.exec(s)) };
    expect(() => openLifeGraph(failing)).toThrow('disk full');
    expect(driver.all("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'")).toEqual([]);
    expect(driver.get('PRAGMA user_version')).toEqual({ user_version: 0 });
  });

  it('rejects orphan provenance and keeps the audit append-only', () => {
    const sql = openLifeGraph(nodeSqlite());
    expect(() => sql.run("INSERT INTO provenance_edges VALUES ('missing', 'missing', 'OBSERVATION')")).toThrow();
    const audit = new SqlEgressAuditLog(sql, clock, () => 'a');
    const row = {
      id: 'a',
      occurredAtMillis: now,
      purpose: 'TEST',
      destinationClass: 'NONE',
      payloadClass: 'PERSONAL',
      decision: 'DENY',
      reasonCode: 'DEFAULT_DENY',
      campaignId: null,
    };
    audit.insert(row);
    expect(() => audit.insert({ ...row, decision: 'ALLOW' })).toThrow();
    expect(audit.recent(10)).toEqual([row]);
  });
});

describe('transactions', () => {
  it('nests: an inner failure rolls back only when it propagates', () => {
    const sql = openLifeGraph(nodeSqlite());
    const merchants = new MerchantRepository(sql);
    const merchant = (id: string) => ({ id, displayName: id, normalizedName: id.toUpperCase(), category: null, resolutionConfidence: 1 });
    sql.atomic(() => {
      merchants.save(merchant('kept'));
      try {
        sql.atomic(() => {
          merchants.save(merchant('inner'));
          throw new Error('inner');
        });
      } catch {
        // handled inside the outer transaction
      }
    });
    expect(() =>
      sql.atomic(() => {
        merchants.save(merchant('outer'));
        sql.atomic(() => merchants.save(merchant('nested')));
        throw new Error('outer');
      }),
    ).toThrow('outer');
    expect(merchants.snapshot().merchants.map((m) => m.id)).toEqual(['kept']);
  });
});

describe('codecs', () => {
  it('encodes instants at fixed width so text order is time order', () => {
    const values = ['0001-01-01T00:00:00Z', '1900-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00.001Z', '9999-12-31T23:59:59.999Z'].map(Date.parse);
    const encoded = values.map(encodeInstant);
    expect(encoded[2]).toBe('2026-01-01T00:00:00.000000000Z');
    expect([...encoded].sort()).toEqual(encoded);
    expect(encoded.map(decodeInstant)).toEqual(values);
    expect(() => encodeInstant(Date.parse('+010000-01-01T00:00:00Z'))).toThrow();
    expect(() => encodeInstant(0.5)).toThrow();
    expect(() => decodeInstant('2026-01-01T00:00:00.000000001Z')).toThrow('Unsupported stored instant');
    expect(() => decodeInstant('2026-01-01T00:00:00Z')).toThrow();
  });

  it('round-trips payloads with escapes, Unicode, empty values and numeric keys', () => {
    // Built from JSON so "__proto__" is an own key, as it would be in a decoded payload.
    const plain = JSON.parse(
      '{"merchant":"Καφές ☕","quote":"a\\"b\\nc\\u2028","empty":"","10":"x","2":"y","__proto__":"z"}',
    ) as Record<string, string>;
    const encoded = encodePayload(plain);
    expect(encoded.startsWith('{"10":"x","2":"y","__proto__":"z"')).toBe(true);
    expect(decodePayload(encoded)).toEqual(plain);
    expect(() => decodePayload('{"a":1}')).toThrow();
    expect(() => decodePayload('[]')).toThrow();
  });

  it('stores observations without raw text', () => {
    const sql = openLifeGraph(nodeSqlite());
    const observations = new ObservationRepository(sql, clock);
    const input = source('o', { merchant: 'Καφές ☕', quote: 'a"b\nc', empty: '' });
    observations.ingest(input);
    expect(observations.recent(1)).toEqual([{ candidate: input, receivedAtMillis: now }]);
    expect(sql.get('SELECT rawTextCiphertext FROM observations')).toEqual({ rawTextCiphertext: null });
    expect(() => observations.ingest({ ...input, confidence: 2 })).toThrow(RangeError);
    expect(() => observations.recent(0)).toThrow(RangeError);
  });
});

describe('egress audit', () => {
  it('records policy metadata only, and fails closed when the audit cannot be written', async () => {
    const sql = openLifeGraph(nodeSqlite());
    const ids = ['a1', 'a1'];
    const gate = new AuditedPrivacyGate(new DeterministicPrivacyGate(clock), new SqlEgressAuditLog(sql, clock, () => ids.shift()!));
    const request = {
      purpose: 'MERCHANT_DELIVERY',
      destination: 'MERCHANT',
      payloadClass: 'REVIEWED_SUMMARY',
      campaignId: 'campaign-1',
      userInitiated: true,
      payloadDigest: 'd'.repeat(64),
    } as const;
    const first = await gate.authorize(request);
    expect(sql.all('SELECT * FROM egress_audit')).toEqual([
      {
        id: 'a1',
        occurredAt: encodeInstant(now),
        purpose: 'MERCHANT_DELIVERY',
        destinationClass: 'MERCHANT',
        payloadClass: 'REVIEWED_SUMMARY',
        decision: first.kind,
        reasonCode: first.reason,
        campaignId: 'campaign-1',
      },
    ]);
    expect(JSON.stringify(sql.all('SELECT * FROM egress_audit'))).not.toContain('d'.repeat(64));
    expect(await gate.authorize(request)).toEqual({ kind: 'DENY', reason: 'AUDIT_UNAVAILABLE' });
  });
});
