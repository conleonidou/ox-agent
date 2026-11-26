import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { base64Url } from '@ox-portal/shared';
import { portalPrfSalt } from './access';
import type { Db } from './db';

/**
 * Sign-in with passkeys (WebAuthn, FR-1), cookie sessions with a CSRF token, roles and invites.
 * A development sign-in exists only when the server is started with devLogin: true.
 */

export type Role = 'OWNER' | 'STAFF' | 'COMPLIANCE';
export type User = { id: string; email: string; displayName: string; role: Role };

export type AuthOptions = {
  rpId: string;
  rpName: string;
  origin: string;
  secureCookies: boolean;
  devLogin: boolean;
  now: () => number;
};

export const SESSION_COOKIE = 'oxp_session';
const SESSION_MILLIS = 12 * 3_600_000;
const CHALLENGE_MILLIS = 5 * 60_000;
const INVITE_MILLIS = 7 * 86_400_000;
/** Sensitive changes (making someone Owner) need a sign-in this recent (open question Q6). */
export const RECENT_AUTH_MILLIS = 5 * 60_000;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const token = () => base64Url(randomBytes(32));
const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

type SessionRow = { user_id: string; csrf: string; authenticated_at: number; expires_at: number };

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
    session: { csrf: string; authenticatedAt: number; tokenHash: string } | null;
  }
}

