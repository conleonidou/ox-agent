import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { atobBytes, base64Url } from '@ox-portal/shared';
import { requireRole } from './auth';
import { getPartner, getSetting, key32, logActivity, setSetting, transaction, type Row } from './common';
import type { Db } from './db';

/**
 * Per-person passkey unlock (decision B10 item 1). Each person has an X25519 "access key"; its
 * private half is wrapped in the browser under a key derived from their passkey's PRF output. An
 * Owner's unlocked browser seals the partner's private keys to that access key ("grant"). The API
 * stores only public keys, wrapped blobs and sealed grants; it never sees a PRF output, an access
 * private key or a partner private key. See docs/api-contract-v2.md §3.
 */

export const ACCESS_KEY_INFO = 'OX portal access key v1';
const MAX_SEALED_BYTES = 8192;

const b64urlBytes = (s: string) => atobBytes(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '='));

/**
 * The portal-wide PRF salt (32 random bytes, base64url), made once and kept in the database. The
 * same salt is offered at every sign-in, so the PRF output arrives with the sign-in assertion
 * itself (one passkey prompt). Each person's wrapping still differs: the PRF output is
 * per-passkey, and every wrap has its own random HKDF salt.
 */
export function portalPrfSalt(db: Db): string {
  let salt = getSetting(db, 'prf_salt');
  if (!salt) {
    salt = base64Url(randomBytes(32));
    setSetting(db, 'prf_salt', salt);
  }
  return salt;
}

const isPrfWrapped = (w: unknown) => {
  const x = w as Row | null;
  return (
    typeof x === 'object' &&
    x !== null &&
    x.schema === 'prf-wrapped.v1' &&
    x.kdf === 'HKDF-SHA256' &&
    x.info === ACCESS_KEY_INFO &&
    typeof x.salt === 'string' &&
    atobBytes(x.salt)?.length === 16 &&
    typeof x.iv === 'string' &&
    atobBytes(x.iv)?.length === 12 &&
    typeof x.data === 'string' &&
    atobBytes(x.data)?.length === 48 &&
    Object.keys(x).length === 6
  );
};

export type GrantStatus = 'NO_ACCESS_KEY' | 'WAITING' | 'GRANTED' | 'NEEDS_UPDATE';

