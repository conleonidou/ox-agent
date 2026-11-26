import type { FastifyInstance, FastifyRequest } from 'fastify';
import { verify } from '@ox-portal/crypto';
import {
  atobBytes,
  canonicalJson,
  checkOffer,
  decodeCampaign,
  DIGEST,
  ID,
  isBlank,
  isValidReceipt,
  normalizeMerchant,
  parseEnvelope,
  privacyIssues,
  utf8Bytes,
  type Json,
  type RuleJson,
} from '@ox-portal/shared';
import { registerAccessRoutes } from './access';
import { requireRole } from './auth';
import { getPartner, getSetting, logActivity, setSetting, transaction, type Actor, type PartnerRow, type Row } from './common';
import type { Db } from './db';
import { registerKeyRoutes } from './keys';
import { checkRedemptionInput, eraseRedemptionsForMailbox, insertRedemption, registerRedemptionRoutes, withdrawRedemptionForReply, type RedemptionLimits } from './redemptions';
import type { RelayClient } from './relay-client';
import { RelaySyncError, type RelaySync } from './relay-sync';

export { DELETION_DUE_MILLIS } from './relay-sync';

export type RoutesOptions = {
  now: () => number;
  relay: RelayClient;
  sync: RelaySync;
  /** Registers this partner with the local relay and returns its token (local development). */
  registerWithRelay: ((partnerId: string) => Promise<string>) | null;
  devTools: boolean;
  /** OX_NEXT_UPDATE_DATE: when the next OX app/catalog update is expected (YYYY-MM-DD), if known. */
  nextOxUpdate: string | null;
  redemptionLimits: RedemptionLimits;
};

export const REPLY_WINDOW_MILLIS = 30 * 86_400_000;

