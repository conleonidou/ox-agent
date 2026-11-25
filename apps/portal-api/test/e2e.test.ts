import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildRelay } from '@ox-portal/relay';
import { createPartnerKeys, openDeletion, openLead, sealReply, signReceipt, unlockPartnerKeys, wrapPartnerKeys, type PartnerKeys, type WrappedKeys } from '@ox-portal/portal-core';
import { createDevCatalogKey, signCatalog } from '@ox-portal/catalog-tool';
import { Phone } from '@ox-portal/phone-sim';
import { buildApi } from '../src/app';

/**
 * The whole path on one machine: phone → relay → portal API → "browser" (portal-core with the keys)
 * → receipts and replies back to the phone, and a deletion request that removes everything.
 */

const ADMIN = 'e2e-relay-admin-token';
const PARTNER = 'coffee-lab-nicosia';
const SUMMARY = 'I am a regular customer and would welcome offers. (e2e-unique-marker-7319)';
const PASSPHRASE = 'a long local test passphrase';
const ORIGIN = 'http://localhost:5173';

let dir: string;
let relay: Awaited<ReturnType<typeof buildRelay>>;
let api: Awaited<ReturnType<typeof buildApi>>;
let relayUrl: string;
let phone: Phone;
let keys: PartnerKeys;
let published: { leadKey: string; receiptKey: string };

type Session = { cookie: string; csrf: string };
async function call(s: Session | null, method: string, url: string, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (s) {
    headers.cookie = s.cookie;
    headers['x-csrf-token'] = s.csrf;
  }
  const r = await api.inject({ method: method as 'GET', url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: r.statusCode, body: r.body ? (JSON.parse(r.body) as Record<string, any>) : {}, headers: r.headers };
}
async function signIn(email: string): Promise<Session> {
  const r = await call(null, 'POST', '/api/auth/dev-login', { email, displayName: 'Test' });
  expect(r.status).toBe(200);
  const cookie = String(r.headers['set-cookie']).split(';')[0]!;
  return { cookie, csrf: r.body.csrf };
}

let owner: Session;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ox-portal-e2e-'));
  relay = await buildRelay({ dbPath: join(dir, 'relay.sqlite'), adminToken: ADMIN, rateLimitPerMinute: 10_000 });
  await relay.listen({ host: '127.0.0.1', port: 0 });
  const address = relay.server.address();
  relayUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  api = await buildApi({ dbPath: join(dir, 'portal.sqlite'), rpId: 'localhost', origin: ORIGIN, relayUrl, relayAdminToken: ADMIN, devLogin: true, secureCookies: false });
  owner = await signIn('owner@coffeelab.example');
});

