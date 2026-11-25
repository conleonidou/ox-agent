import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { verify } from '@ox-portal/crypto';
import {
  atobBytes,
  base64Url,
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
import { requireRole } from './auth';
import type { Db } from './db';
import type { RelayClient } from './relay-client';

export type RoutesOptions = {
  now: () => number;
  relay: RelayClient;
  /** Registers this partner with the local relay and returns its token (local development). */
  registerWithRelay: ((partnerId: string) => Promise<string>) | null;
  devTools: boolean;
};

/** Deletion requests are due one month after they arrive. Placeholder pending legal review (Q10). */
export const DELETION_DUE_MILLIS = 30 * 86_400_000;
export const REPLY_WINDOW_MILLIS = 30 * 86_400_000;

/** The partner agreement obligations (FR-2, plan §7). All must be accepted. */
export const OBLIGATIONS = ['NO_REIDENTIFICATION', 'NO_RESALE', 'NO_TRACKING', 'HONOUR_DELETION', 'USE_FOR_PURPOSE_ONLY'] as const;

const FORBIDDEN_FIELDS = new Set(['privateKey', 'secretKey', 'summary', 'plaintext', 'passphrase']);
function forbiddenField(value: unknown, depth = 0): string | null {
  if (depth > 8 || typeof value !== 'object' || value === null) return null;
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_FIELDS.has(k)) return k;
    const inner = forbiddenField(v, depth + 1);
    if (inner) return inner;
  }
  return null;
}

/** A database row: SQLite values only, so rows can be passed straight back into queries. */
type Row = Record<string, string | number | null>;

type PartnerRow = {
  id: string;
  display_name: string;
  purpose: string;
  aliases: string;
  lead_key: string | null;
  receipt_key: string | null;
  wrapped_keys: string | null;
  key_created_at: number | null;
  agreement_accepted_at: number | null;
  catalog_status: string;
  catalog_campaigns: string;
  auto_receipt: number;
  relay_token: string | null;
  created_at: number;
};

const key32 = (v: unknown): v is string => typeof v === 'string' && atobBytes(v)?.length === 32;
const isWrapped = (v: unknown) =>
  typeof v === 'object' && v !== null && ['lead', 'receipt'].every((k) => {
    const w = (v as Row)[k] as Row | undefined;
    return w?.schema === 'wrapped.v1' && typeof w.salt === 'string' && typeof w.iv === 'string' && typeof w.data === 'string' && typeof w.iterations === 'number' && w.iterations >= 100_000;
  });