/** The partner agreement obligations (FR-2, plan §7). All must be accepted. */
export const OBLIGATIONS = ['NO_REIDENTIFICATION', 'NO_RESALE', 'NO_TRACKING', 'HONOUR_DELETION', 'USE_FOR_PURPOSE_ONLY'] as const;

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && ISO_DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export function registerRoutes(app: FastifyInstance, db: Db, o: RoutesOptions) {
  const partner = () => getPartner(db);
  const anyone = requireRole('OWNER', 'STAFF', 'COMPLIANCE');
  const leadReaders = requireRole('OWNER', 'STAFF');
  const deletionHandlers = requireRole('OWNER', 'COMPLIANCE');
  const owner = requireRole('OWNER');

  /** The expected date of the next OX update: the development override, else the configured date. */
  function nextOxUpdate(): { date: string; source: 'CONFIG' | 'DEV_OVERRIDE' } | null {
    const dev = getSetting(db, 'next_ox_update');
    if (dev && isIsoDate(dev)) return { date: dev, source: 'DEV_OVERRIDE' };
    return o.nextOxUpdate ? { date: o.nextOxUpdate, source: 'CONFIG' } : null;
  }

  function partnerView(p: PartnerRow) {
    const previous = db.prepare('SELECT version, replaced_at, retire_after FROM key_versions WHERE retired_at IS NULL ORDER BY version DESC').all() as {
      version: number;
      replaced_at: number;
      retire_after: number | null;
    }[];
    return {
      id: p.id,
      displayName: p.display_name,
      purpose: p.purpose,
      merchantAliases: JSON.parse(p.aliases) as string[],
      leadKey: p.lead_key,
      receiptKey: p.receipt_key,
      hasKeys: p.wrapped_keys !== null,
      keyCreatedAt: p.key_created_at,
      keyVersion: p.key_version,
      previousKeyVersions: previous.map((v) => ({ version: v.version, replacedAt: v.replaced_at, retireAfter: v.retire_after })),
      agreementAcceptedAt: p.agreement_accepted_at,
      catalogStatus: p.catalog_status,
      /** @deprecated same value as autoConfirmReceipts; kept for the current web app. */
      autoReceipt: p.auto_receipt === 1,
      autoConfirmReceipts: p.auto_receipt === 1,
      autoApplyDeletions: p.auto_apply_deletions === 1,
      relayConnected: p.relay_token !== null,
    };
  }
  const currentPartnerView = () => {
    const p = partner();
    return p ? partnerView(p) : null;
  };

  /** Whether a request asks to be logged as automatic, and is allowed to by the partner setting. */
  function automatic(request: FastifyRequest, setting: 'auto_receipt' | 'auto_apply_deletions'): 'USER' | 'AUTOMATIC' | 'OFF' {
    if ((request.body as { automatic?: unknown } | null)?.automatic !== true) return 'USER';
    return partner()?.[setting] === 1 ? 'AUTOMATIC' : 'OFF';
  }

  // ---- Partner setup (FR-2..FR-4, FR-24, FR-26) ----------------------------------------------

  app.get('/api/partner', { preHandler: anyone }, async () => ({ partner: currentPartnerView(), nextOxUpdate: nextOxUpdate() }));

  app.post('/api/partner', { preHandler: owner }, async (request, reply) => {
    if (partner()) return reply.code(409).send({ error: 'ALREADY_SET_UP' });
    const b = (request.body ?? {}) as { id?: unknown; displayName?: unknown; purpose?: unknown; tradingNames?: unknown };
    if (typeof b.id !== 'string' || !ID.test(b.id)) return reply.code(400).send({ error: 'INVALID_PARTNER_ID' });
    if (typeof b.displayName !== 'string' || isBlank(b.displayName) || b.displayName.length > 256) return reply.code(400).send({ error: 'INVALID_NAME' });
    if (typeof b.purpose !== 'string' || isBlank(b.purpose) || b.purpose.length > 256) return reply.code(400).send({ error: 'INVALID_PURPOSE' });
    if (!Array.isArray(b.tradingNames) || b.tradingNames.length === 0 || b.tradingNames.length > 32) return reply.code(400).send({ error: 'INVALID_TRADING_NAMES' });
    const aliases = [...new Set(b.tradingNames.map((n) => (typeof n === 'string' ? normalizeMerchant(n.slice(0, 512)) : '')))];
    if (aliases.some((a) => a.length === 0)) return reply.code(400).send({ error: 'INVALID_TRADING_NAMES' });
    let relayToken: string | null = null;
    if (o.registerWithRelay) {
      try {
        relayToken = await o.registerWithRelay(b.id);
      } catch {
        relayToken = null;
      }
    }
    db.prepare('INSERT INTO partner (id, display_name, purpose, aliases, relay_token, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(b.id, b.displayName.trim(), b.purpose.trim(), JSON.stringify(aliases), relayToken, o.now());
    return { partner: currentPartnerView() };
  });

  const keyRoutes = registerKeyRoutes(app, db, { now: o.now, partnerView: currentPartnerView });

  app.post('/api/partner/agreement', { preHandler: owner }, async (request, reply) => {
    const p = partner();
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const accepted = (request.body as { obligations?: unknown } | null)?.obligations;
    if (!Array.isArray(accepted) || OBLIGATIONS.some((ob) => !accepted.includes(ob))) return reply.code(400).send({ error: 'ALL_OBLIGATIONS_REQUIRED' });
    db.prepare('UPDATE partner SET agreement_accepted_at = ?, agreement_accepted_by = ? WHERE id = ?').run(o.now(), request.user!.id, p.id);
    return { partner: currentPartnerView() };
  });

  app.post('/api/partner/submit', { preHandler: owner }, async (_request, reply) => {
    const p = partner();
    if (!p?.lead_key || !p.agreement_accepted_at) return reply.code(409).send({ error: 'SETUP_INCOMPLETE' });
    if (p.catalog_status === 'DRAFT') db.prepare("UPDATE partner SET catalog_status = 'SUBMITTED' WHERE id = ?").run(p.id);
    return { partner: currentPartnerView() };
  });

  /** The catalog.v2 partner entry OX would sign (decision P4). */
  app.get('/api/partner/catalog-entry', { preHandler: anyone }, async (_request, reply) => {
    const p = partner();
    if (!p?.lead_key || !p.receipt_key) return reply.code(409).send({ error: 'NO_KEYS' });
    const campaigns = (db.prepare("SELECT id FROM campaigns WHERE status IN ('SUBMITTED', 'IN_CATALOG', 'RESUMING') ORDER BY id").all() as { id: string }[]).map((c) => c.id);
    return {
      entry: { id: p.id, displayName: p.display_name, merchantAliases: JSON.parse(p.aliases), purpose: p.purpose, leadKey: p.lead_key, receiptKey: p.receipt_key, campaigns },
      campaigns: (db.prepare("SELECT json FROM campaigns WHERE status IN ('SUBMITTED', 'IN_CATALOG', 'RESUMING') ORDER BY id").all() as { json: string }[]).map((c) => JSON.parse(c.json)),
    };
  });

  /** Automatic compliance settings (B10 item 6). `autoReceipt` is the old name of autoConfirmReceipts. */
  app.patch('/api/partner/settings', { preHandler: owner }, async (request, reply) => {
    const p = partner();
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const b = (request.body ?? {}) as { autoReceipt?: unknown; autoConfirmReceipts?: unknown; autoApplyDeletions?: unknown };
    const receipts = b.autoConfirmReceipts ?? b.autoReceipt;
    const deletions = b.autoApplyDeletions;
    if ((receipts === undefined && deletions === undefined) || (receipts !== undefined && typeof receipts !== 'boolean') || (deletions !== undefined && typeof deletions !== 'boolean')) {
      return reply.code(400).send({ error: 'INVALID_SETTING' });
    }
    transaction(db, () => {
      if (typeof receipts === 'boolean' && (p.auto_receipt === 1) !== receipts) {
        db.prepare('UPDATE partner SET auto_receipt = ? WHERE id = ?').run(receipts ? 1 : 0, p.id);
        logActivity(db, o.now(), 'USER', request.user!.id, receipts ? 'AUTO_RECEIPTS_ON' : 'AUTO_RECEIPTS_OFF');
      }
      if (typeof deletions === 'boolean' && (p.auto_apply_deletions === 1) !== deletions) {
        db.prepare('UPDATE partner SET auto_apply_deletions = ? WHERE id = ?').run(deletions ? 1 : 0, p.id);
        logActivity(db, o.now(), 'USER', request.user!.id, deletions ? 'AUTO_DELETIONS_ON' : 'AUTO_DELETIONS_OFF');
      }
    });
    return { partner: currentPartnerView() };
  });

  // ---- Relay (FR-7) ---------------------------------------------------------------------------

  /** Manual or test fetch. The API also fetches on its own every RELAY_POLL_SECONDS. */
  app.post('/api/relay/fetch', { preHandler: anyone }, async (_request, reply) => {
    try {
      return await o.sync.run();
    } catch (e) {
      if (!(e instanceof RelaySyncError)) throw e;
      const status = e.code === 'RELAY_NOT_CONNECTED' ? 409 : 502;
      return reply.code(status).send({ error: e.code, ...(e.partial ?? {}) });
    }
  });

  /**
   * What changed since `since` (epoch ms), for the web app's polling and browser notifications.
   * Counts only, never content; each count is null for a role that can't see that list.
   */
  app.get<{ Querystring: { since?: string } }>('/api/updates', { preHandler: anyone }, async (request, reply) => {
    const since = request.query.since === undefined ? 0 : Number(request.query.since);
    if (!Number.isFinite(since) || since < 0) return reply.code(400).send({ error: 'INVALID_SINCE' });
    const role = request.user!.role;
    const count = (sql: string) => (db.prepare(sql).get(since) as { n: number }).n;
    const newLeads = role === 'COMPLIANCE' ? null : count('SELECT COUNT(*) AS n FROM leads WHERE deleted_at IS NULL AND fetched_at > ?');
    const newDeletionRequests = role === 'STAFF' ? null : count("SELECT COUNT(*) AS n FROM deletions WHERE status != 'COMPLETED' AND received_at > ?");
    const latest = (
      db
        .prepare(
          `SELECT MAX(t) AS t FROM (${role === 'COMPLIANCE' ? 'SELECT NULL AS t' : 'SELECT MAX(fetched_at) AS t FROM leads WHERE deleted_at IS NULL'} UNION ALL ${role === 'STAFF' ? 'SELECT NULL' : 'SELECT MAX(received_at) FROM deletions'})`,
        )
        .get() as { t: number | null }
    ).t;
    const check = getSetting(db, 'relay_last_check');
    return { newLeads, newDeletionRequests, latest, now: o.now(), lastRelayCheck: check ? (JSON.parse(check) as unknown) : null };
  });

  // ---- Leads (FR-7..FR-11) --------------------------------------------------------------------

  const leadView = (r: Row) => ({
    id: r.id,
    mailbox: r.mailbox,
    enc: r.enc,
    ct: r.ct,
    sentAt: r.sent_at,
    fetchedAt: r.fetched_at,
    digest: r.digest,
    status: r.status,
    rejectReason: r.reject_reason,
    replyable: r.replyable === 1,
    receiptSignedAt: r.receipt_signed_at,
  });

  app.get('/api/leads', { preHandler: leadReaders }, async () => ({
    leads: (db.prepare('SELECT * FROM leads WHERE deleted_at IS NULL ORDER BY fetched_at DESC, sent_at DESC').all() as Row[]).map(leadView),
  }));

  /** The browser reports what it found when it opened a lead: a digest, or why it was rejected. */
  app.post<{ Params: { id: string } }>('/api/leads/:id/opened', { preHandler: leadReaders }, async (request, reply) => {
    const lead = db.prepare('SELECT * FROM leads WHERE id = ? AND deleted_at IS NULL').get(request.params.id) as Row | undefined;
    if (!lead) return reply.code(404).send({ error: 'NOT_FOUND' });
    const b = (request.body ?? {}) as { status?: unknown; digest?: unknown; replyable?: unknown; reason?: unknown };
    if (b.status === 'OPEN') {
      if (typeof b.digest !== 'string' || !DIGEST.test(b.digest) || typeof b.replyable !== 'boolean') return reply.code(400).send({ error: 'INVALID_REPORT' });
      const duplicate = db.prepare('SELECT id FROM leads WHERE digest = ? AND id != ? AND deleted_at IS NULL').get(b.digest, lead.id as string);
      if (duplicate) {
        db.prepare("UPDATE leads SET status = 'REJECTED', reject_reason = 'DUPLICATE' WHERE id = ?").run(lead.id as string);
      } else {
        db.prepare("UPDATE leads SET status = 'OPEN', digest = ?, replyable = ?, reject_reason = NULL WHERE id = ?").run(b.digest, b.replyable ? 1 : 0, lead.id as string);
      }
    } else if (b.status === 'REJECTED') {
      const reasons = ['CANNOT_OPEN', 'NOT_CANONICAL', 'INVALID_PAYLOAD', 'WRONG_PARTNER', 'UNKNOWN_CAMPAIGN', 'MAILBOX_MISMATCH'];
      if (typeof b.reason !== 'string' || !reasons.includes(b.reason)) return reply.code(400).send({ error: 'INVALID_REPORT' });
      db.prepare("UPDATE leads SET status = 'REJECTED', reject_reason = ? WHERE id = ?").run(b.reason, lead.id as string);
    } else {
      return reply.code(400).send({ error: 'INVALID_REPORT' });
    }
    return { lead: leadView(db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id as string) as Row) };
  });

  /**
   * FR-9: a receipt signed in the browser; checked against the stored digest and receipt key, then
   * sent to the relay. `automatic: true` (allowed only while autoConfirmReceipts is on) logs it as
   * done automatically rather than by the signed-in person.
   */
  app.post<{ Params: { id: string } }>('/api/leads/:id/receipt', { preHandler: leadReaders }, async (request, reply) => {
    const p = partner();
    const lead = db.prepare("SELECT * FROM leads WHERE id = ? AND deleted_at IS NULL AND status = 'OPEN'").get(request.params.id) as Row | undefined;
    if (!p?.receipt_key || !lead) return reply.code(404).send({ error: 'NOT_FOUND' });
    const actor = automatic(request, 'auto_receipt');
    if (actor === 'OFF') return reply.code(409).send({ error: 'AUTOMATIC_OFF' });
    if (lead.receipt_signed_at) return { lead: leadView(lead) };
    const b = (request.body ?? {}) as { receipt?: unknown; signature?: unknown };
    const signature = typeof b.signature === 'string' ? atobBytes(b.signature) : null;
    const r = b.receipt;
    if (!isValidReceipt(r) || r.partnerId !== p.id || r.leadDigest !== lead.digest || r.replyTo !== lead.mailbox || signature === null) return reply.code(400).send({ error: 'INVALID_RECEIPT' });
    if (!verify(utf8Bytes(canonicalJson(r as unknown as Json)), signature, atobBytes(p.receipt_key)!)) return reply.code(400).send({ error: 'BAD_SIGNATURE' });
    try {
      await o.relay.postReceipt(lead.mailbox as string, { receipt: r, signature: b.signature });
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    transaction(db, () => {
      db.prepare('UPDATE leads SET receipt_signed_at = ? WHERE id = ?').run(o.now(), lead.id as string);
      logActivity(db, o.now(), actor, request.user!.id, 'RECEIPT_CONFIRMED', lead.id as string);
    });
    return { lead: leadView(db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id as string) as Row) };
  });

  app.delete<{ Params: { id: string } }>('/api/leads/:id', { preHandler: leadReaders }, async (request, reply) => {
    const r = db.prepare('DELETE FROM leads WHERE id = ?').run(request.params.id);
    if (Number(r.changes) === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    return { ok: true };
  });

  // ---- Replies (FR-12..FR-15) -----------------------------------------------------------------

  const replyView = (r: Row) => {
    const ended = r.state === 'IN_WINDOW' && o.now() - (r.sent_at as number) > REPLY_WINDOW_MILLIS;
    const code = db.prepare('SELECT expires_at, redeemed_at FROM redemptions WHERE reply_id = ?').get(r.reply_id as string) as { expires_at: number; redeemed_at: number | null } | undefined;
    return {
      replyId: r.reply_id,
      leadId: r.lead_id,
      mailbox: r.mailbox,
      title: r.title,
      body: r.body,
      validUntil: r.valid_until,
      sentAt: r.sent_at,
      // Honest states only (FR-13): the portal never learns whether a reply was fetched or read.
      state: ended ? 'WINDOW_ENDED' : r.state,
      // A code was issued with this offer (the code itself is not stored). Redeemed is the merchant's own counter record.
      redemption: code ? { expiresAt: code.expires_at, redeemedAt: code.redeemed_at } : null,
    };
  };

  app.get('/api/replies', { preHandler: leadReaders }, async () => ({
    replies: (db.prepare('SELECT * FROM replies ORDER BY sent_at DESC').all() as Row[]).map(replyView),
  }));

  /**
   * Sends a sealed offer. With `redemption: {code, expiresAt?, campaignId?}` the code is registered
   * in the same step; `body` must then be the offer text with the code replaced by `{code}`.
   */
  app.post<{ Params: { id: string } }>('/api/leads/:id/replies', { preHandler: leadReaders }, async (request, reply) => {
    const p = partner();
    const lead = db.prepare("SELECT * FROM leads WHERE id = ? AND deleted_at IS NULL AND status = 'OPEN'").get(request.params.id) as Row | undefined;
    if (!p || !lead) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (lead.replyable !== 1) return reply.code(409).send({ error: 'NO_REPLY_KEY' });
    const b = (request.body ?? {}) as { envelope?: unknown; title?: unknown; body?: unknown; validUntil?: unknown; redemption?: unknown };
    const env = parseEnvelope(b.envelope);
    if (env === null || env.kind !== 'reply' || env.partnerId !== p.id || env.mailbox !== lead.mailbox) return reply.code(400).send({ error: 'INVALID_ENVELOPE' });
    if (typeof b.title !== 'string' || typeof b.body !== 'string' || (b.validUntil !== null && typeof b.validUntil !== 'string')) return reply.code(400).send({ error: 'INVALID_OFFER' });
    const check = checkOffer(b.title, b.body, b.validUntil, new Date(o.now()));
    if (check.errors.length > 0) return reply.code(400).send({ error: 'INVALID_OFFER', messages: check.errors });
    if (db.prepare('SELECT 1 FROM replies WHERE reply_id = ?').get(env.replyId!)) return reply.code(409).send({ error: 'DUPLICATE_REPLY' });
    const code = b.redemption === undefined || b.redemption === null ? null : checkRedemptionInput(db, b.redemption, { title: b.title, body: b.body, validUntil: b.validUntil, nowMillis: o.now() });
    if (code && !code.ok) return reply.code(400).send({ error: code.error });
    try {
      await o.relay.postReply(env.mailbox, env);
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    transaction(db, () => {
      db.prepare('INSERT INTO replies (reply_id, lead_id, mailbox, title, body, valid_until, created_by, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        env.replyId!,
        lead.id as string,
        env.mailbox,
        b.title as string,
        b.body as string,
        b.validUntil as string | null,
        request.user!.id,
        o.now(),
      );
      if (code?.ok) insertRedemption(db, code, { replyId: env.replyId!, title: b.title as string, userId: request.user!.id, nowMillis: o.now() });
    });
    return { reply: replyView(db.prepare('SELECT * FROM replies WHERE reply_id = ?').get(env.replyId!) as Row) };
  });

  app.post<{ Params: { replyId: string } }>('/api/replies/:replyId/withdraw', { preHandler: leadReaders }, async (request, reply) => {
    const r = db.prepare("SELECT * FROM replies WHERE reply_id = ? AND state = 'IN_WINDOW'").get(request.params.replyId) as Row | undefined;
    if (!r) return reply.code(404).send({ error: 'NOT_FOUND' });
    try {
      await o.relay.withdrawReply(r.mailbox as string, r.reply_id as string);
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    transaction(db, () => {
      db.prepare("UPDATE replies SET state = 'WITHDRAWN', withdrawn_at = ? WHERE reply_id = ?").run(o.now(), r.reply_id as string);
      withdrawRedemptionForReply(db, r.reply_id as string, o.now());
    });
    return { reply: replyView(db.prepare('SELECT * FROM replies WHERE reply_id = ?').get(r.reply_id as string) as Row) };
  });

  // ---- Deletion requests (FR-21..FR-23) -------------------------------------------------------

  const deletionView = (r: Row) => ({
    id: r.id,
    enc: r.enc,
    ct: r.ct,
    mailbox: r.status === 'COMPLETED' ? null : r.mailbox,
    leadDigest: r.status === 'COMPLETED' ? null : r.lead_digest,
    receivedAt: r.received_at,
    dueAt: r.due_at,
    status: r.status,
    outcome: r.outcome,
    completedAt: r.completed_at,
    completedBy: r.completed_by === 'AUTOMATIC' ? 'automatic' : r.completed_by === 'USER' ? 'user' : null,
    heldLeads: r.status === 'OPEN' && r.lead_digest ? (db.prepare('SELECT COUNT(*) AS n FROM leads WHERE digest = ?').get(r.lead_digest) as { n: number }).n : 0,
    heldReplies: r.status === 'OPEN' && r.mailbox ? (db.prepare('SELECT COUNT(*) AS n FROM replies WHERE mailbox = ?').get(r.mailbox) as { n: number }).n : 0,
  });

  /**
   * Deletion handlers always; Staff too while autoApplyDeletions is on, and only with
   * `automatic: true`, so whoever unlocks the inbox can apply requests without delay.
   */
  function canHandleDeletion(request: FastifyRequest): 'USER' | 'AUTOMATIC' | 'FORBIDDEN' | 'OFF' {
    const mode = automatic(request, 'auto_apply_deletions');
    if (mode === 'OFF') return 'OFF';
    if (request.user!.role === 'STAFF' && mode !== 'AUTOMATIC') return 'FORBIDDEN';
    return mode;
  }
  const deletionActors = requireRole('OWNER', 'COMPLIANCE', 'STAFF');

  app.get('/api/deletions', { preHandler: deletionHandlers }, async () => ({
    deletions: (db.prepare("SELECT * FROM deletions ORDER BY (status = 'COMPLETED'), due_at").all() as Row[]).map(deletionView),
  }));

  /**
   * Requests still to be applied (SEALED or OPEN), for the browser to apply automatically on
   * unlock. Owner and Compliance always; Staff only while autoApplyDeletions is on.
   */
  app.get('/api/deletions/pending', { preHandler: deletionActors }, async (request, reply) => {
    const p = partner();
    if (request.user!.role === 'STAFF' && p?.auto_apply_deletions !== 1) return reply.code(403).send({ error: 'FORBIDDEN' });
    return {
      autoApplyDeletions: p?.auto_apply_deletions === 1,
      deletions: (db.prepare("SELECT id, enc, ct, mailbox, lead_digest, status, received_at, due_at FROM deletions WHERE status IN ('SEALED', 'OPEN') ORDER BY due_at").all() as Row[]).map((r) => ({
        id: r.id,
        enc: r.enc,
        ct: r.ct,
        mailbox: r.mailbox,
        leadDigest: r.lead_digest,
        status: r.status,
        receivedAt: r.received_at,
        dueAt: r.due_at,
      })),
    };
  });

  app.post<{ Params: { id: string } }>('/api/deletions/:id/opened', { preHandler: deletionActors }, async (request, reply) => {
    const mode = canHandleDeletion(request);
    if (mode === 'FORBIDDEN') return reply.code(403).send({ error: 'FORBIDDEN' });
    if (mode === 'OFF') return reply.code(409).send({ error: 'AUTOMATIC_OFF' });
    const d = db.prepare("SELECT * FROM deletions WHERE id = ? AND status IN ('SEALED', 'OPEN')").get(request.params.id) as Row | undefined;
    if (!d) return reply.code(404).send({ error: 'NOT_FOUND' });
    const b = (request.body ?? {}) as { status?: unknown; leadDigest?: unknown };
    if (b.status === 'OPEN' && typeof b.leadDigest === 'string' && DIGEST.test(b.leadDigest)) {
      db.prepare("UPDATE deletions SET status = 'OPEN', lead_digest = ? WHERE id = ?").run(b.leadDigest, d.id as string);
    } else if (b.status === 'REJECTED') {
      transaction(db, () => {
        db.prepare("UPDATE deletions SET status = 'REJECTED' WHERE id = ?").run(d.id as string);
        logActivity(db, o.now(), mode, request.user!.id, 'DELETION_REJECTED', d.id as string);
      });
    } else {
      return reply.code(400).send({ error: 'INVALID_REPORT' });
    }
    return { deletion: deletionView(db.prepare('SELECT * FROM deletions WHERE id = ?').get(d.id as string) as Row) };
  });

  /**
   * FR-22: delete the lead and every reply to its mailbox, withdraw replies still on the relay,
   * erase redemption-code links, keep only id and dates. A person confirms `copiesRemoved: true`;
   * an automatic completion (`automatic: true`, autoApplyDeletions on) doesn't, and is logged as such.
   */
  app.post<{ Params: { id: string } }>('/api/deletions/:id/complete', { preHandler: deletionActors }, async (request, reply) => {
    const mode = canHandleDeletion(request);
    if (mode === 'FORBIDDEN') return reply.code(403).send({ error: 'FORBIDDEN' });
    if (mode === 'OFF') return reply.code(409).send({ error: 'AUTOMATIC_OFF' });
    const d = db.prepare("SELECT * FROM deletions WHERE id = ? AND status = 'OPEN'").get(request.params.id) as Row | undefined;
    if (!d) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (mode === 'USER' && (request.body as { copiesRemoved?: unknown } | null)?.copiesRemoved !== true) return reply.code(400).send({ error: 'CONFIRM_COPIES_REMOVED' });
    const mailbox = d.mailbox as string;
    const leadsHeld = (db.prepare('SELECT COUNT(*) AS n FROM leads WHERE digest = ?').get(d.lead_digest as string) as { n: number }).n;
    const open = db.prepare("SELECT reply_id FROM replies WHERE mailbox = ? AND state = 'IN_WINDOW'").all(mailbox) as { reply_id: string }[];
    try {
      for (const r of open) await o.relay.withdrawReply(mailbox, r.reply_id);
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    const actor: Actor = mode;
    transaction(db, () => {
      eraseRedemptionsForMailbox(db, mailbox, o.now());
      db.prepare('DELETE FROM leads WHERE digest = ? OR mailbox = ?').run(d.lead_digest as string, mailbox);
      db.prepare('DELETE FROM replies WHERE mailbox = ?').run(mailbox);
      db.prepare("UPDATE deletions SET status = 'COMPLETED', outcome = ?, completed_at = ?, completed_by = ?, enc = NULL, ct = NULL, mailbox = NULL, lead_digest = NULL WHERE id = ?").run(
        leadsHeld > 0 ? 'DELETED' : 'NOTHING_HELD',
        o.now(),
        actor,
        d.id as string,
      );
      logActivity(db, o.now(), actor, request.user!.id, 'DELETION_COMPLETED', d.id as string);
    });
    return { deletion: deletionView(db.prepare('SELECT * FROM deletions WHERE id = ?').get(d.id as string) as Row), withdrawnReplies: open.length };
  });

  /** The compliance log: what was done, when, by whom or automatically. IDs only, never content. */
  app.get<{ Querystring: { limit?: string } }>('/api/compliance/log', { preHandler: deletionHandlers }, async (request) => {
    const limit = Math.min(500, Math.max(1, Number(request.query.limit ?? 100) || 100));
    const rows = db
      .prepare('SELECT l.id, l.at, l.actor, l.user_id, u.display_name, l.action, l.subject FROM activity_log l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT ?')
      .all(limit) as Row[];
    return {
      entries: rows.map((r) => ({
        id: r.id,
        at: r.at,
        actor: (r.actor as string).toLowerCase(),
        userId: r.user_id,
        userName: r.display_name,
        action: r.action,
        subject: r.subject,
      })),
    };
  });

  // ---- Campaigns (FR-16..FR-20) ---------------------------------------------------------------

  /**
   * When a campaign is expected to reach phones: not before the next OX update (campaigns ship with
   * the signed catalog, D4) and not before its own scheduled start (validFrom).
   */
  function goesLive(status: string, validFrom: string): { expected: string | null; reason: 'NEXT_OX_UPDATE' | 'SCHEDULED_START' | null } {
    const start = validFrom.slice(0, 10);
    const today = new Date(o.now()).toISOString().slice(0, 10);
    if (['DRAFT', 'SUBMITTED', 'RESUMING'].includes(status)) {
      const next = nextOxUpdate()?.date ?? null;
      if (next === null) return start > today ? { expected: start, reason: 'SCHEDULED_START' } : { expected: null, reason: 'NEXT_OX_UPDATE' };
      return start > next ? { expected: start, reason: 'SCHEDULED_START' } : { expected: next, reason: 'NEXT_OX_UPDATE' };
    }
    if ((status === 'IN_CATALOG' || status === 'PAUSING') && start > today) return { expected: start, reason: 'SCHEDULED_START' };
    return { expected: null, reason: null };
  }

  const campaignView = (r: Row) => {
    const campaign = JSON.parse(r.json as string) as { validFrom: string };
    return { id: r.id, campaign, status: r.status, updatedAt: r.updated_at, submittedAt: r.submitted_at, goesLive: goesLive(r.status as string, campaign.validFrom) };
  };

  function validateCampaign(json: unknown, partnerId: string): { ok: true; text: string; id: string } | { ok: false; error: string; messages?: string[] } {
    if (typeof json !== 'object' || json === null) return { ok: false, error: 'INVALID_CAMPAIGN' };
    const text = JSON.stringify(json);
    const decoded = decodeCampaign(text);
    if (decoded.kind === 'rejected') return { ok: false, error: 'REJECTED_BY_DECODER', messages: [decoded.reason] };
    if (decoded.campaign.merchantId !== partnerId) return { ok: false, error: 'WRONG_MERCHANT' };
    if (decoded.campaign.synthetic) return { ok: false, error: 'SYNTHETIC_NOT_ALLOWED' };
    const issues = privacyIssues((json as { rule: RuleJson }).rule);
    if (issues.length > 0) return { ok: false, error: 'TOO_NARROW', messages: issues.map((i) => i.message) };
    return { ok: true, text, id: decoded.campaign.id };
  }

  app.get('/api/campaigns', { preHandler: leadReaders }, async () => ({
    campaigns: (db.prepare('SELECT * FROM campaigns ORDER BY updated_at DESC').all() as Row[]).map(campaignView),
    nextOxUpdate: nextOxUpdate(),
  }));

  app.post('/api/campaigns', { preHandler: leadReaders }, async (request, reply) => {
    const p = partner();
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const v = validateCampaign((request.body as { campaign?: unknown } | null)?.campaign, p.id);
    if (!v.ok) return reply.code(400).send(v);
    const existing = db.prepare('SELECT status FROM campaigns WHERE id = ?').get(v.id) as { status: string } | undefined;
    if (existing && existing.status !== 'DRAFT') return reply.code(409).send({ error: 'NOT_A_DRAFT' });
    db.prepare('INSERT INTO campaigns (id, json, status, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_by = excluded.updated_by, updated_at = excluded.updated_at').run(
      v.id,
      v.text,
      'DRAFT',
      request.user!.id,
      o.now(),
    );
    return { campaign: campaignView(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(v.id) as Row) };
  });

  const TRANSITIONS: Record<string, Record<string, string>> = {
    submit: { DRAFT: 'SUBMITTED' },
    withdraw: { SUBMITTED: 'WITHDRAWN' },
    pause: { IN_CATALOG: 'PAUSING', RESUMING: 'PAUSED' },
    resume: { PAUSED: 'RESUMING', PAUSING: 'IN_CATALOG' },
  };

  app.post<{ Params: { id: string; action: string } }>('/api/campaigns/:id/:action', { preHandler: owner }, async (request, reply) => {
    const table = TRANSITIONS[request.params.action];
    if (!table) return reply.code(404).send({ error: 'NOT_FOUND' });
    const c = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(request.params.id) as Row | undefined;
    if (!c) return reply.code(404).send({ error: 'NOT_FOUND' });
    const next = table[c.status as string];
    if (!next) return reply.code(409).send({ error: 'INVALID_TRANSITION', from: c.status });
    db.prepare("UPDATE campaigns SET status = ?, updated_by = ?, updated_at = ?, submitted_at = COALESCE(submitted_at, CASE WHEN ? = 'SUBMITTED' THEN ? END) WHERE id = ?").run(
      next,
      request.user!.id,
      o.now(),
      next,
      o.now(),
      c.id as string,
    );
    return { campaign: campaignView(db.prepare('SELECT * FROM campaigns WHERE id = ?').get(c.id as string) as Row) };
  });

  app.delete<{ Params: { id: string } }>('/api/campaigns/:id', { preHandler: leadReaders }, async (request, reply) => {
    const r = db.prepare("DELETE FROM campaigns WHERE id = ? AND status = 'DRAFT'").run(request.params.id);
    if (Number(r.changes) === 0) return reply.code(409).send({ error: 'ONLY_DRAFTS' });
    return { ok: true };
  });

  // ---- Overview (FR-5) ------------------------------------------------------------------------

  app.get('/api/overview', { preHandler: anyone }, async () => {
    const count = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as { n: number }).n;
    const nextDue = db.prepare("SELECT MIN(due_at) AS t FROM deletions WHERE status != 'COMPLETED'").get() as { t: number | null };
    const check = getSetting(db, 'relay_last_check');
    return {
      newLeads: count("SELECT COUNT(*) AS n FROM leads WHERE deleted_at IS NULL AND status != 'REJECTED' AND receipt_signed_at IS NULL"),
      repliesInWindow: count("SELECT COUNT(*) AS n FROM replies WHERE state = 'IN_WINDOW' AND sent_at >= ?", o.now() - REPLY_WINDOW_MILLIS),
      openDeletions: count("SELECT COUNT(*) AS n FROM deletions WHERE status != 'COMPLETED'"),
      nextDeletionDue: nextDue.t,
      activeCampaigns: count("SELECT COUNT(*) AS n FROM campaigns WHERE status IN ('IN_CATALOG', 'PAUSING')"),
      nextOxUpdate: nextOxUpdate(),
      lastRelayCheck: check ? (JSON.parse(check) as unknown) : null,
    };
  });

  registerAccessRoutes(app, db, { now: o.now });
  registerRedemptionRoutes(app, db, { now: o.now, limits: o.redemptionLimits });

  // ---- Development only: stand in for OX shipping a newly signed catalog ----------------------

  if (o.devTools) {
    app.post('/api/dev/catalog-shipped', { preHandler: owner }, async () => {
      const p = partner();
      if (p && p.catalog_status !== 'DRAFT') db.prepare("UPDATE partner SET catalog_status = 'IN_CATALOG' WHERE id = ?").run(p.id);
      db.exec("UPDATE campaigns SET status = CASE status WHEN 'SUBMITTED' THEN 'IN_CATALOG' WHEN 'PAUSING' THEN 'PAUSED' WHEN 'RESUMING' THEN 'IN_CATALOG' ELSE status END");
      keyRoutes.catalogShipped();
      return { ok: true };
    });

    /** Sets (or clears, with null) the expected date of the next OX update, overriding OX_NEXT_UPDATE_DATE. */
    app.post('/api/dev/next-update', { preHandler: owner }, async (request, reply) => {
      const date = (request.body as { date?: unknown } | null)?.date;
      if (date !== null && !isIsoDate(date)) return reply.code(400).send({ error: 'INVALID_DATE' });
      setSetting(db, 'next_ox_update', date);
      return { nextOxUpdate: nextOxUpdate() };
    });
  }
}
