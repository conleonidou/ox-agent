import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createDevCatalogKey, signCatalog } from '@ox-portal/catalog-tool';
import { Phone, type PhoneState, type Subscription } from '@ox-portal/phone-sim';

/**
 * End-to-end test helper: stands in for OX shipping a signed development catalog, and for customers'
 * phones. Each lead comes from a new fictional customer with its own mailbox. State lives only in the
 * file given with --state (never in .data/), so tests don't disturb a developer's demo data.
 *
 *   node --import tsx e2e/support/phone.ts catalog --api URL --email OWNER --state FILE
 *   node --import tsx e2e/support/phone.ts lead --relay URL --state FILE --summary TEXT [--campaign ID] [--v1]
 *   node --import tsx e2e/support/phone.ts unsubscribe --relay URL --state FILE [--customer N]
 */

type State = { pinnedKey: string; signedCatalog: unknown; customers: Subscription[][] };

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = arg(name);
  if (!v) throw new Error(`Missing --${name}`);
  return v;
};

async function catalog() {
  const api = need('api');
  const login = await fetch(`${api}/api/auth/dev-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: need('email') }) });
  if (!login.ok) throw new Error(`dev-login ${login.status}`);
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  const { csrf } = (await login.json()) as { csrf: string };
  const r = await fetch(`${api}/api/partner/catalog-entry`, { headers: { cookie } });
  if (!r.ok) throw new Error(`catalog-entry ${r.status}`);
  const { entry } = (await r.json()) as { entry: { id: string } };
  const key = createDevCatalogKey();
  const file = need('state');
  const previous = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as State) : null;
  const state: State = { pinnedKey: key.publicKey, signedCatalog: signCatalog([entry], key, Date.now()), customers: previous?.customers ?? [] };
  writeFileSync(file, JSON.stringify(state));
  await fetch(`${api}/api/dev/catalog-shipped`, { method: 'POST', headers: { cookie, 'x-csrf-token': csrf } });
  console.log(JSON.stringify({ partnerId: entry.id }));
}

const load = () => JSON.parse(readFileSync(need('state'), 'utf8')) as State;
const phoneFor = (s: State, subscriptions: Subscription[]) => new Phone({ pinnedKey: s.pinnedKey, signedCatalog: s.signedCatalog, subscriptions } satisfies PhoneState, need('relay'));

async function lead() {
  const s = load();
  const phone = phoneFor(s, []);
  const partner = phone.catalog().partners[0]!.id;
  const payload = await phone.sendLead(partner, need('summary'), { campaignId: arg('campaign') ?? null, version: process.argv.includes('--v1') ? 'v1' : 'v2' });
  s.customers.push(phone.state.subscriptions);
  writeFileSync(need('state'), JSON.stringify(s));
  console.log(JSON.stringify({ mailbox: payload.replyTo, schema: payload.schema, customer: s.customers.length - 1 }));
}

async function unsubscribe() {
  const s = load();
  const index = Number(arg('customer') ?? s.customers.length - 1);
  const phone = phoneFor(s, s.customers[index] ?? []);
  const partner = phone.catalog().partners[0]!.id;
  const sent = await phone.unsubscribe(partner);
  s.customers[index] = phone.state.subscriptions;
  writeFileSync(need('state'), JSON.stringify(s));
  console.log(JSON.stringify({ deletions: sent }));
}

async function mailbox() {
  const s = load();
  const phone = phoneFor(s, s.customers[Number(need('customer'))] ?? []);
  const box = await phone.checkMailbox(phone.catalog().partners[0]!.id);
  console.log(
    JSON.stringify({
      receipts: box.receipts.map((r) => r.valid),
      replies: box.replies.map((r) => (r.valid ? r.reply?.title : null)),
      bodies: box.replies.map((r) => (r.valid ? r.reply?.body : null)),
    }),
  );
}

const commands: Record<string, () => Promise<void>> = { catalog, lead, unsubscribe, mailbox };
const command = commands[process.argv[2] ?? ''];
if (!command) {
  console.error('Usage: phone.ts catalog|lead|unsubscribe|mailbox …');
  process.exitCode = 1;
} else {
  try {
    await command();
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}