export function registerAccessRoutes(app: FastifyInstance, db: Db, o: { now: () => number }) {
  const anyone = requireRole('OWNER', 'STAFF', 'COMPLIANCE');
  const owner = requireRole('OWNER');

  /** Versions a grant must hold to be up to date: the current one and every non-retired previous one. */
  function requiredVersions(): number[] {
    const p = getPartner(db);
    if (!p?.lead_key) return [];
    const prev = (db.prepare('SELECT version FROM key_versions WHERE wrapped_keys IS NOT NULL ORDER BY version DESC').all() as { version: number }[]).map((r) => r.version);
    return [p.key_version, ...prev];
  }

  function accessKeyView(userId: string) {
    const k = db.prepare('SELECT public_key, created_at FROM access_keys WHERE user_id = ?').get(userId) as { public_key: string; created_at: number } | undefined;
    if (!k) return null;
    const wraps = db.prepare('SELECT credential_id, prf_salt, wrapped, created_at FROM access_key_wraps WHERE user_id = ? ORDER BY created_at').all(userId) as {
      credential_id: string;
      prf_salt: string;
      wrapped: string;
      created_at: number;
    }[];
    return {
      publicKey: k.public_key,
      createdAt: k.created_at,
      wraps: wraps.map((w) => ({ credentialId: w.credential_id, prfSalt: w.prf_salt, wrapped: JSON.parse(w.wrapped) as unknown, createdAt: w.created_at })),
    };
  }

  function grantRow(userId: string) {
    return db.prepare('SELECT * FROM grants WHERE user_id = ?').get(userId) as
      | { user_id: string; access_key: string; enc: string; ct: string; key_versions: string; granted_by: string; granted_at: number }
      | undefined;
  }

  function statusOf(userId: string): GrantStatus {
    const k = db.prepare('SELECT public_key FROM access_keys WHERE user_id = ?').get(userId) as { public_key: string } | undefined;
    if (!k) return 'NO_ACCESS_KEY';
    const g = grantRow(userId);
    if (!g) return 'WAITING';
    const held = JSON.parse(g.key_versions) as number[];
    const need = requiredVersions();
    return g.access_key === k.public_key && need.length > 0 && held[0] === need[0] && need.every((v) => held.includes(v)) ? 'GRANTED' : 'NEEDS_UPDATE';
  }

  // ---- My access key ---------------------------------------------------------------------------

  app.get('/api/me/access-key', { preHandler: anyone }, async (request) => ({
    accessKey: accessKeyView(request.user!.id),
    prfSalt: portalPrfSalt(db),
  }));

  /**
   * Stores my access key's public half and, for one of my passkeys, the private half wrapped under
   * that passkey's PRF output. A different public key replaces the old access key, which also
   * removes my grant (it was sealed to the old key) until an Owner grants again.
   */
  app.put('/api/me/access-key', { preHandler: anyone }, async (request, reply) => {
    const userId = request.user!.id;
    const b = (request.body ?? {}) as { publicKey?: unknown; credentialId?: unknown; prfSalt?: unknown; wrapped?: unknown };
    if (!key32(b.publicKey)) return reply.code(400).send({ error: 'INVALID_ACCESS_KEY' });
    if (typeof b.prfSalt !== 'string' || (b64urlBytes(b.prfSalt)?.length ?? 0) < 16 || b.prfSalt.length > 128) return reply.code(400).send({ error: 'INVALID_PRF_SALT' });
    if (!isPrfWrapped(b.wrapped)) return reply.code(400).send({ error: 'INVALID_WRAPPED_KEY' });
    if (typeof b.credentialId !== 'string') return reply.code(400).send({ error: 'UNKNOWN_PASSKEY' });
    const credential = db.prepare('SELECT 1 FROM credentials WHERE id = ? AND user_id = ?').get(b.credentialId, userId);
    if (!credential) return reply.code(400).send({ error: 'UNKNOWN_PASSKEY' });
    const existing = db.prepare('SELECT public_key FROM access_keys WHERE user_id = ?').get(userId) as { public_key: string } | undefined;
    const replaced = existing !== undefined && existing.public_key !== b.publicKey;
    let grantRemoved = false;
    transaction(db, () => {
      if (replaced) {
        grantRemoved = Number(db.prepare('DELETE FROM grants WHERE user_id = ?').run(userId).changes) > 0;
        db.prepare('DELETE FROM access_keys WHERE user_id = ?').run(userId);
      }
      if (!existing || replaced) db.prepare('INSERT INTO access_keys (user_id, public_key, created_at) VALUES (?, ?, ?)').run(userId, b.publicKey as string, o.now());
      db.prepare(
        'INSERT INTO access_key_wraps (user_id, credential_id, prf_salt, wrapped, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, credential_id) DO UPDATE SET prf_salt = excluded.prf_salt, wrapped = excluded.wrapped, created_at = excluded.created_at',
      ).run(userId, b.credentialId as string, b.prfSalt as string, JSON.stringify(b.wrapped), o.now());
      logActivity(db, o.now(), 'USER', userId, replaced ? 'ACCESS_KEY_REPLACED' : 'ACCESS_KEY_SET', userId);
    });
    return { accessKey: accessKeyView(userId), status: statusOf(userId), grantRemoved };
  });

  /** Removes my access key (all passkeys) and my grant. The passphrase still works. */
  app.delete('/api/me/access-key', { preHandler: anyone }, async (request) => {
    const userId = request.user!.id;
    transaction(db, () => {
      db.prepare('DELETE FROM grants WHERE user_id = ?').run(userId);
      const removed = Number(db.prepare('DELETE FROM access_keys WHERE user_id = ?').run(userId).changes) > 0;
      if (removed) logActivity(db, o.now(), 'USER', userId, 'ACCESS_KEY_REMOVED', userId);
    });
    return { ok: true };
  });

  /** Removes one passkey's wrapped copy; removing the last one removes the access key and grant. */
  app.delete<{ Params: { credentialId: string } }>('/api/me/access-key/:credentialId', { preHandler: anyone }, async (request, reply) => {
    const userId = request.user!.id;
    const r = db.prepare('DELETE FROM access_key_wraps WHERE user_id = ? AND credential_id = ?').run(userId, request.params.credentialId);
    if (Number(r.changes) === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    const left = (db.prepare('SELECT COUNT(*) AS n FROM access_key_wraps WHERE user_id = ?').get(userId) as { n: number }).n;
    if (left === 0) {
      transaction(db, () => {
        db.prepare('DELETE FROM grants WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM access_keys WHERE user_id = ?').run(userId);
        logActivity(db, o.now(), 'USER', userId, 'ACCESS_KEY_REMOVED', userId);
      });
    }
    return { accessKey: accessKeyView(userId), status: statusOf(userId) };
  });

  /** My sealed grant, if an Owner has granted me access. */
  app.get('/api/me/grant', { preHandler: anyone }, async (request) => {
    const g = grantRow(request.user!.id);
    const p = getPartner(db);
    return {
      grant: g ? { schema: 'grant.v1', accessKey: g.access_key, enc: g.enc, ct: g.ct, keyVersions: JSON.parse(g.key_versions) as number[] } : null,
      grantedAt: g?.granted_at ?? null,
      status: statusOf(request.user!.id),
      currentKeyVersion: p?.lead_key ? p.key_version : null,
    };
  });

  // ---- Team access (Owner) --------------------------------------------------------------------

  app.get('/api/team/access', { preHandler: owner }, async () => {
    const p = getPartner(db);
    const members = db.prepare('SELECT id, email, display_name, role FROM users ORDER BY created_at').all() as { id: string; email: string; display_name: string; role: string }[];
    return {
      currentKeyVersion: p?.lead_key ? p.key_version : null,
      requiredKeyVersions: requiredVersions(),
      members: members.map((m) => {
        const k = db.prepare('SELECT public_key, created_at FROM access_keys WHERE user_id = ?').get(m.id) as { public_key: string; created_at: number } | undefined;
        const g = grantRow(m.id);
        return {
          userId: m.id,
          email: m.email,
          displayName: m.display_name,
          role: m.role,
          accessKey: k ? { publicKey: k.public_key, createdAt: k.created_at } : null,
          grant: g ? { grantedAt: g.granted_at, grantedBy: g.granted_by, keyVersions: JSON.parse(g.key_versions) as number[], accessKeyMatches: g.access_key === k?.public_key } : null,
          status: statusOf(m.id),
        };
      }),
    };
  });

  /**
   * Stores a grant an Owner's unlocked browser sealed to the member's access key. The body holds
   * ciphertext only. keyVersions[0] must be the current key version, and the grant must be sealed
   * to the member's current access key.
   */
  app.put<{ Params: { userId: string } }>('/api/team/:userId/grant', { preHandler: owner }, async (request, reply) => {
    const p = getPartner(db);
    if (!p?.lead_key) return reply.code(409).send({ error: 'NO_KEYS' });
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(request.params.userId) as { id: string } | undefined;
    if (!target) return reply.code(404).send({ error: 'NOT_FOUND' });
    const k = db.prepare('SELECT public_key FROM access_keys WHERE user_id = ?').get(target.id) as { public_key: string } | undefined;
    if (!k) return reply.code(409).send({ error: 'NO_ACCESS_KEY' });
    const g = ((request.body ?? {}) as { grant?: unknown }).grant as Record<string, unknown> | undefined;
    const versions = g?.keyVersions;
    const ct = typeof g?.ct === 'string' ? atobBytes(g.ct) : null;
    if (
      typeof g !== 'object' ||
      g === null ||
      g.schema !== 'grant.v1' ||
      !key32(g.enc) ||
      ct === null ||
      ct.length < 17 ||
      ct.length > MAX_SEALED_BYTES ||
      !Array.isArray(versions) ||
      versions.length === 0 ||
      versions.length > 17 ||
      !versions.every((v) => Number.isInteger(v) && v >= 1) ||
      new Set(versions).size !== versions.length
    ) {
      return reply.code(400).send({ error: 'INVALID_GRANT' });
    }
    if (g.accessKey !== k.public_key) return reply.code(409).send({ error: 'ACCESS_KEY_CHANGED' });
    if (versions[0] !== p.key_version) return reply.code(409).send({ error: 'STALE_KEYS', currentKeyVersion: p.key_version });
    transaction(db, () => {
      db.prepare(
        'INSERT INTO grants (user_id, access_key, enc, ct, key_versions, granted_by, granted_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET access_key = excluded.access_key, enc = excluded.enc, ct = excluded.ct, key_versions = excluded.key_versions, granted_by = excluded.granted_by, granted_at = excluded.granted_at',
      ).run(target.id, k.public_key, g.enc as string, g.ct as string, JSON.stringify(versions), request.user!.id, o.now());
      logActivity(db, o.now(), 'USER', request.user!.id, 'GRANT_ISSUED', target.id);
    });
    return { status: statusOf(target.id) };
  });

  /**
   * Revokes a grant. This stops future unlocks with it, but can't erase keys a device already
   * opened; to cut off someone who may have kept them, use "Replace inbox key" afterwards.
   */
  app.delete<{ Params: { userId: string } }>('/api/team/:userId/grant', { preHandler: owner }, async (request, reply) => {
    const r = db.prepare('DELETE FROM grants WHERE user_id = ?').run(request.params.userId);
    if (Number(r.changes) === 0) return reply.code(404).send({ error: 'NOT_FOUND' });
    logActivity(db, o.now(), 'USER', request.user!.id, 'GRANT_REVOKED', request.params.userId);
    return { status: statusOf(request.params.userId), replaceKeyRecommended: true };
  });
}
