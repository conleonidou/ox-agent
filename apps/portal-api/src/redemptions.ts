import { createHmac, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { base64Url, CODE_PLACEHOLDER, ID, normaliseRedemptionCode } from '@ox-portal/shared';
import { requireRole } from './auth';
import { getPartner, transaction, type Row } from './common';
import type { Db } from './db';

/**
 * Redemption codes (decision B10 item 5, docs/api-contract-v2.md §6). The browser makes the code
 * and writes it into the sealed offer; the API receives it once, over TLS, when the offer is sent,
 * and keeps only HMAC-SHA256(pepper, normalised code). The pepper is a random per-partner secret
 * that never leaves the server. Checking a typed code recomputes the HMAC. No customer data is
 * returned: only the offer title and dates.
 */

export const DEFAULT_CODE_LIFETIME_MILLIS = 366 * 86_400_000;
const MAX_CODE_LIFETIME_MILLIS = 366 * 86_400_000;

export type RedemptionLimits = { failuresPerUser: number; failuresPerPartner: number; windowMillis: number };
export const DEFAULT_REDEMPTION_LIMITS: RedemptionLimits = { failuresPerUser: 10, failuresPerPartner: 50, windowMillis: 10 * 60_000 };

export type CodeStatus = 'VALID' | 'ALREADY_USED' | 'EXPIRED' | 'WITHDRAWN' | 'UNKNOWN';

function pepper(db: Db): string {
  const p = getPartner(db)!;
  if (p.redemption_pepper) return p.redemption_pepper;
  const fresh = base64Url(randomBytes(32));
  db.prepare('UPDATE partner SET redemption_pepper = ? WHERE id = ? AND redemption_pepper IS NULL').run(fresh, p.id);
  return getPartner(db)!.redemption_pepper!;
}

export const codeHash = (db: Db, normalised: string) => createHmac('sha256', pepper(db)).update(normalised, 'utf8').digest('hex');

/** The code as letters and digits only, to spot it in offer text however it was punctuated. */
const bare = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export type RedemptionInput = { code: string; expiresAt?: string | null; campaignId?: string | null };

/**
 * Validates a redemption to be registered with a reply. `storedTitle`/`storedBody` are the copies
 * of the offer text the API keeps: they must contain `{code}`, never the code itself.
 */
export function checkRedemptionInput(
  db: Db,
  input: unknown,
  offer: { title: string; body: string; validUntil: string | null; nowMillis: number },
): { ok: true; normalised: string; expiresAt: number; campaignId: string | null } | { ok: false; error: string } {
  const r = input as Partial<RedemptionInput> | null;
  if (typeof r !== 'object' || r === null || typeof r.code !== 'string') return { ok: false, error: 'INVALID_CODE' };
  const normalised = normaliseRedemptionCode(r.code);
  if (normalised === null) return { ok: false, error: 'INVALID_CODE' };
  if (!offer.body.includes(CODE_PLACEHOLDER)) return { ok: false, error: 'CODE_PLACEHOLDER_MISSING' };
  const code = bare(normalised);
  if (bare(offer.body).includes(code) || bare(offer.title).includes(code)) return { ok: false, error: 'CODE_IN_CLEAR' };
  let expiresAt: number;
  if (r.expiresAt !== undefined && r.expiresAt !== null) {
    expiresAt = typeof r.expiresAt === 'string' ? Date.parse(r.expiresAt) : Number.NaN;
  } else if (offer.validUntil !== null) {
    expiresAt = Date.parse(offer.validUntil);
  } else {
    expiresAt = offer.nowMillis + DEFAULT_CODE_LIFETIME_MILLIS;
  }
  if (Number.isNaN(expiresAt) || expiresAt <= offer.nowMillis || expiresAt - offer.nowMillis > MAX_CODE_LIFETIME_MILLIS) return { ok: false, error: 'INVALID_EXPIRY' };
  const campaignId = r.campaignId ?? null;
  if (campaignId !== null && (typeof campaignId !== 'string' || !ID.test(campaignId) || !db.prepare('SELECT 1 FROM campaigns WHERE id = ?').get(campaignId))) {
    return { ok: false, error: 'UNKNOWN_CAMPAIGN' };
  }
  if (db.prepare('SELECT 1 FROM redemptions WHERE code_hash = ?').get(codeHash(db, normalised))) return { ok: false, error: 'DUPLICATE_CODE' };
  return { ok: true, normalised, expiresAt, campaignId };
}

export function insertRedemption(db: Db, v: { normalised: string; expiresAt: number; campaignId: string | null }, reply: { replyId: string; title: string; userId: string; nowMillis: number }) {
  db.prepare('INSERT INTO redemptions (id, reply_id, code_hash, offer_title, campaign_id, issued_by, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    base64Url(randomBytes(16)),
    reply.replyId,
    codeHash(db, v.normalised),
    reply.title,
    v.campaignId,
    reply.userId,
    reply.nowMillis,
    v.expiresAt,
  );
}

/** Erases the link from codes to a mailbox's replies (deletion request). Counts stay for statistics. */
export function eraseRedemptionsForMailbox(db: Db, mailbox: string, nowMillis: number) {
  db.prepare('UPDATE redemptions SET reply_id = NULL, code_hash = NULL, erased_at = ? WHERE reply_id IN (SELECT reply_id FROM replies WHERE mailbox = ?)').run(nowMillis, mailbox);
}

export function withdrawRedemptionForReply(db: Db, replyId: string, nowMillis: number) {
  db.prepare('UPDATE redemptions SET withdrawn_at = ? WHERE reply_id = ? AND withdrawn_at IS NULL').run(nowMillis, replyId);
}

export function registerRedemptionRoutes(app: FastifyInstance, db: Db, o: { now: () => number; limits: RedemptionLimits }) {
  const counter = requireRole('OWNER', 'STAFF');

  // Failed attempts (unknown or malformed codes), in memory only: per user and for the whole partner.
  const failures = new Map<string, number[]>();
  const recentFailures = (key: string) => {
    const since = o.now() - o.limits.windowMillis;
    const list = (failures.get(key) ?? []).filter((t) => t > since);
    failures.set(key, list);
    return list;
  };
  function limited(request: FastifyRequest, reply: FastifyReply): boolean {
    const mine = recentFailures(`u:${request.user!.id}`);
    const all = recentFailures('partner');
    if (mine.length >= o.limits.failuresPerUser || all.length >= o.limits.failuresPerPartner) {
      const oldest = Math.min(...(mine.length >= o.limits.failuresPerUser ? mine : all));
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + o.limits.windowMillis - o.now()) / 1000));
      reply.header('retry-after', String(retryAfterSeconds));
      void reply.code(429).send({ error: 'TOO_MANY_ATTEMPTS', retryAfterSeconds });
      return true;
    }
    return false;
  }
  function fail(request: FastifyRequest) {
    recentFailures(`u:${request.user!.id}`).push(o.now());
    recentFailures('partner').push(o.now());
  }

  function lookup(input: unknown) {
    if (typeof input !== 'string' || !getPartner(db)) return null;
    const normalised = normaliseRedemptionCode(input);
    if (normalised === null) return null;
    return (db.prepare('SELECT * FROM redemptions WHERE code_hash = ?').get(codeHash(db, normalised)) as Row | undefined) ?? null;
  }

  const nameOf = (userId: string | number | null) =>
    userId === null ? null : ((db.prepare('SELECT display_name FROM users WHERE id = ?').get(userId) as { display_name: string } | undefined)?.display_name ?? null);

  function statusOf(r: Row): CodeStatus {
    if (r.redeemed_at !== null) return 'ALREADY_USED';
    if (r.withdrawn_at !== null) return 'WITHDRAWN';
    if ((r.expires_at as number) <= o.now()) return 'EXPIRED';
    return 'VALID';
  }

  const view = (r: Row, status: string) => ({
    status,
    offer: { title: r.offer_title, issuedAt: r.issued_at, expiresAt: r.expires_at },
    redeemedAt: r.redeemed_at,
    redeemedBy: nameOf(r.redeemed_by ?? null),
  });

  /** What a typed code is, without using it. */
  app.post('/api/redemptions/check', { preHandler: counter }, async (request, reply) => {
    if (limited(request, reply)) return reply;
    const r = lookup((request.body as { code?: unknown } | null)?.code);
    if (!r) {
      fail(request);
      return { status: 'UNKNOWN', offer: null, redeemedAt: null, redeemedBy: null };
    }
    return view(r, statusOf(r));
  });

  /**
   * Marks a valid code as used, recording when and by whom. Idempotent: the same person
   * redeeming the same code again within 10 minutes (a retry) gets REDEEMED again, not ALREADY_USED.
   */
  app.post('/api/redemptions/redeem', { preHandler: counter }, async (request, reply) => {
    if (limited(request, reply)) return reply;
    const r = lookup((request.body as { code?: unknown } | null)?.code);
    if (!r) {
      fail(request);
      return { status: 'UNKNOWN', offer: null, redeemedAt: null, redeemedBy: null };
    }
    const status = statusOf(r);
    if (status === 'ALREADY_USED' && r.redeemed_by === request.user!.id && o.now() - (r.redeemed_at as number) < 10 * 60_000) return { ...view(r, 'REDEEMED'), repeat: true };
    if (status !== 'VALID') return view(r, status);
    const changed = transaction(db, () => Number(db.prepare('UPDATE redemptions SET redeemed_at = ?, redeemed_by = ? WHERE id = ? AND redeemed_at IS NULL').run(o.now(), request.user!.id, r.id as string).changes));
    const after = db.prepare('SELECT * FROM redemptions WHERE id = ?').get(r.id as string) as Row;
    return changed === 1 ? { ...view(after, 'REDEEMED'), repeat: false } : view(after, statusOf(after));
  });

  /**
   * Registers a code for a reply already sent (normally the code is registered with the reply
   * itself, see POST /api/leads/:id/replies). The reply's stored text must hold `{code}`.
   */
  app.post('/api/redemptions', { preHandler: counter }, async (request, reply) => {
    const b = (request.body ?? {}) as { replyId?: unknown; code?: unknown; expiresAt?: unknown; campaignId?: unknown };
    const rep = typeof b.replyId === 'string' ? (db.prepare("SELECT * FROM replies WHERE reply_id = ? AND state = 'IN_WINDOW'").get(b.replyId) as Row | undefined) : undefined;
    if (!rep) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (db.prepare('SELECT 1 FROM redemptions WHERE reply_id = ?').get(rep.reply_id as string)) return reply.code(409).send({ error: 'ALREADY_REGISTERED' });
    const v = checkRedemptionInput(db, b, { title: rep.title as string, body: rep.body as string, validUntil: rep.valid_until as string | null, nowMillis: o.now() });
    if (!v.ok) return reply.code(400).send({ error: v.error });
    insertRedemption(db, v, { replyId: rep.reply_id as string, title: rep.title as string, userId: request.user!.id, nowMillis: o.now() });
    return { ok: true, expiresAt: v.expiresAt };
  });

  /** Issued and redeemed counts per offer title and per campaign. Counts only. */
  app.get('/api/offers/stats', { preHandler: counter }, async () => {
    const t = o.now();
    const byOffer = db
      .prepare(
        'SELECT offer_title AS title, COUNT(*) AS issued, SUM(redeemed_at IS NOT NULL) AS redeemed, SUM(redeemed_at IS NULL AND withdrawn_at IS NULL AND erased_at IS NULL AND expires_at > ?) AS open, MAX(issued_at) AS lastIssuedAt FROM redemptions GROUP BY offer_title ORDER BY lastIssuedAt DESC',
      )
      .all(t);
    const byCampaign = db
      .prepare('SELECT campaign_id AS campaignId, COUNT(*) AS issued, SUM(redeemed_at IS NOT NULL) AS redeemed FROM redemptions GROUP BY campaign_id ORDER BY campaign_id IS NULL, campaign_id')
      .all();
    const totals = db.prepare('SELECT COUNT(*) AS issued, COALESCE(SUM(redeemed_at IS NOT NULL), 0) AS redeemed FROM redemptions').get();
    return { offers: byOffer, campaigns: byCampaign, totals };
  });
}
