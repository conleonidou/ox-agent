import { openDatabaseSync } from 'expo-sqlite';
import { openLifeGraph } from './schema';
import type { Sql, SqlDriver, SqlRow, SqlValue } from './sql';

/**
 * Opens the on-device Life Graph. The file lives in the app's private container (protected by iOS
 * Data Protection and excluded from other apps); it never leaves the device.
 */
export function openDeviceLifeGraph(name = 'personal-life-graph.db'): Sql {
  const db = openDatabaseSync(name);
  const driver: SqlDriver = {
    exec: (sql) => db.execSync(sql),
    run: (sql, params = []) => ({ changes: db.runSync(sql, params as SqlValue[]).changes }),
    get: (sql, params = []) => db.getFirstSync<SqlRow>(sql, params as SqlValue[]) ?? undefined,
    all: (sql, params = []) => db.getAllSync<SqlRow>(sql, params as SqlValue[]),
  };
  return openLifeGraph(driver);
}
