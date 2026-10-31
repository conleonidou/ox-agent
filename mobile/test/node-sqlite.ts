import type { SqlDriver, SqlRow, SqlValue } from '../src/data/sql';

/** Test-only driver on Node's built-in SQLite (node:sqlite), the same engine family as iOS. */
type NodeStatement = {
  run(...params: SqlValue[]): { changes: number | bigint };
  get(...params: SqlValue[]): SqlRow | undefined;
  all(...params: SqlValue[]): SqlRow[];
};
type NodeDatabase = { exec(sql: string): void; prepare(sql: string): NodeStatement; close(): void };

export function nodeSqlite(path = ':memory:'): SqlDriver & { close(): void } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: new (path: string) => NodeDatabase };
  const db = new DatabaseSync(path);
  const plain = (row: SqlRow | undefined) => (row === undefined ? undefined : { ...row });
  return {
    exec: (sql) => db.exec(sql),
    run: (sql, params = []) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    get: (sql, params = []) => plain(db.prepare(sql).get(...params)),
    all: (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    close: () => db.close(),
  };
}
