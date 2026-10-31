/**
 * Minimal synchronous SQLite access. The app uses expo-sqlite (expo-sqlite.ts); Jest uses Node's
 * built-in SQLite (test/node-sqlite.ts), so storage tests exercise a real engine with foreign keys,
 * cascades and triggers.
 */
export type SqlValue = string | number | null | Uint8Array;
export type SqlRow = Record<string, SqlValue>;

export interface SqlDriver {
  exec(sql: string): void;
  run(sql: string, params?: readonly SqlValue[]): { changes: number };
  get(sql: string, params?: readonly SqlValue[]): SqlRow | undefined;
  all(sql: string, params?: readonly SqlValue[]): SqlRow[];
}

/**
 * Nestable transactions (like Room's withTransaction) built on savepoints: an error anywhere rolls
 * back everything since the outermost `atomic` began, and nothing is visible half-written.
 */
export class Sql {
  private depth = 0;

  constructor(readonly driver: SqlDriver) {}

  atomic<T>(block: () => T): T {
    const name = `ox_${this.depth}`;
    this.driver.exec(`SAVEPOINT ${name}`);
    this.depth++;
    try {
      const result = block();
      this.depth--;
      this.driver.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      this.depth--;
      this.driver.exec(`ROLLBACK TO ${name}`);
      this.driver.exec(`RELEASE ${name}`);
      throw error;
    }
  }

  run(sql: string, ...params: SqlValue[]): number {
    return this.driver.run(sql, params).changes;
  }

  get<T = SqlRow>(sql: string, ...params: SqlValue[]): T | undefined {
    return this.driver.get(sql, params) as T | undefined;
  }

  all<T = SqlRow>(sql: string, ...params: SqlValue[]): T[] {
    return this.driver.all(sql, params) as T[];
  }
}
