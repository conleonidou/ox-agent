import { existsSync } from 'node:fs';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { registerAuth } from './auth';
import { openDb } from './db';
import { forbiddenField } from './guard';
import { DEFAULT_REDEMPTION_LIMITS, type RedemptionLimits } from './redemptions';
import { createRelaySync } from './relay-sync';
import { httpRelayClient, type RelayClient } from './relay-client';
import { registerRoutes } from './routes';

export type ApiOptions = {
  dbPath: string;
  rpId: string;
  rpName?: string;
  origin: string;
  relayUrl: string;
  /** Local development: lets the API register its partner with the local relay. */
  relayAdminToken?: string;
  devLogin?: boolean;
  secureCookies?: boolean;
  /** Serve the built web app from here (production-style run). */
  webDist?: string;
  now?: () => number;
  /** Tests inject a fake relay. */
  relay?: RelayClient;
  /** Fetch from the relay on this interval, and once at start (0 or absent = off; main.ts defaults to 20). */
  relayPollSeconds?: number;
  /** Expected date of the next OX app/catalog update, YYYY-MM-DD (OX_NEXT_UPDATE_DATE). */
  nextOxUpdate?: string | null;
  /** Brute-force limits for redemption-code checks (tests lower them). */
  redemptionLimits?: RedemptionLimits;
};

/** Content Security Policy for the web app: nothing loads from anywhere but this origin (NFR-6). */
export const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

export async function buildApi(o: ApiOptions): Promise<FastifyInstance> {
  const now = o.now ?? Date.now;
  const db = openDb(o.dbPath);
  // Request logging is off: the portal keeps no access logs with IP addresses.
  const app = Fastify({ logger: false, bodyLimit: 128 * 1024 });
  await app.register(cookie);
  // Only the API is rate-limited; static files of the web app are not.
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', allowList: (request) => !request.url.startsWith('/api/') });

  app.addHook('onSend', async (_request, reply) => {
    reply.header('content-security-policy', CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
    reply.header('cache-control', 'no-store');
  });

  const partnerToken = () => (db.prepare('SELECT relay_token FROM partner LIMIT 1').get() as { relay_token: string | null } | undefined)?.relay_token ?? null;
  const relay = o.relay ?? httpRelayClient(o.relayUrl, partnerToken);
  const sync = createRelaySync(db, relay, now);
  app.addHook('onClose', async () => {
    await sync.stop();
    db.close();
  });

  // Defence in depth (NFR-1): nothing that looks like a private key, passphrase, PRF output or
  // plaintext lead is accepted, on any route (auth routes included).
  app.addHook('preHandler', async (request, reply) => {
    const field = forbiddenField(request.body);
    if (field) return reply.code(400).send({ error: 'PLAINTEXT_NOT_ACCEPTED', field });
  });

  const registerWithRelay = o.relayAdminToken
    ? async (partnerId: string) => {
        const r = await fetch(`${o.relayUrl}/v1/admin/partners`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-relay-admin': o.relayAdminToken! },
          body: JSON.stringify({ id: partnerId }),
        });
        if (!r.ok) throw new Error(`Relay registration failed: ${r.status}`);
        return ((await r.json()) as { token: string }).token;
      }
    : null;

  registerAuth(app, db, { rpId: o.rpId, rpName: o.rpName ?? 'OX Merchant Portal', origin: o.origin, secureCookies: o.secureCookies ?? true, devLogin: o.devLogin ?? false, now });
  const nextOxUpdate = o.nextOxUpdate && /^\d{4}-\d{2}-\d{2}$/.test(o.nextOxUpdate) ? o.nextOxUpdate : null;
  registerRoutes(app, db, { now, relay, sync, registerWithRelay, devTools: o.devLogin ?? false, nextOxUpdate, redemptionLimits: o.redemptionLimits ?? DEFAULT_REDEMPTION_LIMITS });
  app.addHook('onReady', async () => sync.start(o.relayPollSeconds ?? 0));

  if (o.webDist && existsSync(o.webDist)) {
    await app.register(fastifyStatic, { root: o.webDist, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) return reply.code(404).send({ error: 'NOT_FOUND' });
      return reply.sendFile('index.html');
    });
  }
  return app;
}
