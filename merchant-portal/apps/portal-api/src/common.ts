import { atobBytes } from '@ox-portal/shared';
import type { Db } from './db';

/** A database row: SQLite values only, so rows can be passed straight back into queries. */
export type Row = Record<string, string | number | null>;

export type PartnerRow = {
  id: string;
  display_name: string;
  purpose: string;
  aliases: string;
  lead_key: string | null;
  receipt_key: string | null;
  wrapped_keys: string | null;
  key_created_at: number | null;
  key_version: number;
  agreement_accepted_at: number | null;
  catalog_status: string;
  catalog_campaigns: string;
  auto_receipt: number;
  auto_apply_deletions: number;
  redemption_pepper: string | null;
  relay_token: string | null;
  created_at: number;
};

export const getPartner = (db: Db) => db.prepare('SELECT * FROM partner LIMIT 1').get() as PartnerRow | undefined;

export const key32 = (v: unknown): v is string => typeof v === 'string' && atobBytes(v)?.length === 32;

const isWrappedSecret = (w: unknown) => {
  const x = w as Row | undefined | null;
  return (
    typeof x === 'object' &&
    x !== null &&
    x.schema === 'wrapped.v1' &&
    typeof x.salt === 'string' &&
    typeof x.iv === 'string' &&
    typeof x.data === 'string' &&
    typeof x.iterations === 'number' &&
    x.iterations >= 100_000
  );
};
/** The passphrase-wrapped key bundle shape (wrapped.v1 for lead and receipt). */
export const isWrapped = (v: unknown) =>
  typeof v === 'object' && v !== null && isWrappedSecret((v as Record<string, unknown>).lead) && isWrappedSecret((v as Record<string, unknown>).receipt);

export function getSetting(db: Db, key: string): string | null {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
}
export function setSetting(db: Db, key: string, value: string | null) {
  if (value === null) db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  else db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export type Actor = 'USER' | 'AUTOMATIC' | 'SYSTEM';

/** Compliance log entry. `subject` is an ID (deletion, user, key version), never content. */
export function logActivity(db: Db, at: number, actor: Actor, userId: string | null, action: string, subject: string | null = null) {
  db.prepare('INSERT INTO activity_log (at, actor, user_id, action, subject) VALUES (?, ?, ?, ?, ?)').run(at, actor, userId, action, subject);
}

/** Runs `fn` in a transaction. */
export function transaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
