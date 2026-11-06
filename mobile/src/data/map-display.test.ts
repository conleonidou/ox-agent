import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import { MapDisplayCheck } from './map-display';
import { openLifeGraph } from './schema';
import type { Sql } from './sql';

const NOW = Date.parse('2026-11-06T12:00:00Z');
const HOUR = 3_600_000;
const ON = { personal: true, mapOn: true, pins: 3 };

const rows = (sql: Sql) =>
  sql.all<Record<string, string | null>>('SELECT occurredAt, purpose, destinationClass, payloadClass, decision, reasonCode, campaignId FROM egress_audit ORDER BY rowid');

describe('map display check', () => {
  it('audits each decision once a day, with no position or place in the row', () => {
    const sql = openLifeGraph(nodeSqlite());
    let n = 0;
    const at = (millis: number) => new MapDisplayCheck(sql, fixedClock(millis), () => `id${n++}`);
    expect(at(NOW).decide(ON)).toEqual({ kind: 'ALLOW', reason: 'ALLOWED' });
    expect(at(NOW + HOUR).decide(ON).kind).toBe('ALLOW');
    expect(at(NOW + HOUR).decide({ ...ON, mapOn: false })).toEqual({ kind: 'DENY', reason: 'MAP_OFF' });
    expect(at(NOW + 25 * HOUR).decide(ON).kind).toBe('ALLOW');
    expect(rows(sql)).toEqual([
      { occurredAt: expect.any(String), purpose: 'MAP_DISPLAY', destinationClass: 'APPLE_MAPS', payloadClass: 'MAP_REGION', decision: 'ALLOW', reasonCode: 'ALLOWED', campaignId: null },
      { occurredAt: expect.any(String), purpose: 'MAP_DISPLAY', destinationClass: 'APPLE_MAPS', payloadClass: 'MAP_REGION', decision: 'DENY', reasonCode: 'MAP_OFF', campaignId: null },
      { occurredAt: expect.any(String), purpose: 'MAP_DISPLAY', destinationClass: 'APPLE_MAPS', payloadClass: 'MAP_REGION', decision: 'ALLOW', reasonCode: 'ALLOWED', campaignId: null },
    ]);
  });

  it('fails closed when the audit cannot be written', () => {
    const sql = openLifeGraph(nodeSqlite());
    sql.run('DROP TABLE egress_audit');
    expect(new MapDisplayCheck(sql, fixedClock(NOW), () => 'x').decide(ON)).toEqual({ kind: 'DENY', reason: 'AUDIT_UNAVAILABLE' });
  });
});
