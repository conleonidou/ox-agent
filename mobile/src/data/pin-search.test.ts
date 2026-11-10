import { nodeSqlite } from '../../test/node-sqlite';
import { PLACE_SEARCH_POLICY } from '../core/privacy';
import type { Clock } from '../core/time';
import { PinSearch, type SearchPlaces } from './pin-search';
import { openLifeGraph } from './schema';
import type { Sql } from './sql';

const NOW = Date.parse('2026-11-10T12:00:00Z');
const AREA = { latE4: 351_456, lonE4: 333_789, spanM: 500 };
const ZORBAS = { title: 'Zorbas', subtitle: 'Strovolos Avenue 12, Nicosia', latE4: 351_461, lonE4: 333_802 };
const QUERY = 'Zorbas Strovolos';

const setup = (places: SearchPlaces = async () => [ZORBAS], state = { personal: true, mapOn: true, mapShown: true }) => {
  const sql = openLifeGraph(nodeSqlite());
  let now = NOW;
  const clock: Clock = { now: () => now };
  let n = 0;
  const calls: unknown[][] = [];
  const search = new PinSearch(sql, clock, () => `s${n++}`, () => state, (...args) => {
    calls.push(args);
    return places(...args);
  });
  return { sql, search, calls, state, advance: (ms: number) => (now += ms) };
};

const rows = (sql: Sql) => sql.all<Record<string, string | null>>('SELECT * FROM egress_audit ORDER BY rowid');
/** Every value in every table of the memory, as one text. */
const everything = (sql: Sql) =>
  JSON.stringify(sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => sql.all(`SELECT * FROM \`${t.name}\``)));

describe('pin search', () => {
  it('asks Apple Maps with the trimmed words and the coarse area, after an ALLOW', async () => {
    const { search, calls } = setup();
    expect(await search.search(`  ${QUERY} `, AREA)).toEqual({ results: [ZORBAS] });
    expect(calls).toEqual([[{ kind: 'ALLOW', reason: 'ALLOWED' }, QUERY, 3_515, 3_338, 5_000]]);
  });

  it('audits that a search was decided, without the words, the area or an answer', async () => {
    const { sql, search } = setup();
    await search.search(QUERY, AREA);
    expect(rows(sql)).toEqual([
      { id: 's0', occurredAt: expect.any(String), purpose: 'PLACE_SEARCH', destinationClass: 'APPLE_MAPS', payloadClass: 'TYPED_QUERY_AND_MAP_REGION', decision: 'ALLOW', reasonCode: 'ALLOWED', campaignId: null },
    ]);
    const stored = everything(sql);
    for (const kept of ['Zorbas', 'Strovolos', 'Nicosia', '351456', '333789', '3515', '3338', '351461', '333802']) expect(stored).not.toContain(kept);
  });

  it('never reaches Apple Maps when denied, and audits each denial', async () => {
    const off = setup(undefined, { personal: true, mapOn: false, mapShown: false });
    expect(await off.search.search(QUERY, AREA)).toEqual({ denied: 'MAP_OFF' });
    const hidden = setup(undefined, { personal: true, mapOn: true, mapShown: false });
    expect(await hidden.search.search(QUERY, AREA)).toEqual({ denied: 'MAP_NOT_SHOWN' });
    const sample = setup(undefined, { personal: false, mapOn: true, mapShown: true });
    expect(await sample.search.search(QUERY, AREA)).toEqual({ denied: 'NOT_PERSONAL' });
    const { sql, search, calls } = setup();
    expect(await search.search('   ', AREA)).toEqual({ denied: 'EMPTY_QUERY' });
    expect(await search.search('a'.repeat(81), AREA)).toEqual({ denied: 'QUERY_TOO_LONG' });
    expect(await search.search(QUERY, { ...AREA, latE4: Number.NaN })).toEqual({ denied: 'INVALID_REQUEST' });
    expect([...off.calls, ...hidden.calls, ...sample.calls, ...calls]).toEqual([]);
    expect(rows(sql).map((r) => `${r.decision}:${r.reasonCode}`)).toEqual(['DENY:EMPTY_QUERY', 'DENY:QUERY_TOO_LONG', 'DENY:INVALID_REQUEST']);
    expect(rows(off.sql).map((r) => `${r.decision}:${r.reasonCode}`)).toEqual(['DENY:MAP_OFF']);
  });

  it('reads the switches fresh before each search', async () => {
    const { search, state, advance } = setup();
    expect(await search.search(QUERY, AREA)).toEqual({ results: [ZORBAS] });
    advance(PLACE_SEARCH_POLICY.minSpacingMs);
    state.mapOn = false;
    expect(await search.search(QUERY, AREA)).toEqual({ denied: 'MAP_OFF' });
  });

  it('allows searches 2 seconds apart and 30 in 24 hours, counted from the audit', async () => {
    const { sql, search, calls, advance } = setup();
    expect(await search.search(QUERY, AREA)).toHaveProperty('results');
    advance(PLACE_SEARCH_POLICY.minSpacingMs - 1);
    expect(await search.search(QUERY, AREA)).toEqual({ denied: 'TOO_SOON' });
    advance(1);
    for (let i = 1; i < PLACE_SEARCH_POLICY.maxPerDay; i++) {
      expect(await search.search(QUERY, AREA)).toHaveProperty('results');
      advance(PLACE_SEARCH_POLICY.minSpacingMs);
    }
    expect(await search.search(QUERY, AREA)).toEqual({ denied: 'DAILY_LIMIT' });
    expect(calls).toHaveLength(PLACE_SEARCH_POLICY.maxPerDay);
    // The limit is the audit's rows, so another instance over the same memory is limited too.
    const again = new PinSearch(sql, { now: () => NOW + 3_600_000 }, () => 'other', () => ({ personal: true, mapOn: true, mapShown: true }), async () => [ZORBAS]);
    expect(await again.search(QUERY, AREA)).toEqual({ denied: 'DAILY_LIMIT' });
    advance(86_400_000);
    expect(await search.search(QUERY, AREA)).toHaveProperty('results');
  });

  it('fails without an answer, or with one of the wrong shape, and keeps nothing', async () => {
    const down = setup(async () => {
      throw new Error('ERR_SEARCH_FAILED');
    });
    expect(await down.search.search(QUERY, AREA)).toEqual({ failed: true });
    const wrong = setup(async () => ({ results: [ZORBAS] }));
    expect(await wrong.search.search(QUERY, AREA)).toEqual({ failed: true });
    const none = setup(async () => []);
    expect(await none.search.search(QUERY, AREA)).toEqual({ results: [] });
    expect(rows(down.sql)).toHaveLength(1);
  });

  it('fails closed when the audit cannot be written', async () => {
    const { sql, search, calls } = setup();
    sql.run('DROP TABLE egress_audit');
    expect(await search.search(QUERY, AREA)).toEqual({ denied: 'AUDIT_UNAVAILABLE' });
    expect(calls).toEqual([]);
  });
});
