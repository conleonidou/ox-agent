import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { DIGEST, ID, MAILBOX, REPLY_ID, base64Url, parseEnvelope, type SealedEnvelope } from '@ox-portal/shared';

/**
 * Local stand-in for OX's relay (docs/protocols.md §8, upstream plan §5.2). It stores and forwards
 * sealed envelopes and can't read them. It keeps no IP addresses: Fastify's request logging is off
 * and rate-limit counters live only in memory. Leads leave the relay when the partner acknowledges
 * them, or after 30 days unread (decision D5); receipts and replies after 30 days.
 */

export const RETENTION_MILLIS = 30 * 86_400_000;
/** A fetched but unacknowledged envelope is offered again after this long. */
export const LEASE_MILLIS = 5 * 60_000;
const MAX_INBOX_BATCH = 100;

export type RelayOptions = {
  dbPath: string;
  /** Guards partner registration. Local development only; the real relay registers partners from the signed catalog. */
  adminToken: string;
  now?: () => number;
  rateLimitPerMinute?: number;
};

const hashToken = (token: string) => createHash('sha256').update(token).digest();

export function openRelayDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS partners (id TEXT PRIMARY KEY, token_hash BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS envelopes (
      id TEXT PRIMARY KEY, partner_id TEXT NOT NULL, body TEXT NOT NULL,
      stored_at INTEGER NOT NULL, leased_until INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS envelopes_partner ON envelopes (partner_id, stored_at);
    CREATE TABLE IF NOT EXISTS mailbox_items (
      id TEXT PRIMARY KEY, mailbox TEXT NOT NULL, partner_id TEXT NOT NULL, type TEXT NOT NULL,
      reply_id TEXT, body TEXT NOT NULL, stored_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS mailbox_items_mailbox ON mailbox_items (mailbox, stored_at);
  `);
  return db;
}

export async function buildRelay(options: RelayOptions): Promise<FastifyInstance> {
  const now = options.now ?? Date.now;
  const db = openRelayDb(options.dbPath);
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: false });
  await app.register(rateLimit, { max: options.rateLimitPerMinute ?? 120, timeWindow: '1 minute' });
  app.addHook('onClose', async () => db.close());

  const sweep = () => {
    const cutoff = now() - RETENTION_MILLIS;
    db.prepare('DELETE FROM envelopes WHERE stored_at < ?').run(cutoff);
    db.prepare('DELETE FROM mailbox_items WHERE stored_at < ?').run(cutoff);
  };
  app.addHook('onRequest', async () => sweep());

  const newId = () => base64Url(randomBytes(16));

  function partnerFrom(request: FastifyRequest): string | null {
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
    const presented = hashToken(header.slice(7));
    const rows = db.prepare('SELECT id, token_hash FROM partners').all() as { id: string; token_hash: Uint8Array }[];
    const match = rows.find((r) => r.token_hash.length === presented.length && timingSafeEqual(r.token_hash, presented));
    return match?.id ?? null;
  }

  const adminOk = (request: FastifyRequest) => {
    const given = request.headers['x-relay-admin'];
    if (typeof given !== 'string') return false;
    const a = hashToken(given);
    const b = hashToken(options.adminToken);
    return timingSafeEqual(a, b);
  };

  app.get('/v1/health', async () => ({ ok: true }));

  /** Local development: registers (or re-keys) a partner and returns its bearer token once. */
  app.post('/v1/admin/partners', async (request, reply) => {
    if (!adminOk(request)) return reply.code(403).send({ error: 'FORBIDDEN' });
    const body = request.body as { id?: unknown } | null;
    if (typeof body?.id !== 'string' || !ID.test(body.id)) return reply.code(400).send({ error: 'INVALID_PARTNER_ID' });
    const token = base64Url(randomBytes(32));
    db.prepare('INSERT INTO partners (id, token_hash) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash').run(body.id, hashToken(token));
    return { id: body.id, token };
  });

  const known = (partnerId: string) => db.prepare('SELECT 1 FROM partners WHERE id = ?').get(partnerId) !== undefined;

  /** Phone → relay: a sealed lead or deletion request. */
  app.post('/v1/envelopes', async (request, reply) => {
    const env = parseEnvelope(request.body);
    if (env === null || env.kind === 'reply') return reply.code(400).send({ error: 'INVALID_ENVELOPE' });
    if (!known(env.partnerId)) return reply.code(404).send({ error: 'UNKNOWN_PARTNER' });
    db.prepare('INSERT INTO envelopes (id, partner_id, body, stored_at) VALUES (?, ?, ?, ?)').run(newId(), env.partnerId, JSON.stringify(env), now());
    return reply.code(202).send({ accepted: true });
  });

  /** Partner: waiting envelopes, leased for LEASE_MILLIS until acknowledged. */
  app.get('/v1/inbox', async (request, reply) => {
    const partnerId = partnerFrom(request);
    if (partnerId === null) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    const t = now();
    const rows = db
      .prepare('SELECT id, body FROM envelopes WHERE partner_id = ? AND leased_until <= ? ORDER BY stored_at LIMIT ?')
      .all(partnerId, t, MAX_INBOX_BATCH) as { id: string; body: string }[];
    const lease = db.prepare('UPDATE envelopes SET leased_until = ? WHERE id = ?');
    for (const r of rows) lease.run(t + LEASE_MILLIS, r.id);
    return { items: rows.map((r) => ({ id: r.id, envelope: JSON.parse(r.body) as SealedEnvelope })) };
  });

  /** Partner: the portal has stored these; the relay deletes them (decision D5). */
  app.post('/v1/inbox/ack', async (request, reply) => {
    const partnerId = partnerFrom(request);
    if (partnerId === null) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    const ids = (request.body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.length > MAX_INBOX_BATCH || !ids.every((i) => typeof i === 'string')) return reply.code(400).send({ error: 'INVALID_IDS' });
    const del = db.prepare('DELETE FROM envelopes WHERE id = ? AND partner_id = ?');
    let deleted = 0;
    for (const id of ids as string[]) deleted += Number(del.run(id, partnerId).changes);
    return { deleted };
  });

  /** Partner: a signed receipt for a lead from this mailbox. */
  app.post<{ Params: { mbx: string } }>('/v1/mailboxes/:mbx/receipts', async (request, reply) => {
    const partnerId = partnerFrom(request);
    if (partnerId === null) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    if (!MAILBOX.test(request.params.mbx)) return reply.code(400).send({ error: 'INVALID_MAILBOX' });
    const body = request.body as { receipt?: { partnerId?: unknown; replyTo?: unknown; leadDigest?: unknown }; signature?: unknown } | null;
    const r = body?.receipt;
    if (!r || r.partnerId !== partnerId || r.replyTo !== request.params.mbx || typeof r.leadDigest !== 'string' || !DIGEST.test(r.leadDigest) || typeof body?.signature !== 'string') {
      return reply.code(400).send({ error: 'INVALID_RECEIPT' });
    }
    db.prepare('INSERT INTO mailbox_items (id, mailbox, partner_id, type, body, stored_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId(), request.params.mbx, partnerId, 'receipt', JSON.stringify(body), now());
    return reply.code(201).send({ stored: true });
  });

  /** Partner: a sealed reply to this mailbox. */
  app.post<{ Params: { mbx: string } }>('/v1/mailboxes/:mbx/replies', async (request, reply) => {
    const partnerId = partnerFrom(request);
    if (partnerId === null) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    const env = parseEnvelope(request.body);
    if (env === null || env.kind !== 'reply' || env.partnerId !== partnerId || env.mailbox !== request.params.mbx) return reply.code(400).send({ error: 'INVALID_ENVELOPE' });
    db.prepare('INSERT INTO mailbox_items (id, mailbox, partner_id, type, reply_id, body, stored_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(newId(), env.mailbox, partnerId, 'reply', env.replyId!, JSON.stringify(env), now());
    return reply.code(201).send({ stored: true, replyId: env.replyId });
  });

  /** Partner: withdraw a reply that is still in its relay window. */
  app.delete<{ Params: { mbx: string; replyId: string } }>('/v1/mailboxes/:mbx/replies/:replyId', async (request, reply) => {
    const partnerId = partnerFrom(request);
    if (partnerId === null) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    if (!MAILBOX.test(request.params.mbx) || !REPLY_ID.test(request.params.replyId)) return reply.code(400).send({ error: 'INVALID_ID' });
    const r = db.prepare("DELETE FROM mailbox_items WHERE mailbox = ? AND reply_id = ? AND partner_id = ? AND type = 'reply'").run(request.params.mbx, request.params.replyId, partnerId);
    return { withdrawn: Number(r.changes) > 0 };
  });

  /** Phone: receipts and replies for a mailbox it holds. Unauthenticated, rate-limited (decision D6). */
  app.get<{ Params: { mbx: string } }>('/v1/mailboxes/:mbx', async (request, reply) => {
    if (!MAILBOX.test(request.params.mbx)) return reply.code(400).send({ error: 'INVALID_MAILBOX' });
    const rows = db.prepare('SELECT type, body FROM mailbox_items WHERE mailbox = ? ORDER BY stored_at').all(request.params.mbx) as { type: string; body: string }[];
    return {
      receipts: rows.filter((r) => r.type === 'receipt').map((r) => JSON.parse(r.body)),
      replies: rows.filter((r) => r.type === 'reply').map((r) => JSON.parse(r.body)),
    };
  });

  return app;
}
