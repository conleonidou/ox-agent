import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createDevCatalogKey, signCatalog, type DevCatalogKey } from './catalog';

/**
 * Development catalog signing (stand-in for OX shipping a signed catalog, decision D4).
 *
 *   npm run catalog -- publish [--api http://127.0.0.1:4000] [--email owner@example.com]
 *     Signs in to the local portal API with the development sign-in, takes its catalog entry,
 *     signs a catalog.v2 with the development OX key, and gives it to the phone simulator.
 *
 * The development key lives outside the project (like upstream's keygen, which refuses a path
 * inside the repository) at ~/.ox-portal-dev/catalog-key.json.
 */

const PROJECT = resolve(import.meta.dirname, '../../..');
const KEY_DIR = process.env.OX_DEV_KEY_DIR ?? join(homedir(), '.ox-portal-dev');
const KEY_FILE = join(KEY_DIR, 'catalog-key.json');
const PHONE_FILE = join(PROJECT, '.data', 'phone.json');

function devKey(): DevCatalogKey {
  // On Windows a different drive gives an absolute "relative" path, which is also outside.
  const rel = relative(PROJECT, KEY_DIR);
  if (!rel.startsWith('..') && !isAbsolute(rel)) throw new Error('Keep the development catalog key outside the project folder.');
  if (existsSync(KEY_FILE)) return JSON.parse(readFileSync(KEY_FILE, 'utf8')) as DevCatalogKey;
  mkdirSync(KEY_DIR, { recursive: true });
  const key = createDevCatalogKey();
  writeFileSync(KEY_FILE, JSON.stringify(key, null, 2), { mode: 0o600, flag: 'wx' });
  console.log(`Created a development catalog key at ${KEY_FILE} (never use it in a real app).`);
  return key;
}

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};

async function publish() {
  const api = arg('api', 'http://127.0.0.1:4000');
  const email = arg('email', 'owner@coffeelab.example');
  const login = await fetch(`${api}/api/auth/dev-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
  if (!login.ok) throw new Error(`Development sign-in failed (${login.status}). Start the API with DEV_LOGIN=1 and use the Owner's email.`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  const { csrf } = (await login.json()) as { csrf: string };
  const r = await fetch(`${api}/api/partner/catalog-entry`, { headers: { cookie } });
  if (!r.ok) throw new Error(`No catalog entry yet (${r.status}). Finish partner setup in the portal first.`);
  const { entry } = (await r.json()) as { entry: unknown };
  const key = devKey();
  const signed = signCatalog([entry], key, Date.now());
  mkdirSync(join(PROJECT, '.data'), { recursive: true });
  const state = existsSync(PHONE_FILE) ? (JSON.parse(readFileSync(PHONE_FILE, 'utf8')) as Record<string, unknown>) : { subscriptions: [] };
  writeFileSync(PHONE_FILE, JSON.stringify({ ...state, pinnedKey: key.publicKey, signedCatalog: signed }, null, 2));
  // Tell the portal its entry (and submitted campaigns) are now "in the catalog".
  await fetch(`${api}/api/dev/catalog-shipped`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf } });
  console.log(`Signed a catalog.v2 with 1 partner and gave it to the phone simulator (${PHONE_FILE}).`);
}

const command = process.argv[2];
try {
  if (command === 'publish') await publish();
  else {
    console.log('Usage: npm run catalog -- publish [--api URL] [--email OWNER_EMAIL]');
    process.exitCode = 1;
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
