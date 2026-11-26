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
      auto_receipt INTEGER NOT NULL DEFAULT 1,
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
  migrate(db);
  return db;
}

/** Adds a column when an older database lacks it (SQLite has no ADD COLUMN IF NOT EXISTS). */
function addColumn(db: DatabaseSync, table: string, column: string, definition: string) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/**
 * Usability redesign (decision B10). Additive only, so a database made by the earlier build keeps
 * working. Still no column for a private key, a passphrase, a PRF output, a lead summary or a
 * redemption code in clear.
 */
function migrate(db: DatabaseSync) {
  // autoConfirmReceipts is the existing auto_receipt column (default on for new databases).
  addColumn(db, 'partner', 'auto_apply_deletions', 'INTEGER NOT NULL DEFAULT 1');
  addColumn(db, 'partner', 'key_version', 'INTEGER NOT NULL DEFAULT 1');
  addColumn(db, 'partner', 'redemption_pepper', 'TEXT');
  addColumn(db, 'deletions', 'completed_by', "TEXT CHECK (completed_by IN ('USER', 'AUTOMATIC'))");
  db.exec(`
    -- Portal-wide values: the passkey PRF salt, the development override of the next OX update date,
    -- the last relay check.
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Earlier inbox key versions, kept (still passphrase-wrapped) for the 30-day overlap after a
    -- "Replace inbox key". wrapped_keys is cleared when the version is retired.
    CREATE TABLE IF NOT EXISTS key_versions (
      version INTEGER PRIMARY KEY,
      lead_key TEXT NOT NULL,
      receipt_key TEXT NOT NULL,
      wrapped_keys TEXT,
      created_at INTEGER,
      replaced_at INTEGER NOT NULL,
      retire_after INTEGER,
      retired_at INTEGER
    );

    -- A person's own X25519 access key (public half) and, per passkey, its private half wrapped
    -- under that passkey's PRF output. The server can't unwrap it: it never sees a PRF output.
    CREATE TABLE IF NOT EXISTS access_keys (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      public_key TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS access_key_wraps (
      user_id TEXT NOT NULL REFERENCES access_keys(user_id) ON DELETE CASCADE,
      credential_id TEXT NOT NULL,
      prf_salt TEXT NOT NULL,
      wrapped TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, credential_id)
    );

    -- The partner's private keys sealed (HPKE) to a member's access key by an Owner's browser.
    CREATE TABLE IF NOT EXISTS grants (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      access_key TEXT NOT NULL,
      enc TEXT NOT NULL,
      ct TEXT NOT NULL,
      key_versions TEXT NOT NULL,
      granted_by TEXT NOT NULL,
      granted_at INTEGER NOT NULL
    );

    -- Redemption codes: only an HMAC of the normalised code (keyed with partner.redemption_pepper).
    -- After a deletion request the link to the reply and the hash are erased; counts remain.
    CREATE TABLE IF NOT EXISTS redemptions (
      id TEXT PRIMARY KEY,
      reply_id TEXT UNIQUE,
      code_hash TEXT UNIQUE,
      offer_title TEXT NOT NULL,
      campaign_id TEXT,
      issued_by TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      redeemed_at INTEGER,
      redeemed_by TEXT,
      withdrawn_at INTEGER,
      erased_at INTEGER
    );

    -- Compliance log: who did what and when, never content. actor AUTOMATIC means a browser did it
    -- on its own because a setting allowed it; user_id is whose signed-in browser that was.
    CREATE TABLE IF NOT EXISTS activity_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at INTEGER NOT NULL,
      actor TEXT NOT NULL CHECK (actor IN ('USER', 'AUTOMATIC', 'SYSTEM')),
      user_id TEXT,
      action TEXT NOT NULL,
      subject TEXT
    );
  `);
}

export type Db = DatabaseSync;
