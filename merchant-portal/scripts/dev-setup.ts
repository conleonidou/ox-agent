import { createPartnerKeys, wrapPartnerKeys } from '@ox-portal/portal-core';

/**
 * Development only: sets up the fictional partner "Coffee Lab, Nicosia" through the API, as the
 * portal's onboarding would, so demos can start without clicking through setup.
 *
 *   npm run dev:setup -- [--api http://127.0.0.1:4000] [--passphrase "…"]
 *
 * The keys are made here, exactly as the browser makes them; only the public halves and the
 * passphrase-wrapped copy are sent. Unlock the inbox in the portal with the same passphrase.
 */

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
};
const api = arg('api', 'http://127.0.0.1:4000');
const passphrase = arg('passphrase', 'coffee lab demo passphrase');
const email = arg('email', 'owner@coffeelab.example');

async function main() {
  const login = await fetch(`${api}/api/auth/dev-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, displayName: 'Eleni (demo owner)' }) });
  if (!login.ok) throw new Error(`Development sign-in failed (${login.status}). Start the API with DEV_LOGIN=1.`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  const { csrf } = (await login.json()) as { csrf: string };
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${api}${path}`, { method, headers: { cookie, 'x-csrf-token': csrf, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const json = (await r.json()) as Record<string, unknown>;
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
    return json;
  };
  const existing = (await call('GET', '/api/partner')).partner;
  if (existing) {
    console.log('A partner is already set up; nothing changed.');
    return;
  }
  await call('POST', '/api/partner', { id: 'coffee-lab-nicosia', displayName: 'Coffee Lab', purpose: 'Offers for regular customers', tradingNames: ['Coffee Lab', 'Coffee Lab Nicosia'] });
  const keys = createPartnerKeys();
  await call('PUT', '/api/partner/keys', { leadKey: keys.leadKey, receiptKey: keys.receiptKey, wrappedKeys: await wrapPartnerKeys(keys, passphrase) });
  await call('POST', '/api/partner/agreement', { obligations: ['NO_REIDENTIFICATION', 'NO_RESALE', 'NO_TRACKING', 'HONOUR_DELETION', 'USE_FOR_PURPOSE_ONLY'] });
  await call('POST', '/api/partner/submit');
  console.log(`Set up coffee-lab-nicosia. Sign in as ${email} and unlock the inbox with the passphrase "${passphrase}".`);
}

try {
  await main();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
