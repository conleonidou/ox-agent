import { DatabaseSync } from 'node:sqlite';

/**
 * Portal storage (SQLite via node:sqlite). It holds accounts, public keys, the passphrase-wrapped
 * key bundle the browser made, sealed envelopes and metadata. There is deliberately no column for a
 * private key or a lead summary: plaintext leads exist only in the browser (NFR-1).
 */
export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS partner (
      id TEXT PRIMARY KEY,
      display_name TEXT NOT NULL,
      purpose TEXT NOT NULL,
      aliases TEXT NOT NULL,
      lead_key TEXT,
      receipt_key TEXT,
      wrapped_keys TEXT,
      key_created_at INTEGER,
      agreement_accepted_at INTEGER,
      agreement_accepted_by TEXT,
      catalog_status TEXT NOT NULL DEFAULT 'DRAFT',
      catalog_campaigns TEXT NOT NULL DEFAULT '[]',
      auto_receipt INTEGER NOT NULL DEFAULT 0,
      relay_token TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('OWNER', 'STAFF', 'COMPLIANCE')),
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credentials (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key BLOB NOT NULL,
      counter INTEGER NOT NULL,
      transports TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      csrf TEXT NOT NULL,
      authenticated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS challenges (
      id TEXT PRIMARY KEY,
      challenge TEXT NOT NULL,
      purpose TEXT NOT NULL,
      data TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS invites (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      created_by TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    -- Sealed leads as fetched from the relay. digest/status/campaign_known are reported by the
    -- browser after it opens the envelope; the server never sees the summary.
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY,
      mailbox TEXT NOT NULL,
      enc TEXT NOT NULL,
      ct TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      digest TEXT,
      status TEXT NOT NULL DEFAULT 'SEALED' CHECK (status IN ('SEALED', 'OPEN', 'REJECTED')),
      reject_reason TEXT,
      replyable INTEGER NOT NULL DEFAULT 0,
      receipt_signed_at INTEGER,
      deleted_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS leads_digest ON leads (digest);

    CREATE TABLE IF NOT EXISTS replies (
      reply_id TEXT PRIMARY KEY,
      lead_id TEXT NOT NULL,
      mailbox TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      valid_until TEXT,
      created_by TEXT NOT NULL,
      sent_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'IN_WINDOW' CHECK (state IN ('IN_WINDOW', 'WITHDRAWN', 'WITHDRAWN_UNSUBSCRIBED')),
      withdrawn_at INTEGER
    );

    -- After completion only id and dates remain (FR-22).
    CREATE TABLE IF NOT EXISTS deletions (
      id TEXT PRIMARY KEY,
      enc TEXT,
      ct TEXT,
      mailbox TEXT,
      lead_digest TEXT,
      received_at INTEGER NOT NULL,
      due_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'SEALED' CHECK (status IN ('SEALED', 'OPEN', 'COMPLETED', 'REJECTED')),
      outcome TEXT,
      completed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      json TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('DRAFT', 'SUBMITTED', 'IN_CATALOG', 'PAUSING', 'PAUSED', 'RESUMING', 'WITHDRAWN')),
      updated_by TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      submitted_at INTEGER
    );
  `);
  return db;
}

export type Db = DatabaseSync;
