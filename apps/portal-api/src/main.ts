import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildApi } from './app';

const port = Number(process.env.API_PORT ?? 4000);
const origin = process.env.PORTAL_ORIGIN ?? 'http://localhost:5173';
const devLogin = process.env.DEV_LOGIN === '1';
const dbPath = process.env.PORTAL_DB ?? '.data/portal.sqlite';
mkdirSync(dirname(dbPath), { recursive: true });

const app = await buildApi({
  dbPath,
  rpId: new URL(origin).hostname,
  origin,
  relayUrl: process.env.RELAY_URL ?? 'http://127.0.0.1:4100',
  relayAdminToken: process.env.RELAY_ADMIN_TOKEN,
  devLogin,
  // Browsers treat http://localhost as a secure context, but Secure cookies need https elsewhere.
  secureCookies: new URL(origin).protocol === 'https:',
  webDist: process.env.WEB_DIST ?? resolve('../portal-web/dist'),
  // Push instead of pull (B10 item 2): fetch from the relay on its own; 0 turns it off.
  relayPollSeconds: Number(process.env.RELAY_POLL_SECONDS ?? 20),
  nextOxUpdate: process.env.OX_NEXT_UPDATE_DATE ?? null,
});
await app.listen({ host: '127.0.0.1', port });
console.log(`OX Merchant Portal API on http://127.0.0.1:${port} for ${origin}${devLogin ? ' (development sign-in ON)' : ''}`);