export function registerAuth(app: FastifyInstance, db: Db, o: AuthOptions) {
  app.decorateRequest('user', null);
  app.decorateRequest('session', null);

  app.addHook('onRequest', async (request, reply) => {
    const raw = request.cookies[SESSION_COOKIE];
    if (raw) {
      const tokenHash = sha(raw);
      const row = db.prepare('SELECT user_id, csrf, authenticated_at, expires_at FROM sessions WHERE token_hash = ?').get(tokenHash) as SessionRow | undefined;
      if (row && row.expires_at > o.now()) {
        const user = db.prepare('SELECT id, email, display_name AS displayName, role FROM users WHERE id = ?').get(row.user_id) as User | undefined;
        if (user) {
          request.user = user;
          request.session = { csrf: row.csrf, authenticatedAt: row.authenticated_at, tokenHash };
        }
      }
    }
    // CSRF: every state-changing call from a signed-in browser must echo the session's token.
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.session) {
      const given = request.headers['x-csrf-token'];
      if (typeof given !== 'string' || !sameText(given, request.session.csrf)) return reply.code(403).send({ error: 'CSRF' });
    }
  });

  function startSession(reply: FastifyReply, userId: string) {
    const raw = token();
    const csrf = token();
    db.prepare('INSERT INTO sessions (token_hash, user_id, csrf, authenticated_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha(raw), userId, csrf, o.now(), o.now() + SESSION_MILLIS);
    reply.setCookie(SESSION_COOKIE, raw, { httpOnly: true, sameSite: 'strict', secure: o.secureCookies, path: '/', maxAge: SESSION_MILLIS / 1000 });
    return csrf;
  }

  const userCount = () => (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;

  function saveChallenge(challenge: string, purpose: string, data: unknown) {
    const id = token();
    db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(o.now());
    db.prepare('INSERT INTO challenges (id, challenge, purpose, data, expires_at) VALUES (?, ?, ?, ?, ?)').run(id, challenge, purpose, JSON.stringify(data), o.now() + CHALLENGE_MILLIS);
    return id;
  }
  function takeChallenge(id: unknown, purpose: string): { challenge: string; data: Record<string, unknown> } | null {
    if (typeof id !== 'string') return null;
    const row = db.prepare('SELECT challenge, purpose, data, expires_at FROM challenges WHERE id = ?').get(id) as
      | { challenge: string; purpose: string; data: string; expires_at: number }
      | undefined;
    db.prepare('DELETE FROM challenges WHERE id = ?').run(id);
    if (!row || row.purpose !== purpose || row.expires_at < o.now()) return null;
    return { challenge: row.challenge, data: JSON.parse(row.data) as Record<string, unknown> };
  }

  function inviteFor(raw: unknown): { email: string; role: Role } | null {
    if (typeof raw !== 'string') return null;
    const row = db.prepare('SELECT email, role, expires_at FROM invites WHERE token_hash = ?').get(sha(raw)) as { email: string; role: Role; expires_at: number } | undefined;
    return row && row.expires_at > o.now() ? { email: row.email, role: row.role } : null;
  }

  app.get('/api/auth/state', async () => ({ needsSetup: userCount() === 0, devLogin: o.devLogin }));

  /** Registration: the first person becomes Owner; everyone after needs an invite. */
  app.post('/api/auth/register/options', async (request, reply) => {
    const body = (request.body ?? {}) as { email?: unknown; displayName?: unknown; invite?: unknown };
    const invite = inviteFor(body.invite);
    const first = userCount() === 0;
    if (!first && invite === null) return reply.code(403).send({ error: 'INVITE_REQUIRED' });
    const email = invite?.email ?? (typeof body.email === 'string' ? body.email.trim().toLowerCase() : '');
    const displayName = typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';
    if (!EMAIL.test(email) || displayName.length === 0) return reply.code(400).send({ error: 'INVALID_DETAILS' });
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return reply.code(409).send({ error: 'EMAIL_TAKEN' });
    const userId = token();
    const options = await generateRegistrationOptions({
      rpName: o.rpName,
      rpID: o.rpId,
      userName: email,
      userDisplayName: displayName,
      userID: new TextEncoder().encode(userId),
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    const challengeId = saveChallenge(options.challenge, 'register', { userId, email, displayName, role: first ? 'OWNER' : invite!.role, invite: body.invite ?? null });
    // prfSalt: pass as extensions.prf.eval.first (bytes) to get the PRF output at registration.
    return { challengeId, options, prfSalt: portalPrfSalt(db) };
  });

  app.post('/api/auth/register/verify', async (request, reply) => {
    const body = (request.body ?? {}) as { challengeId?: unknown; response?: RegistrationResponseJSON };
    const pending = takeChallenge(body.challengeId, 'register');
    if (!pending || !body.response) return reply.code(400).send({ error: 'CHALLENGE_EXPIRED' });
    let verification;
    try {
      verification = await verifyRegistrationResponse({ response: body.response, expectedChallenge: pending.challenge, expectedOrigin: o.origin, expectedRPID: o.rpId, requireUserVerification: true });
    } catch {
      return reply.code(400).send({ error: 'PASSKEY_NOT_VERIFIED' });
    }
    if (!verification.verified) return reply.code(400).send({ error: 'PASSKEY_NOT_VERIFIED' });
    const d = pending.data as { userId: string; email: string; displayName: string; role: Role; invite: string | null };
    if (d.role === 'OWNER' && userCount() > 0) return reply.code(409).send({ error: 'ALREADY_SET_UP' });
    const c = verification.registrationInfo.credential;
    db.exec('BEGIN');
    try {
      db.prepare('INSERT INTO users (id, email, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)').run(d.userId, d.email, d.displayName, d.role, o.now());
      db.prepare('INSERT INTO credentials (id, user_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(c.id, d.userId, c.publicKey, c.counter, JSON.stringify(c.transports ?? []), o.now());
      if (d.invite) db.prepare('DELETE FROM invites WHERE token_hash = ?').run(sha(d.invite));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return { csrf: startSession(reply, d.userId) };
  });

  app.post('/api/auth/login/options', async () => {
    const options = await generateAuthenticationOptions({ rpID: o.rpId, userVerification: 'required' });
    // prfSalt: pass as extensions.prf.eval.first (bytes); the PRF output unwraps the access key in the browser.
    return { challengeId: saveChallenge(options.challenge, 'login', {}), options, prfSalt: portalPrfSalt(db) };
  });

  app.post('/api/auth/login/verify', async (request, reply) => {
    const body = (request.body ?? {}) as { challengeId?: unknown; response?: AuthenticationResponseJSON };
    const pending = takeChallenge(body.challengeId, 'login');
    if (!pending || !body.response) return reply.code(400).send({ error: 'CHALLENGE_EXPIRED' });
    const row = db.prepare('SELECT id, user_id, public_key, counter, transports FROM credentials WHERE id = ?').get(body.response.id) as
      | { id: string; user_id: string; public_key: Uint8Array; counter: number; transports: string }
      | undefined;
    if (!row) return reply.code(401).send({ error: 'UNKNOWN_PASSKEY' });
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: body.response,
        expectedChallenge: pending.challenge,
        expectedOrigin: o.origin,
        expectedRPID: o.rpId,
        credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: JSON.parse(row.transports) as never },
        requireUserVerification: true,
      });
    } catch {
      return reply.code(401).send({ error: 'PASSKEY_NOT_VERIFIED' });
    }
    if (!verification.verified) return reply.code(401).send({ error: 'PASSKEY_NOT_VERIFIED' });
    db.prepare('UPDATE credentials SET counter = ? WHERE id = ?').run(verification.authenticationInfo.newCounter, row.id);
    return { csrf: startSession(reply, row.user_id) };
  });

  /** Development only: sign in by email (or create the first Owner) without a passkey. */
  app.post('/api/auth/dev-login', async (request, reply) => {
    if (!o.devLogin) return reply.code(404).send({ error: 'NOT_FOUND' });
    const body = (request.body ?? {}) as { email?: unknown; displayName?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email)) return reply.code(400).send({ error: 'INVALID_DETAILS' });
    let user = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
    if (!user) {
      if (userCount() > 0) return reply.code(403).send({ error: 'INVITE_REQUIRED' });
      const id = token();
      db.prepare('INSERT INTO users (id, email, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)').run(id, email, typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim().slice(0, 80) : email, 'OWNER', o.now());
      user = { id };
    }
    return { csrf: startSession(reply, user.id) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.session) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(request.session.tokenHash);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (request, reply) => {
    if (!request.user || !request.session) return reply.code(401).send({ error: 'UNAUTHENTICATED' });
    return { user: request.user, csrf: request.session.csrf, authenticatedAt: request.session.authenticatedAt };
  });

  // ---- Team (FR-25) ---------------------------------------------------------------------------

  app.get('/api/team', { preHandler: requireRole('OWNER', 'STAFF', 'COMPLIANCE') }, async () => ({
    members: db.prepare('SELECT id, email, display_name AS displayName, role, created_at AS createdAt FROM users ORDER BY created_at').all(),
    invites: db.prepare('SELECT email, role, expires_at AS expiresAt FROM invites WHERE expires_at > ? ORDER BY expires_at').all(o.now()),
  }));

  app.post('/api/team/invites', { preHandler: requireRole('OWNER') }, async (request, reply) => {
    const body = (request.body ?? {}) as { email?: unknown; role?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!EMAIL.test(email)) return reply.code(400).send({ error: 'INVALID_EMAIL' });
    if (body.role !== 'STAFF' && body.role !== 'COMPLIANCE') return reply.code(400).send({ error: 'INVALID_ROLE' });
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return reply.code(409).send({ error: 'ALREADY_A_MEMBER' });
    const raw = token();
    db.prepare('INSERT INTO invites (token_hash, email, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?)').run(sha(raw), email, body.role, request.user!.id, o.now() + INVITE_MILLIS);
    // Shown once to the Owner to pass on; the portal sends no email.
    return { invite: raw, expiresAt: o.now() + INVITE_MILLIS };
  });

  app.patch<{ Params: { id: string } }>('/api/team/:id', { preHandler: requireRole('OWNER') }, async (request, reply) => {
    const role = (request.body as { role?: unknown } | null)?.role;
    if (role !== 'OWNER' && role !== 'STAFF' && role !== 'COMPLIANCE') return reply.code(400).send({ error: 'INVALID_ROLE' });
    const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(request.params.id) as { id: string; role: Role } | undefined;
    if (!target) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (role === 'OWNER' && o.now() - request.session!.authenticatedAt > RECENT_AUTH_MILLIS) return reply.code(403).send({ error: 'REAUTHENTICATE' });
    if (target.role === 'OWNER' && role !== 'OWNER' && ownerCount() === 1) return reply.code(409).send({ error: 'LAST_OWNER' });
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, target.id);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/team/:id', { preHandler: requireRole('OWNER') }, async (request, reply) => {
    const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(request.params.id) as { id: string; role: Role } | undefined;
    if (!target) return reply.code(404).send({ error: 'NOT_FOUND' });
    if (target.role === 'OWNER' && ownerCount() === 1) return reply.code(409).send({ error: 'LAST_OWNER' });
    db.prepare('DELETE FROM users WHERE id = ?').run(target.id);
    return { ok: true };
  });

  const ownerCount = () => (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'OWNER'").get() as { n: number }).n;
}

export function requireRole(...roles: Role[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.user) return reply.code(401).send({ error: 'UNAUTHENTICATED' });
    if (!roles.includes(request.user.role)) return reply.code(403).send({ error: 'FORBIDDEN' });
  };
}
