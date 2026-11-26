import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { btoaBytes, atobBytes, ID, INSTANT, utf8Bytes, base64Url } from '@ox-portal/shared';
import { sealWithInfo, verify } from '@ox-portal/crypto';
import { RECENT_AUTH_MILLIS, requireRole } from './auth';
import { getPartner, isWrapped, key32, logActivity, transaction, type PartnerRow } from './common';
import type { Db } from './db';

/**
 * Inbox keys: the passphrase-wrapped bundle, key versions kept after "Replace inbox key"
 * (R-8 / Q15), and restoring from the recovery file (decision B10 item 7).
 */

/** How long a replaced key stays usable after the catalog with the new key ships (D5: 30 days). */
export const KEY_OVERLAP_MILLIS = 30 * 86_400_000;
const CHALLENGE_MILLIS = 5 * 60_000;
export const RESTORE_INFO = 'OX portal restore v1';

type VersionRow = { version: number; lead_key: string; receipt_key: string; wrapped_keys: string | null; created_at: number | null; replaced_at: number; retire_after: number | null; retired_at: number | null };

export function registerKeyRoutes(app: FastifyInstance, db: Db, o: { now: () => number; partnerView: () => unknown }) {
  const anyone = requireRole('OWNER', 'STAFF', 'COMPLIANCE');
  const owner = requireRole('OWNER');
  const recent = (request: FastifyRequest) => o.now() - request.session!.authenticatedAt <= RECENT_AUTH_MILLIS;

  /** Retires versions whose overlap has ended: their wrapped copy is deleted. */
  function retireDue() {
    const due = db.prepare('SELECT version FROM key_versions WHERE retired_at IS NULL AND retire_after IS NOT NULL AND retire_after <= ?').all(o.now()) as { version: number }[];
    for (const d of due) {
      db.prepare('UPDATE key_versions SET wrapped_keys = NULL, retired_at = ? WHERE version = ?').run(o.now(), d.version);
      logActivity(db, o.now(), 'SYSTEM', null, 'KEY_VERSION_RETIRED', String(d.version));
    }
  }

  const activePrevious = () => {
    retireDue();
    return db.prepare('SELECT * FROM key_versions WHERE retired_at IS NULL ORDER BY version DESC').all() as VersionRow[];
  };

  /** Moves the current keys into key_versions and returns the next version number. */
  function archiveCurrent(p: PartnerRow): number {
    db.prepare('INSERT OR REPLACE INTO key_versions (version, lead_key, receipt_key, wrapped_keys, created_at, replaced_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      p.key_version,
      p.lead_key,
      p.receipt_key,
      p.wrapped_keys,
      p.key_created_at,
      o.now(),
    );
    const max = (db.prepare('SELECT MAX(version) AS v FROM key_versions').get() as { v: number | null }).v ?? 0;
    return Math.max(max, p.key_version) + 1;
  }

  function applyPreviousWrapped(list: unknown): string | null {
    if (list === undefined) return null;
    if (!Array.isArray(list) || list.length > 16) return 'INVALID_KEYS';
    for (const item of list as { version?: unknown; wrappedKeys?: unknown }[]) {
      if (!Number.isInteger(item?.version) || !isWrapped(item.wrappedKeys)) return 'INVALID_KEYS';
      const r = db.prepare('UPDATE key_versions SET wrapped_keys = ? WHERE version = ? AND retired_at IS NULL').run(JSON.stringify(item.wrappedKeys), item.version as number);
      if (Number(r.changes) === 0) return 'UNKNOWN_KEY_VERSION';
    }
    return null;
  }

  /**
   * Public keys plus the passphrase-wrapped private keys the browser made. Replacing them is a
   * rotation: the old version is kept (wrapped) for the overlap. `previousWrapped` lets the browser
   * re-wrap earlier versions under the new passphrase so one passphrase opens them all.
   */
  app.put('/api/partner/keys', { preHandler: owner }, async (request, reply) => {
    const p = getPartner(db);
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const b = (request.body ?? {}) as { leadKey?: unknown; receiptKey?: unknown; wrappedKeys?: unknown; previousWrapped?: unknown };
    if (!key32(b.leadKey) || !key32(b.receiptKey) || !isWrapped(b.wrappedKeys)) return reply.code(400).send({ error: 'INVALID_KEYS' });
    const rotation = p.lead_key !== null && (p.lead_key !== b.leadKey || p.receipt_key !== b.receiptKey);
    const rewrapOnly = p.lead_key !== null && !rotation;
    let error: string | null = null;
    try {
      transaction(db, () => {
        const version = rotation ? archiveCurrent(p) : p.key_version;
        db.prepare('UPDATE partner SET lead_key = ?, receipt_key = ?, wrapped_keys = ?, key_created_at = ?, key_version = ?, catalog_status = ? WHERE id = ?').run(
          b.leadKey as string,
          b.receiptKey as string,
          JSON.stringify(b.wrappedKeys),
          rewrapOnly ? p.key_created_at : o.now(),
          version,
          rotation ? 'CHANGE_REQUESTED' : p.catalog_status,
          p.id,
        );
        error = applyPreviousWrapped(b.previousWrapped);
        if (error) throw new Error(error);
        logActivity(db, o.now(), 'USER', request.user!.id, rotation ? 'KEYS_REPLACED' : rewrapOnly ? 'KEYS_REWRAPPED' : 'KEYS_CREATED', String(version));
      });
    } catch (e) {
      if (!error) throw e;
    }
    if (error) return reply.code(400).send({ error });
    return { partner: o.partnerView(), rotation, keyVersion: getPartner(db)!.key_version };
  });

  app.get('/api/partner/keys/wrapped', { preHandler: anyone }, async (_request, reply) => {
    const p = getPartner(db);
    if (!p?.wrapped_keys) return reply.code(404).send({ error: 'NO_KEYS' });
    return {
      wrappedKeys: JSON.parse(p.wrapped_keys) as unknown,
      leadKey: p.lead_key,
      receiptKey: p.receipt_key,
      keyVersion: p.key_version,
      previous: activePrevious().map((v) => ({
        version: v.version,
        leadKey: v.lead_key,
        receiptKey: v.receipt_key,
        wrappedKeys: v.wrapped_keys ? (JSON.parse(v.wrapped_keys) as unknown) : null,
        replacedAt: v.replaced_at,
        retireAfter: v.retire_after,
      })),
    };
  });

  /** Retire a previous key version now (Owner, recent sign-in): leads still sealed to it become unreadable. */
  app.delete<{ Params: { version: string } }>('/api/partner/keys/previous/:version', { preHandler: owner }, async (request, reply) => {
    if (!recent(request)) return reply.code(403).send({ error: 'REAUTHENTICATE' });
    const r = db.prepare('UPDATE key_versions SET wrapped_keys = NULL, retired_at = ? WHERE version = ? AND retired_at IS NULL').run(o.now(), Number(request.params.version));
    if (Number(r.changes) === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    logActivity(db, o.now(), 'USER', request.user!.id, 'KEY_VERSION_RETIRED', request.params.version);
    return { ok: true };
  });

  // ---- Restore from the recovery file ---------------------------------------------------------

  /**
   * Step 1: the browser has opened the recovery file with the passphrase and asks for a challenge
   * for the lead key it found. The API seals a random secret to that key and sends a nonce to sign.
   */
  app.post('/api/partner/keys/restore/challenge', { preHandler: owner }, async (request, reply) => {
    const p = getPartner(db);
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const leadKey = (request.body as { leadKey?: unknown } | null)?.leadKey;
    if (!key32(leadKey)) return reply.code(400).send({ error: 'INVALID_KEYS' });
    const nonce = btoaBytes(randomBytes(32));
    const secret = randomBytes(32);
    const sealed = await sealWithInfo(RESTORE_INFO, secret, atobBytes(leadKey)!, utf8Bytes(p.id));
    const challengeId = base64Url(randomBytes(32));
    db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(o.now());
    db.prepare('INSERT INTO challenges (id, challenge, purpose, data, expires_at) VALUES (?, ?, ?, ?, ?)').run(
      challengeId,
      nonce,
      'restore',
      JSON.stringify({ userId: request.user!.id, leadKey, secret: btoaBytes(secret) }),
      o.now() + CHALLENGE_MILLIS,
    );
    return { challengeId, nonce, leadChallenge: { enc: btoaBytes(sealed.enc), ct: btoaBytes(sealed.ct) }, expiresAt: o.now() + CHALLENGE_MILLIS };
  });

  /**
   * Step 2: the recovery file (still passphrase-wrapped) plus proof that this browser opened it.
   * With no keys on the server it becomes the inbox key. If the server has keys, a sign-in in the
   * last 5 minutes is required; the same keys just replace the wrapped copy, different keys need
   * `replaceCurrent: true` and count as a key change.
   */
  app.post('/api/partner/keys/restore', { preHandler: owner }, async (request, reply) => {
    const p = getPartner(db);
    if (!p) return reply.code(409).send({ error: 'NOT_SET_UP' });
    const b = (request.body ?? {}) as { challengeId?: unknown; kit?: unknown; signature?: unknown; leadProof?: unknown; replaceCurrent?: unknown };
    const kit = validKit(b.kit);
    if (!kit) return reply.code(400).send({ error: 'INVALID_RECOVERY_FILE' });
    if (kit.partnerId !== p.id) return reply.code(400).send({ error: 'WRONG_PARTNER' });

    const row = typeof b.challengeId === 'string' ? (db.prepare("SELECT challenge, data, expires_at FROM challenges WHERE id = ? AND purpose = 'restore'").get(b.challengeId) as { challenge: string; data: string; expires_at: number } | undefined) : undefined;
    if (typeof b.challengeId === 'string') db.prepare('DELETE FROM challenges WHERE id = ?').run(b.challengeId);
    const data = row ? (JSON.parse(row.data) as { userId: string; leadKey: string; secret: string }) : null;
    if (!row || !data || row.expires_at < o.now() || data.userId !== request.user!.id || data.leadKey !== kit.leadKey) return reply.code(400).send({ error: 'CHALLENGE_EXPIRED' });
    const signature = typeof b.signature === 'string' ? atobBytes(b.signature) : null;
    const proof = typeof b.leadProof === 'string' ? atobBytes(b.leadProof) : null;
    const secret = atobBytes(data.secret)!;
    const signed = signature !== null && verify(utf8Bytes(`${RESTORE_INFO}\n${p.id}\n${row.challenge}`), signature, atobBytes(kit.receiptKey)!);
    const opened = proof !== null && proof.length === secret.length && timingSafeEqual(proof, secret);
    if (!signed || !opened) return reply.code(400).send({ error: 'PROOF_FAILED' });

    const hasKeys = p.lead_key !== null;
    if (hasKeys && !recent(request)) return reply.code(403).send({ error: 'REAUTHENTICATE' });
    const same = hasKeys && p.lead_key === kit.leadKey && p.receipt_key === kit.receiptKey;
    if (hasKeys && !same && b.replaceCurrent !== true) return reply.code(409).send({ error: 'KEYS_DIFFER' });
    const mode = !hasKeys ? 'NEW' : same ? 'SAME_KEYS' : 'REPLACED_CURRENT';

    transaction(db, () => {
      let version = kit.keyVersion ?? p.key_version;
      if (mode === 'REPLACED_CURRENT') version = archiveCurrent(p);
      db.prepare('UPDATE partner SET lead_key = ?, receipt_key = ?, wrapped_keys = ?, key_created_at = COALESCE(?, key_created_at, ?), key_version = ?, catalog_status = ? WHERE id = ?').run(
        kit.leadKey,
        kit.receiptKey,
        JSON.stringify(kit.wrapped),
        mode === 'SAME_KEYS' ? null : Date.parse(kit.createdAt),
        o.now(),
        version,
        mode === 'REPLACED_CURRENT' ? 'CHANGE_REQUESTED' : p.catalog_status,
        p.id,
      );
      for (const prev of kit.previous ?? []) {
        if (prev.version === version) continue;
        db.prepare('INSERT OR IGNORE INTO key_versions (version, lead_key, receipt_key, wrapped_keys, replaced_at) VALUES (?, ?, ?, ?, ?)').run(prev.version, prev.leadKey, prev.receiptKey, JSON.stringify(prev.wrappedKeys), o.now());
      }
      logActivity(db, o.now(), 'USER', request.user!.id, 'KEYS_RESTORED', `${version}:${mode}`);
    });
    return { restored: mode, keyVersion: getPartner(db)!.key_version, partner: o.partnerView() };
  });

  /** Development catalog shipped: start the 30-day overlap for every replaced version. */
  return {
    catalogShipped() {
      db.prepare('UPDATE key_versions SET retire_after = ? WHERE retire_after IS NULL AND retired_at IS NULL').run(o.now() + KEY_OVERLAP_MILLIS);
    },
  };
}

type Kit = {
  partnerId: string;
  createdAt: string;
  leadKey: string;
  receiptKey: string;
  wrapped: unknown;
  keyVersion?: number;
  previous?: { version: number; leadKey: string; receiptKey: string; wrappedKeys: unknown }[];
};

/** Structure check of a recovery file (same rules as portal-core parseRecoveryFile). */
function validKit(v: unknown): Kit | null {
  const k = v as Record<string, unknown> | null;
  if (typeof k !== 'object' || k === null || k.schema !== 'ox-portal-recovery.v1') return null;
  if (typeof k.partnerId !== 'string' || !ID.test(k.partnerId) || typeof k.createdAt !== 'string' || !INSTANT.test(k.createdAt)) return null;
  if (!key32(k.leadKey) || !key32(k.receiptKey) || !isWrapped(k.wrapped)) return null;
  if (k.keyVersion !== undefined && (!Number.isInteger(k.keyVersion) || (k.keyVersion as number) < 1)) return null;
  if (k.previous !== undefined) {
    if (!Array.isArray(k.previous) || k.previous.length > 16) return null;
    for (const p of k.previous as Record<string, unknown>[]) {
      if (typeof p !== 'object' || p === null || !Number.isInteger(p.version) || (p.version as number) < 1 || !key32(p.leadKey) || !key32(p.receiptKey) || !isWrapped(p.wrappedKeys)) return null;
    }
  }
  return k as unknown as Kit;
}
