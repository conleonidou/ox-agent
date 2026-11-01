import { openDatabaseSync } from 'expo-sqlite';
import OxStorage from '../../modules/ox-storage';
import { openLifeGraph } from './schema';
import type { Sql, SqlDriver, SqlRow, SqlValue } from './sql';

/**
 * Opens the on-device Life Graph in the app's private Application Support/LifeGraph directory,
 * which ox-storage excludes from iCloud and device backups (the database, WAL and journal files
 * inherit the exclusion). It is protected by iOS Data Protection and never leaves the device.
 */
export function openDeviceLifeGraph(name = 'personal-life-graph.db'): Sql {
  const directory = OxStorage.lifeGraphDirectory();
  if (!OxStorage.isExcludedFromBackup(directory)) throw new Error('Life Graph directory is not excluded from backup');
  const db = openDatabaseSync(name, undefined, directory);
  const driver: SqlDriver = {
    exec: (sql) => db.execSync(sql),
    run: (sql, params = []) => ({ changes: db.runSync(sql, params as SqlValue[]).changes }),
    get: (sql, params = []) => db.getFirstSync<SqlRow>(sql, params as SqlValue[]) ?? undefined,
    all: (sql, params = []) => db.getAllSync<SqlRow>(sql, params as SqlValue[]),
  };
  return openLifeGraph(driver);
}