export function registerRoutes(app: FastifyInstance, db: Db, o: RoutesOptions) {
  // Defence in depth (NFR-1): nothing that looks like a private key or plaintext lead is accepted.
  app.addHook('preHandler', async (request, reply) => {
    const field = forbiddenField(request.body);
    if (field) return reply.code(400).send({ error: 'PLAINTEXT_NOT_ACCEPTED', field });
  });

  const partner = () => db.prepare('SELECT * FROM partner LIMIT 1').get() as PartnerRow | undefined;
  const anyone = requireRole('OWNER', 'STAFF', 'COMPLIANCE');
  const leadReaders = requireRole('OWNER', 'STAFF');
  const deletionHandlers = requireRole('OWNER', 'COMPLIANCE');
  const owner = requireRole('OWNER');

  function partnerView(p: PartnerRow) {
    return {
      id: p.id,
      displayName: p.display_name,
      purpose: p.purpose,
      merchantAliases: JSON.parse(p.aliases) as string[],
      leadKey: p.lead_key,
      receiptKey: p.receipt_key,
      hasKeys: p.wrapped_keys !== null,
      keyCreatedAt: p.key_created_at,
      agreementAcceptedAt: p.agreement_accepted_at,
      catalogStatus: p.catalog_status,
      autoReceipt: p.auto_receipt === 1,
      relayConnected: p.relay_token !== null,
    };
  }

  // ---- Partner setup (FR-2..FR-4, FR-24, FR-26) ----------------------------------------------

  app.get('/api/partner', { preHandler: anyone }, async () => {
    const p = partner();
    return { partner: p ? partnerView(p) : null };
  });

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
    return { partner: partnerView(partner()!) };
  });

  /** Public keys plus the passphrase-wrapped private keys the browser made. Replacing them is a rotation. */
  app.put('/api/partner/keys', { preHandler: owner }, async (request, reply) => {
    const p = partner();
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const b = (request.body ?? {}) as { leadKey?: unknown; receiptKey?: unknown; wrappedKeys?: unknown };
    if (!key32(b.leadKey) || !key32(b.receiptKey) || !isWrapped(b.wrappedKeys)) return reply.code(400).send({ error: 'INVALID_KEYS' });
    const rotation = p.lead_key !== null;
    db.prepare('UPDATE partner SET lead_key = ?, receipt_key = ?, wrapped_keys = ?, key_created_at = ?, catalog_status = ? WHERE id = ?').run(
      b.leadKey,
      b.receiptKey,
      JSON.stringify(b.wrappedKeys),
      o.now(),
      rotation ? 'CHANGE_REQUESTED' : p.catalog_status,
      p.id,
    );
    return { partner: partnerView(partner()!), rotation };
  });

  app.get('/api/partner/keys/wrapped', { preHandler: anyone }, async (_request, reply) => {
    const p = partner();
    if (!p?.wrapped_keys) return reply.code(404).send({ error: 'NO_KEYS' });
    return { wrappedKeys: JSON.parse(p.wrapped_keys), leadKey: p.lead_key, receiptKey: p.receipt_key };
  });

  app.post('/api/partner/agreement', { preHandler: owner }, async (request, reply) => {
    const p = partner();
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const accepted = (request.body as { obligations?: unknown } | null)?.obligations;
    if (!Array.isArray(accepted) || OBLIGATIONS.some((ob) => !accepted.includes(ob))) return reply.code(400).send({ error: 'ALL_OBLIGATIONS_REQUIRED' });
    db.prepare('UPDATE partner SET agreement_accepted_at = ?, agreement_accepted_by = ? WHERE id = ?').run(o.now(), request.user!.id, p.id);
    return { partner: partnerView(partner()!) };
  });

  app.post('/api/partner/submit', { preHandler: owner }, async (_request, reply) => {
    const p = partner();
    if (!p?.lead_key || !p.agreement_accepted_at) return reply.code(409).send({ error: 'SETUP_INCOMPLETE' });
    if (p.catalog_status === 'DRAFT') db.prepare("UPDATE partner SET catalog_status = 'SUBMITTED' WHERE id = ?").run(p.id);
    return { partner: partnerView(partner()!) };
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

  app.patch('/api/partner/settings', { preHandler: owner }, async (request, reply) => {
    const p = partner();
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const autoReceipt = (request.body as { autoReceipt?: unknown } | null)?.autoReceipt;
    if (typeof autoReceipt !== 'boolean') return reply.code(400).send({ error: 'INVALID_SETTING' });
    db.prepare('UPDATE partner SET auto_receipt = ? WHERE id = ?').run(autoReceipt ? 1 : 0, p.id);
    return { partner: partnerView(partner()!) };
  });

  // ---- Relay (FR-7) ---------------------------------------------------------------------------

  app.post('/api/relay/fetch', { preHandler: anyone }, async (_request, reply) => {
    const p = partner();
    if (!p?.relay_token) return reply.code(409).send({ error: 'RELAY_NOT_CONNECTED' });
    let items: { id: string; envelope: unknown }[];
    try {
      items = await o.relay.fetchInbox();
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    let leads = 0;
    let deletions = 0;
    let dropped = 0;
    const t = o.now();
    for (const item of items) {
      const env = parseEnvelope(item.envelope);
      if (env === null || env.partnerId !== p.id || env.kind === 'reply') {
        dropped++;
        continue;
      }
      const id = base64Url(randomBytes(16));
      if (env.kind === 'lead') {
        db.prepare('INSERT INTO leads (id, mailbox, enc, ct, sent_at, fetched_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, env.mailbox, env.enc, env.ct, env.sentAt, t);
        leads++;
      } else {
        db.prepare('INSERT INTO deletions (id, enc, ct, mailbox, received_at, due_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, env.enc, env.ct, env.mailbox, t, t + DELETION_DUE_MILLIS);
        deletions++;
      }
    }
    // Acknowledge only after everything is stored, so a crash means re-delivery, never loss.
    try {
      await o.relay.ack(items.map((i) => i.id));
    } catch {
      return reply.code(502).send({ error: 'RELAY_ACK_FAILED', leads, deletions, dropped });
    }
    return { leads, deletions, dropped };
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

  /** FR-9: a receipt signed in the browser; checked against the stored digest and receipt key, then sent to the relay. */
  app.post<{ Params: { id: string } }>('/api/leads/:id/receipt', { preHandler: leadReaders }, async (request, reply) => {
    const p = partner();
    const lead = db.prepare("SELECT * FROM leads WHERE id = ? AND deleted_at IS NULL AND status = 'OPEN'").get(request.params.id) as Row | undefined;
    if (!p?.receipt_key || !lead) return reply.code(404).send({ error: 'NOT_FOUND' });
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
    db.prepare('UPDATE leads SET receipt_signed_at = ? WHERE id = ?').run(o.now(), lead.id as string);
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
    };
  };

  app.get('/api/replies', { preHandler: leadReaders }, async () => ({
    replies: (db.prepare('SELECT * FROM replies ORDER BY sent_at DESC').all() as Row[]).map(replyView),
  }));

  app.post<{ Params: { id: string } }>('/api/leads/:id/replies', { preHandler: leadReaders }, async (request, reply) => {
    const p = partner();
    const lead = db.prepare("SELECT * FROM leads WHERE id = ? AND deleted_at IS NULL AND status = 'OPEN'").get(request.params.id) as Row | undefined;
    if (!p || !lead) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (lead.replyable !== 1) return reply.code(409).send({ error: 'NO_REPLY_KEY' });
    const b = (request.body ?? {}) as { envelope?: unknown; title?: unknown; body?: unknown; validUntil?: unknown };
    const env = parseEnvelope(b.envelope);
    if (env === null || env.kind !== 'reply' || env.partnerId !== p.id || env.mailbox !== lead.mailbox) return reply.code(400).send({ error: 'INVALID_ENVELOPE' });
    if (typeof b.title !== 'string' || typeof b.body !== 'string' || (b.validUntil !== null && typeof b.validUntil !== 'string')) return reply.code(400).send({ error: 'INVALID_OFFER' });
    const check = checkOffer(b.title, b.body, b.validUntil, new Date(o.now()));
    if (check.errors.length > 0) return reply.code(400).send({ error: 'INVALID_OFFER', messages: check.errors });
    if (db.prepare('SELECT 1 FROM replies WHERE reply_id = ?').get(env.replyId!)) return reply.code(409).send({ error: 'DUPLICATE_REPLY' });
    try {
      await o.relay.postReply(env.mailbox, env);
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    db.prepare('INSERT INTO replies (reply_id, lead_id, mailbox, title, body, valid_until, created_by, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      env.replyId!,
      lead.id as string,
      env.mailbox,
      b.title,
      b.body,
      b.validUntil,
      request.user!.id,
      o.now(),
    );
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
    db.prepare("UPDATE replies SET state = 'WITHDRAWN', withdrawn_at = ? WHERE reply_id = ?").run(o.now(), r.reply_id as string);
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
    heldLeads: r.status === 'OPEN' && r.lead_digest ? (db.prepare('SELECT COUNT(*) AS n FROM leads WHERE digest = ?').get(r.lead_digest) as { n: number }).n : 0,
    heldReplies: r.status === 'OPEN' && r.mailbox ? (db.prepare('SELECT COUNT(*) AS n FROM replies WHERE mailbox = ?').get(r.mailbox) as { n: number }).n : 0,
  });

  app.get('/api/deletions', { preHandler: deletionHandlers }, async () => ({
    deletions: (db.prepare('SELECT * FROM deletions ORDER BY (status = \'COMPLETED\'), due_at').all() as Row[]).map(deletionView),
  }));

  app.post<{ Params: { id: string } }>('/api/deletions/:id/opened', { preHandler: deletionHandlers }, async (request, reply) => {
    const d = db.prepare("SELECT * FROM deletions WHERE id = ? AND status IN ('SEALED', 'OPEN')").get(request.params.id) as Row | undefined;
    if (!d) return reply.code(404).send({ error: 'NOT_FOUND' });
    const b = (request.body ?? {}) as { status?: unknown; leadDigest?: unknown };
    if (b.status === 'OPEN' && typeof b.leadDigest === 'string' && DIGEST.test(b.leadDigest)) {
      db.prepare("UPDATE deletions SET status = 'OPEN', lead_digest = ? WHERE id = ?").run(b.leadDigest, d.id as string);
    } else if (b.status === 'REJECTED') {
      db.prepare("UPDATE deletions SET status = 'REJECTED' WHERE id = ?").run(d.id as string);
    } else {
      return reply.code(400).send({ error: 'INVALID_REPORT' });
    }
    return { deletion: deletionView(db.prepare('SELECT * FROM deletions WHERE id = ?').get(d.id as string) as Row) };
  });

  /** FR-22: delete the lead and every reply to its mailbox, withdraw replies still on the relay, keep only id and dates. */
  app.post<{ Params: { id: string } }>('/api/deletions/:id/complete', { preHandler: deletionHandlers }, async (request, reply) => {
    const d = db.prepare("SELECT * FROM deletions WHERE id = ? AND status = 'OPEN'").get(request.params.id) as Row | undefined;
    if (!d) return reply.code(404).send({ error: 'NOT_FOUND' });
    if ((request.body as { copiesRemoved?: unknown } | null)?.copiesRemoved !== true) return reply.code(400).send({ error: 'CONFIRM_COPIES_REMOVED' });
    const mailbox = d.mailbox as string;
    const leadsHeld = (db.prepare('SELECT COUNT(*) AS n FROM leads WHERE digest = ?').get(d.lead_digest as string) as { n: number }).n;
    const open = db.prepare("SELECT reply_id FROM replies WHERE mailbox = ? AND state = 'IN_WINDOW'").all(mailbox) as { reply_id: string }[];
    try {
      for (const r of open) await o.relay.withdrawReply(mailbox, r.reply_id);
    } catch {
      return reply.code(502).send({ error: 'RELAY_UNAVAILABLE' });
    }
    db.exec('BEGIN');
    try {
      db.prepare('DELETE FROM leads WHERE digest = ? OR mailbox = ?').run(d.lead_digest as string, mailbox);
      db.prepare('DELETE FROM replies WHERE mailbox = ?').run(mailbox);
      db.prepare("UPDATE deletions SET status = 'COMPLETED', outcome = ?, completed_at = ?, enc = NULL, ct = NULL, mailbox = NULL, lead_digest = NULL WHERE id = ?").run(
        leadsHeld > 0 ? 'DELETED' : 'NOTHING_HELD',
        o.now(),
        d.id as string,
      );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { deletion: deletionView(db.prepare('SELECT * FROM deletions WHERE id = ?').get(d.id as string) as Row), withdrawnReplies: open.length };
  });

  // ---- Campaigns (FR-16..FR-20) ---------------------------------------------------------------

  const campaignView = (r: Row) => ({ id: r.id, campaign: JSON.parse(r.json as string), status: r.status, updatedAt: r.updated_at, submittedAt: r.submitted_at });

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
    db.prepare('UPDATE campaigns SET status = ?, updated_by = ?, updated_at = ?, submitted_at = COALESCE(submitted_at, CASE WHEN ? = \'SUBMITTED\' THEN ? END) WHERE id = ?').run(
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
    return {
      newLeads: count("SELECT COUNT(*) AS n FROM leads WHERE deleted_at IS NULL AND status != 'REJECTED' AND receipt_signed_at IS NULL"),
      repliesInWindow: count("SELECT COUNT(*) AS n FROM replies WHERE state = 'IN_WINDOW' AND sent_at >= ?", o.now() - REPLY_WINDOW_MILLIS),
      openDeletions: count("SELECT COUNT(*) AS n FROM deletions WHERE status != 'COMPLETED'"),
      nextDeletionDue: nextDue.t,
      activeCampaigns: count("SELECT COUNT(*) AS n FROM campaigns WHERE status IN ('IN_CATALOG', 'PAUSING')"),
    };
  });

  // ---- Development only: stand in for OX shipping a newly signed catalog ----------------------

  if (o.devTools) {
    app.post('/api/dev/catalog-shipped', { preHandler: owner }, async () => {
      const p = partner();
      if (p && p.catalog_status !== 'DRAFT') db.prepare("UPDATE partner SET catalog_status = 'IN_CATALOG' WHERE id = ?").run(p.id);
      db.exec("UPDATE campaigns SET status = CASE status WHEN 'SUBMITTED' THEN 'IN_CATALOG' WHEN 'PAUSING' THEN 'PAUSED' WHEN 'RESUMING' THEN 'IN_CATALOG' ELSE status END");
      return { ok: true };
    });
  }
}