afterAll(async () => {
  await api.close();
  await relay.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('end to end', () => {
  it('sets up the partner with keys made on the "device"', async () => {
    const created = await call(owner, 'POST', '/api/partner', { id: PARTNER, displayName: 'Coffee Lab', purpose: 'Offers for regular customers', tradingNames: ['Coffee Lab', 'coffee-lab nicosia'] });
    expect(created.status).toBe(200);
    expect(created.body.partner.merchantAliases).toEqual(['COFFEE LAB', 'COFFEE LAB NICOSIA']);
    expect(created.body.partner.relayConnected).toBe(true);

    const k = createPartnerKeys();
    const wrapped = await wrapPartnerKeys(k, PASSPHRASE, 100_000);
    expect((await call(owner, 'PUT', '/api/partner/keys', { leadKey: k.leadKey, receiptKey: k.receiptKey, wrappedKeys: wrapped })).status).toBe(200);
    expect((await call(owner, 'POST', '/api/partner/agreement', { obligations: ['NO_REIDENTIFICATION', 'NO_RESALE'] })).status).toBe(400);
    expect((await call(owner, 'POST', '/api/partner/agreement', { obligations: ['NO_REIDENTIFICATION', 'NO_RESALE', 'NO_TRACKING', 'HONOUR_DELETION', 'USE_FOR_PURPOSE_ONLY'] })).status).toBe(200);
    expect((await call(owner, 'POST', '/api/partner/submit')).body.partner.catalogStatus).toBe('SUBMITTED');

    // Another device unlocks with the passphrase; a wrong one gets nothing.
    const w = (await call(owner, 'GET', '/api/partner/keys/wrapped')).body;
    published = { leadKey: w.leadKey, receiptKey: w.receiptKey };
    expect(await unlockPartnerKeys(PARTNER, w.wrappedKeys as WrappedKeys, 'wrong passphrase!!', published)).toBeNull();
    keys = (await unlockPartnerKeys(PARTNER, w.wrappedKeys as WrappedKeys, PASSPHRASE, published))!;
    expect(keys).not.toBeNull();
  });

  it('accepts a decodable, wide-enough campaign and refuses a narrow one', async () => {
    const base = { version: 1, id: 'coffee-lab-welcome-back', merchantId: PARTNER, synthetic: false, validFrom: '2026-12-01T00:00:00Z', validUntil: '2027-03-01T00:00:00Z' };
    const narrow = await call(owner, 'POST', '/api/campaigns', { campaign: { ...base, rule: { eventCount: { window: 'D30', min: 7, max: 7 } } } });
    expect(narrow.status).toBe(400);
    expect(narrow.body.error).toBe('TOO_NARROW');
    const bad = await call(owner, 'POST', '/api/campaigns', { campaign: { ...base, rule: { script: 'x' } } });
    expect(bad.body.error).toBe('REJECTED_BY_DECODER');
    const ok = await call(owner, 'POST', '/api/campaigns', { campaign: { ...base, rule: { all: [{ stateIn: ['LAPSED', 'AT_RISK'] }, { daysSinceLastPurchase: { min: 30 } }] } } });
    expect(ok.status).toBe(200);
    expect((await call(owner, 'POST', '/api/campaigns/coffee-lab-welcome-back/submit')).body.campaign.status).toBe('SUBMITTED');
  });

  it('a phone that trusts the signed catalog sends a sealed lead the relay cannot read', async () => {
    const entry = (await call(owner, 'GET', '/api/partner/catalog-entry')).body.entry;
    expect(entry.campaigns).toEqual(['coffee-lab-welcome-back']);
    const devKey = createDevCatalogKey();
    phone = new Phone({ pinnedKey: devKey.publicKey, signedCatalog: signCatalog([entry], devKey, Date.now()), subscriptions: [] }, relayUrl);
    await phone.sendLead(PARTNER, SUMMARY, { campaignId: 'coffee-lab-welcome-back' });
    await phone.sendLead(PARTNER, 'An older-format lead with no reply key.', { version: 'v1' });

    const relayFiles = readdirSync(dir).filter((f) => f.startsWith('relay.sqlite'));
    for (const f of relayFiles) expect(readFileSync(join(dir, f)).includes(Buffer.from('e2e-unique-marker'))).toBe(false);

    const fetched = await call(owner, 'POST', '/api/relay/fetch');
    expect(fetched.body).toEqual({ leads: 2, deletions: 0, dropped: 0 });
    expect((await call(owner, 'POST', '/api/relay/fetch')).body.leads).toBe(0);
  });

  it('the "browser" opens leads, signs a receipt and seals a reply the phone can read', async () => {
    const leads = (await call(owner, 'GET', '/api/leads')).body.leads as any[];
    const opened = await Promise.all(leads.map((l) => openLead(l, keys, ['coffee-lab-welcome-back'])));
    expect(opened.every((o) => o.ok)).toBe(true);
    for (const [i, o] of opened.entries()) {
      if (!o.ok) continue;
      expect((await call(owner, 'POST', `/api/leads/${leads[i].id}/opened`, { status: 'OPEN', digest: o.digest, replyable: o.replyable })).status).toBe(200);
    }
    const i2 = opened.findIndex((o) => o.ok && o.replyable);
    const v2 = opened[i2]!;
    if (!v2.ok) throw new Error('unreachable');
    expect(v2.lead.summary).toBe(SUMMARY);

    // A receipt for a different lead's digest is refused; the right one is accepted and reaches the phone.
    const wrong = signReceipt({ ...v2.lead, summary: 'forged' }, keys, Date.now());
    expect((await call(owner, 'POST', `/api/leads/${leads[i2].id}/receipt`, wrong)).body.error).toBe('INVALID_RECEIPT');
    expect((await call(owner, 'POST', `/api/leads/${leads[i2].id}/receipt`, signReceipt(v2.lead, keys, Date.now()))).status).toBe(200);

    // Offers with a link are refused by the server too.
    const linky = await sealReply(v2.lead, { title: 'Offer', body: 'See www.example.com', validUntil: null }, keys, Date.now());
    expect((await call(owner, 'POST', `/api/leads/${leads[i2].id}/replies`, { envelope: linky.envelope, title: linky.reply.title, body: linky.reply.body, validUntil: null })).status).toBe(400);
    const offer = await sealReply(v2.lead, { title: 'A flat white on us', body: 'Show this in OX at the counter this month.', validUntil: null }, keys, Date.now());
    const sent = await call(owner, 'POST', `/api/leads/${leads[i2].id}/replies`, { envelope: offer.envelope, title: offer.reply.title, body: offer.reply.body, validUntil: null });
    expect(sent.status).toBe(200);
    expect(sent.body.reply.state).toBe('IN_WINDOW');

    // The v1 lead can't be replied to: there is no key to seal to.
    const v1Index = opened.findIndex((o) => o.ok && !o.replyable);
    expect((await call(owner, 'POST', `/api/leads/${leads[v1Index].id}/replies`, { envelope: offer.envelope, title: 'x', body: 'y', validUntil: null })).body.error).toBe('NO_REPLY_KEY');

    const box = await phone.checkMailbox(PARTNER);
    expect(box.receipts).toHaveLength(1);
    expect(box.receipts[0]!.valid).toBe(true);
    expect(box.replies).toHaveLength(1);
    expect(box.replies[0]!.valid).toBe(true);
    expect(box.replies[0]!.reply!.title).toBe('A flat white on us');
  });

  it('never stores the plaintext summary on the server, and refuses plaintext fields', async () => {
    const files = readdirSync(dir).filter((f) => f.startsWith('portal.sqlite'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(readFileSync(join(dir, f)).includes(Buffer.from('e2e-unique-marker'))).toBe(false);
    const leadId = ((await call(owner, 'GET', '/api/leads')).body.leads as any[])[0].id;
    const r = await call(owner, 'POST', `/api/leads/${leadId}/opened`, { status: 'OPEN', digest: 'a'.repeat(64), replyable: false, summary: SUMMARY });
    expect(r.body.error).toBe('PLAINTEXT_NOT_ACCEPTED');
  });

  it('enforces CSRF and roles', async () => {
    const noCsrf = await api.inject({ method: 'POST', url: '/api/relay/fetch', headers: { cookie: owner.cookie } });
    expect(noCsrf.statusCode).toBe(403);
    const invite = (await call(owner, 'POST', '/api/team/invites', { email: 'compliance@coffeelab.example', role: 'COMPLIANCE' })).body.invite as string;
    expect(typeof invite).toBe('string');
    // Dev sign-in can't create anyone after setup; a compliance user would register with a passkey and the invite.
    expect((await call(null, 'POST', '/api/auth/dev-login', { email: 'compliance@coffeelab.example' })).status).toBe(403);
    const opts = await call(null, 'POST', '/api/auth/register/options', { invite, displayName: 'Compliance' });
    expect(opts.status).toBe(200);
    expect(opts.body.options.user.name).toBe('compliance@coffeelab.example');
    expect((await call(null, 'POST', '/api/auth/register/options', { email: 'x@example.com', displayName: 'X' })).body.error).toBe('INVITE_REQUIRED');
  });

  it('a deletion request removes the leads and replies, withdraws relay replies and keeps only dates', async () => {
    expect(await phone.unsubscribe(PARTNER)).toBe(2);
    expect((await call(owner, 'POST', '/api/relay/fetch')).body.deletions).toBe(2);
    const deletions = (await call(owner, 'GET', '/api/deletions')).body.deletions as any[];
    for (const d of deletions) {
      const o = await openDeletion(d, keys);
      expect(o.ok).toBe(true);
      if (o.ok) await call(owner, 'POST', `/api/deletions/${d.id}/opened`, { status: 'OPEN', leadDigest: o.deletion.leadDigest });
    }
    const first = deletions[0].id;
    expect((await call(owner, 'POST', `/api/deletions/${first}/complete`, {})).body.error).toBe('CONFIRM_COPIES_REMOVED');
    for (const d of deletions) expect((await call(owner, 'POST', `/api/deletions/${d.id}/complete`, { copiesRemoved: true })).status).toBe(200);

    expect((await call(owner, 'GET', '/api/leads')).body.leads).toHaveLength(0);
    expect((await call(owner, 'GET', '/api/replies')).body.replies).toHaveLength(0);
    const done = (await call(owner, 'GET', '/api/deletions')).body.deletions as any[];
    expect(done.every((d) => d.status === 'COMPLETED' && d.mailbox === null && d.leadDigest === null && d.enc === null)).toBe(true);
    // The withdrawn reply is gone from the relay too.
    const mailbox = deletions[0].mailbox as string;
    const box = (await (await fetch(`${relayUrl}/v1/mailboxes/${mailbox}`)).json()) as { replies: unknown[] };
    expect(box.replies).toHaveLength(0);
  });
});
