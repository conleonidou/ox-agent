import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, seal } from '@ox-portal/crypto';
import {
  createAccessKey,
  createPartnerKeys,
  newRedemptionCode,
  openDeletion,
  openGrant,
  openLead,
  recoveryKit,
  restoreProof,
  rotateKeyring,
  sealGrant,
  sealReply,
  signReceipt,
  unlockKeyring,
  unwrapAccessKey,
  wrapAccessKey,
  wrapPartnerKeys,
  wrapPreviousKeys,
  type Grant,
  type PartnerKeys,
  type WrappedKeysResponse,
} from '@ox-portal/portal-core';
import {
  atobBytes,
  btoaBytes,
  canonicalBytes,
  CODE_PLACEHOLDER,
  deletionPayload,
  fillOfferTemplate,
  leadPayloadV2,
  mailboxId,
  OFFER_TEMPLATES,
  wireInstant,
  type LeadPayload,
  type SealedEnvelope,
} from '@ox-portal/shared';
import { buildApi } from '../src/app';
import type { RelayClient } from '../src/relay-client';

/**
 * The usability redesign (decision B10) against the API in-process: passkey access keys and grants,
 * relay polling and /api/updates, redemption codes, automatic compliance, restore from the recovery
 * file, previous key versions and the next-OX-update date. A fake relay keeps it deterministic.
 */

const PARTNER = 'coffee-lab-nicosia';
const PASS = 'a long local test passphrase';
const ITER = 100_000;
const DAY = 86_400_000;
const fakePrf = (n: number) => new Uint8Array(32).fill(n);

class FakeRelay implements RelayClient {
  inbox: { id: string; envelope: unknown }[] = [];
  acked: string[] = [];
  receipts: unknown[] = [];
  replies: SealedEnvelope[] = [];
  withdrawn: string[] = [];
  fetches = 0;
  failAck = false;
  async fetchInbox() {
    this.fetches++;
    return [...this.inbox];
  }
  async ack(ids: string[]) {
    if (this.failAck) throw new Error('ack failed');
    this.acked.push(...ids);
    this.inbox = this.inbox.filter((i) => !ids.includes(i.id));
  }
  async postReceipt(_m: string, body: unknown) {
    this.receipts.push(body);
  }
  async postReply(_m: string, env: SealedEnvelope) {
    this.replies.push(env);
  }
  async withdrawReply(_m: string, replyId: string) {
    this.withdrawn.push(replyId);
    return true;
  }
}

let dir: string;
let clock = Date.parse('2026-11-25T09:00:00Z');
const relay = new FakeRelay();
let api: Awaited<ReturnType<typeof buildApi>>;
let raw: DatabaseSync;

type Session = { cookie: string; csrf: string; userId: string };
async function call(s: Session | null, method: string, url: string, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (s) {
    headers.cookie = s.cookie;
    headers['x-csrf-token'] = s.csrf;
  }
  const r = await api.inject({ method: method as 'GET', url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });
  return { status: r.statusCode, body: r.body ? (JSON.parse(r.body) as Record<string, any>) : {} };
}
async function signIn(email: string): Promise<Session> {
  const r = await api.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { email, displayName: email.split('@')[0] } });
  expect(r.statusCode).toBe(200);
  const cookie = String(r.headers['set-cookie']).split(';')[0]!;
  const csrf = (JSON.parse(r.body) as { csrf: string }).csrf;
  const me = await api.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
  return { cookie, csrf, userId: (JSON.parse(me.body) as { user: { id: string } }).user.id };
}
/** Test-only stand-ins for things the browser and passkey registration would do. */
function addUser(id: string, email: string, role: string) {
  raw.prepare('INSERT INTO users (id, email, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)').run(id, email, email.split('@')[0]!, role, clock);
}
function addCredential(userId: string, credentialId: string) {
  raw.prepare('INSERT INTO credentials (id, user_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, 0, ?, ?)').run(credentialId, userId, new Uint8Array(65), '[]', clock);
}

async function sealedLeadFor(leadKey: string, summary: string) {
  const replyKey = btoaBytes(randomBytes(32));
  const lead = leadPayloadV2({ partnerId: PARTNER, campaignId: null, summary, replyTo: mailboxId(randomBytes(16)), replyKey }, clock);
  const s = await seal('lead', canonicalBytes(lead), atobBytes(leadKey)!, PARTNER);
  const envelope: SealedEnvelope = { schema: 'sealed.v1', kind: 'lead', partnerId: PARTNER, mailbox: lead.replyTo, enc: btoaBytes(s.enc), ct: btoaBytes(s.ct), sentAt: wireInstant(clock) };
  return { lead, envelope };
}
async function sealedDeletionFor(leadKey: string, lead: LeadPayload) {
  const d = deletionPayload(lead, clock);
  const s = await seal('deletion', canonicalBytes(d), atobBytes(leadKey)!, PARTNER);
  return { schema: 'sealed.v1', kind: 'deletion', partnerId: PARTNER, mailbox: lead.replyTo, enc: btoaBytes(s.enc), ct: btoaBytes(s.ct), sentAt: wireInstant(clock) } as SealedEnvelope;
}
let nextRelayId = 0;
const queue = (envelope: unknown) => relay.inbox.push({ id: `r${nextRelayId++}`, envelope });

let owner: Session;
let staff: Session;
let compliance: Session;
let v1: ReturnType<typeof createPartnerKeys>;
let ownerKeys: PartnerKeys;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ox-portal-redesign-'));
  api = await buildApi({
    dbPath: join(dir, 'portal.sqlite'),
    rpId: 'localhost',
    origin: 'http://localhost:5173',
    relayUrl: 'http://127.0.0.1:9',
    relay,
    devLogin: true,
    secureCookies: false,
    now: () => clock,
    nextOxUpdate: '2026-12-15',
    redemptionLimits: { failuresPerUser: 5, failuresPerPartner: 8, windowMillis: 10 * 60_000 },
  });
  await api.ready();
  raw = new DatabaseSync(join(dir, 'portal.sqlite'));
  owner = await signIn('owner@coffeelab.example');
  addUser('staff-1', 'staff@coffeelab.example', 'STAFF');
  addUser('compliance-1', 'compliance@coffeelab.example', 'COMPLIANCE');
  staff = await signIn('staff@coffeelab.example');
  compliance = await signIn('compliance@coffeelab.example');

  expect((await call(owner, 'POST', '/api/partner', { id: PARTNER, displayName: 'Coffee Lab', purpose: 'Offers for regular customers', tradingNames: ['Coffee Lab'] })).status).toBe(200);
  // The test relay client needs a token in place to be considered connected.
  raw.prepare("UPDATE partner SET relay_token = 'test-token'").run();
  v1 = createPartnerKeys();
  expect((await call(owner, 'PUT', '/api/partner/keys', { leadKey: v1.leadKey, receiptKey: v1.receiptKey, wrappedKeys: await wrapPartnerKeys(v1, PASS, ITER) })).status).toBe(200);
  ownerKeys = (await unlockKeyring(PARTNER, (await call(owner, 'GET', '/api/partner/keys/wrapped')).body as WrappedKeysResponse, PASS))!;
});

afterAll(async () => {
  raw.close();
  await api.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('guard: nothing secret reaches the API', () => {
  it.each([['leadPrivateKey'], ['receiptPrivateKey'], ['accessPrivateKey'], ['prfOutput'], ['keyring'], ['passphrase']])('refuses a body with %s', async (field) => {
    const r = await call(owner, 'PUT', '/api/me/access-key', { nested: { [field]: 'x' } });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'PLAINTEXT_NOT_ACCEPTED', field });
  });

  it('refuses WebAuthn PRF results even on the sign-in route', async () => {
    const r = await call(null, 'POST', '/api/auth/login/verify', { challengeId: 'x', response: { id: 'c', clientExtensionResults: { prf: { results: { first: 'AAAA' } } } } });
    expect(r.body).toEqual({ error: 'PLAINTEXT_NOT_ACCEPTED', field: 'prf.results' });
    // prf: {enabled: true} at registration is fine (no output in it).
    const ok = await call(null, 'POST', '/api/auth/login/verify', { challengeId: 'x', response: { id: 'c', clientExtensionResults: { prf: { enabled: true } } } });
    expect(ok.body.error).toBe('CHALLENGE_EXPIRED');
  });

  it('sign-in options carry one portal-wide PRF salt', async () => {
    const a = await call(null, 'POST', '/api/auth/login/options');
    const b = await call(null, 'POST', '/api/auth/login/options');
    expect(a.body.prfSalt).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(b.body.prfSalt).toBe(a.body.prfSalt);
  });
});

describe('per-person passkey unlock: access keys and grants', () => {
  const staffAccess = createAccessKey();
  let staffWrapped: Awaited<ReturnType<typeof wrapAccessKey>>;

  it('the Owner grants themselves at setup and unlocks with the passkey alone', async () => {
    addCredential(owner.userId, 'cred-owner');
    const access = createAccessKey();
    const prfSalt = (await call(owner, 'GET', '/api/me/access-key')).body.prfSalt as string;
    expect((await call(owner, 'PUT', '/api/me/access-key', { publicKey: access.publicKey, credentialId: 'cred-unknown', prfSalt, wrapped: await wrapAccessKey(access.privateKey, fakePrf(1)) })).body.error).toBe('UNKNOWN_PASSKEY');
    const put = await call(owner, 'PUT', '/api/me/access-key', { publicKey: access.publicKey, credentialId: 'cred-owner', prfSalt, wrapped: await wrapAccessKey(access.privateKey, fakePrf(1)) });
    expect(put.status).toBe(200);
    expect(put.body.status).toBe('WAITING');
    const grant = await sealGrant(ownerKeys, { userId: owner.userId, accessPublicKey: access.publicKey });
    expect((await call(owner, 'PUT', `/api/team/${owner.userId}/grant`, { grant })).body.status).toBe('GRANTED');

    // Sign-in on another device: PRF output → access key → grant → keys.
    const mine = (await call(owner, 'GET', '/api/me/access-key')).body.accessKey;
    const wrap = mine.wraps.find((w: { credentialId: string }) => w.credentialId === 'cred-owner');
    const accessPriv = await unwrapAccessKey(wrap.wrapped, fakePrf(1), mine.publicKey);
    const g = (await call(owner, 'GET', '/api/me/grant')).body;
    expect(g.status).toBe('GRANTED');
    const keys = await openGrant(g.grant as Grant, accessPriv!, { partnerId: PARTNER, userId: owner.userId, published: v1 });
    expect(keys?.leadPrivateKey).toEqual(v1.leadPrivateKey);
  });

  it('a Staff member sets up an access key, waits, is granted by the Owner, and opens leads', async () => {
    addCredential(staff.userId, 'cred-staff');
    staffWrapped = await wrapAccessKey(staffAccess.privateKey, fakePrf(2));
    const prfSalt = (await call(staff, 'GET', '/api/me/access-key')).body.prfSalt as string;
    expect((await call(staff, 'PUT', '/api/me/access-key', { publicKey: staffAccess.publicKey, credentialId: 'cred-staff', prfSalt, wrapped: staffWrapped })).status).toBe(200);
    expect((await call(staff, 'GET', '/api/me/grant')).body).toMatchObject({ grant: null, status: 'WAITING' });
    expect((await call(staff, 'GET', '/api/team/access')).status).toBe(403);

    const team = (await call(owner, 'GET', '/api/team/access')).body;
    const row = team.members.find((m: { userId: string }) => m.userId === staff.userId);
    expect(row).toMatchObject({ status: 'WAITING', accessKey: { publicKey: staffAccess.publicKey } });
    expect(team.members.find((m: { userId: string }) => m.userId === compliance.userId).status).toBe('NO_ACCESS_KEY');

    // Staff can't grant; the Owner's grant must be sealed to the member's current access key.
    const grant = await sealGrant(ownerKeys, { userId: staff.userId, accessPublicKey: row.accessKey.publicKey });
    expect((await call(staff, 'PUT', `/api/team/${staff.userId}/grant`, { grant })).status).toBe(403);
    expect((await call(owner, 'PUT', `/api/team/${staff.userId}/grant`, { grant: { ...grant, accessKey: createAccessKey().publicKey } })).body.error).toBe('ACCESS_KEY_CHANGED');
    expect((await call(owner, 'PUT', `/api/team/${staff.userId}/grant`, { grant: { ...grant, enc: 'AAAA' } })).body.error).toBe('INVALID_GRANT');
    expect((await call(owner, 'PUT', `/api/team/${compliance.userId}/grant`, { grant })).body.error).toBe('NO_ACCESS_KEY');
    expect((await call(owner, 'PUT', `/api/team/${staff.userId}/grant`, { grant })).body.status).toBe('GRANTED');

    const { envelope } = await sealedLeadFor(v1.leadKey, 'Staff can read this lead');
    queue(envelope);
    expect((await call(staff, 'POST', '/api/relay/fetch')).body).toEqual({ leads: 1, deletions: 0, dropped: 0 });
    const g = (await call(staff, 'GET', '/api/me/grant')).body.grant as Grant;
    const access = await unwrapAccessKey(staffWrapped, fakePrf(2), staffAccess.publicKey);
    const keys = (await openGrant(g, access!, { partnerId: PARTNER, userId: staff.userId, published: v1 }))!;
    const lead = (await call(staff, 'GET', '/api/leads')).body.leads[0];
    const opened = await openLead(lead, keys, []);
    expect(opened.ok && opened.lead.summary).toBe('Staff can read this lead');
  });

  it('a new access key drops the old grant; revoking a grant is logged and recommends replacing the key', async () => {
    addCredential(compliance.userId, 'cred-c');
    const prfSalt = (await call(compliance, 'GET', '/api/me/access-key')).body.prfSalt as string;
    const a1 = createAccessKey();
    await call(compliance, 'PUT', '/api/me/access-key', { publicKey: a1.publicKey, credentialId: 'cred-c', prfSalt, wrapped: await wrapAccessKey(a1.privateKey, fakePrf(3)) });
    await call(owner, 'PUT', `/api/team/${compliance.userId}/grant`, { grant: await sealGrant(ownerKeys, { userId: compliance.userId, accessPublicKey: a1.publicKey }) });
    const a2 = createAccessKey();
    const replaced = await call(compliance, 'PUT', '/api/me/access-key', { publicKey: a2.publicKey, credentialId: 'cred-c', prfSalt, wrapped: await wrapAccessKey(a2.privateKey, fakePrf(3)) });
    expect(replaced.body).toMatchObject({ grantRemoved: true, status: 'WAITING' });

    const revoke = await call(owner, 'DELETE', `/api/team/${staff.userId}/grant`);
    expect(revoke.body).toMatchObject({ status: 'WAITING', replaceKeyRecommended: true });
    expect((await call(owner, 'DELETE', `/api/team/${staff.userId}/grant`)).status).toBe(404);
    const log = (await call(compliance, 'GET', '/api/compliance/log')).body.entries as { action: string; actor: string }[];
    expect(log.map((e) => e.action)).toEqual(expect.arrayContaining(['GRANT_ISSUED', 'GRANT_REVOKED', 'ACCESS_KEY_SET', 'ACCESS_KEY_REPLACED']));
    // Re-grant Staff for later tests.
    await call(owner, 'PUT', `/api/team/${staff.userId}/grant`, { grant: await sealGrant(ownerKeys, { userId: staff.userId, accessPublicKey: staffAccess.publicKey }) });
  });
});

describe('push instead of pull: background fetch and /api/updates', () => {
  it('stores ciphertext before acknowledging; a failed ack keeps the envelopes on the relay', async () => {
    const { envelope } = await sealedLeadFor(v1.leadKey, 'ack test');
    queue(envelope);
    relay.failAck = true;
    const r = await call(owner, 'POST', '/api/relay/fetch');
    expect(r.status).toBe(502);
    expect(r.body).toMatchObject({ error: 'RELAY_ACK_FAILED', leads: 1 });
    expect(relay.inbox).toHaveLength(1);
    relay.failAck = false;
    // The relay offers it again after the lease; the copy is stored again (the browser marks DUPLICATE).
    expect((await call(owner, 'POST', '/api/relay/fetch')).body.leads).toBe(1);
    expect(relay.inbox).toHaveLength(0);
  });

  it('/api/updates gives counts only, per role', async () => {
    const since = clock;
    clock += 1000;
    const { envelope, lead } = await sealedLeadFor(v1.leadKey, 'new one');
    queue(envelope);
    queue(await sealedDeletionFor(v1.leadKey, lead));
    await call(owner, 'POST', '/api/relay/fetch');
    const o = (await call(owner, 'GET', `/api/updates?since=${since}`)).body;
    expect(o).toMatchObject({ newLeads: 1, newDeletionRequests: 1, latest: clock, lastRelayCheck: { ok: true, error: null } });
    expect(Object.keys(o).sort()).toEqual(['lastRelayCheck', 'latest', 'newDeletionRequests', 'newLeads', 'now']);
    expect((await call(staff, 'GET', `/api/updates?since=${since}`)).body).toMatchObject({ newLeads: 1, newDeletionRequests: null });
    expect((await call(compliance, 'GET', `/api/updates?since=${since}`)).body).toMatchObject({ newLeads: null, newDeletionRequests: 1 });
    expect((await call(owner, 'GET', `/api/updates?since=${clock}`)).body).toMatchObject({ newLeads: 0, newDeletionRequests: 0 });
    expect((await call(owner, 'GET', '/api/updates?since=abc')).status).toBe(400);
  });

  it('polls on its own when RELAY_POLL_SECONDS is set, once at start and then on the interval', async () => {
    const r2 = new FakeRelay();
    const d2 = mkdtempSync(join(tmpdir(), 'ox-portal-poll-'));
    const db2 = join(d2, 'p.sqlite');
    const first = await buildApi({ dbPath: db2, rpId: 'localhost', origin: 'http://localhost:5173', relayUrl: 'http://127.0.0.1:9', relay: r2, devLogin: true, secureCookies: false });
    await first.ready();
    const s = await first.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { email: 'o@x.example' } });
    const cookie = String(s.headers['set-cookie']).split(';')[0]!;
    await first.inject({ method: 'POST', url: '/api/partner', headers: { cookie, 'x-csrf-token': (JSON.parse(s.body) as { csrf: string }).csrf }, payload: { id: PARTNER, displayName: 'C', purpose: 'P', tradingNames: ['C'] } });
    await first.close();
    const h = new DatabaseSync(db2);
    h.prepare("UPDATE partner SET relay_token = 't'").run();
    h.close();
    const { envelope } = await sealedLeadFor(v1.leadKey, 'polled');
    r2.inbox.push({ id: 'p1', envelope });
    const polling = await buildApi({ dbPath: db2, rpId: 'localhost', origin: 'http://localhost:5173', relayUrl: 'http://127.0.0.1:9', relay: r2, relayPollSeconds: 0.05 });
    await polling.ready();
    await expect.poll(() => r2.acked, { timeout: 3000 }).toEqual(['p1']);
    await expect.poll(() => r2.fetches, { timeout: 3000 }).toBeGreaterThanOrEqual(3);
    await polling.close();
    const check = new DatabaseSync(db2);
    expect((check.prepare('SELECT COUNT(*) AS n FROM leads').get() as { n: number }).n).toBe(1);
    check.close();
    rmSync(d2, { recursive: true, force: true });
  });
});

describe('automatic compliance', () => {
  it('both settings are on by default and can be turned off by the Owner only', async () => {
    const p = (await call(owner, 'GET', '/api/partner')).body.partner;
    expect(p).toMatchObject({ autoConfirmReceipts: true, autoReceipt: true, autoApplyDeletions: true });
    expect((await call(staff, 'PATCH', '/api/partner/settings', { autoApplyDeletions: false })).status).toBe(403);
    expect((await call(owner, 'PATCH', '/api/partner/settings', { autoApplyDeletions: 'yes' })).status).toBe(400);
  });

  it('receipts and deletions done automatically on unlock are logged with actor "automatic"', async () => {
    const leads = (await call(staff, 'GET', '/api/leads')).body.leads as any[];
    const target = leads.find((l) => l.status === 'SEALED')!;
    const o = await openLead(target, ownerKeys, []);
    if (!o.ok) throw new Error('should open');
    await call(staff, 'POST', `/api/leads/${target.id}/opened`, { status: 'OPEN', digest: o.digest, replyable: o.replyable });
    expect((await call(staff, 'POST', `/api/leads/${target.id}/receipt`, { ...signReceipt(o.lead, ownerKeys, clock), automatic: true })).status).toBe(200);

    // Staff's unlocked browser applies a waiting deletion request automatically.
    const pending = (await call(staff, 'GET', '/api/deletions/pending')).body;
    expect(pending.autoApplyDeletions).toBe(true);
    const d = pending.deletions[0];
    const od = await openDeletion(d, ownerKeys);
    if (!od.ok) throw new Error('should open');
    expect((await call(staff, 'POST', `/api/deletions/${d.id}/opened`, { status: 'OPEN', leadDigest: od.deletion.leadDigest })).status).toBe(403);
    expect((await call(staff, 'POST', `/api/deletions/${d.id}/opened`, { status: 'OPEN', leadDigest: od.deletion.leadDigest, automatic: true })).status).toBe(200);
    const done = await call(staff, 'POST', `/api/deletions/${d.id}/complete`, { automatic: true });
    expect(done.status).toBe(200);
    expect(done.body.deletion).toMatchObject({ status: 'COMPLETED', completedBy: 'automatic', mailbox: null, leadDigest: null });

    const log = (await call(compliance, 'GET', '/api/compliance/log')).body.entries as any[];
    expect(log.find((e) => e.action === 'DELETION_COMPLETED')).toMatchObject({ actor: 'automatic', subject: d.id, userId: staff.userId });
    expect(log.find((e) => e.action === 'RECEIPT_CONFIRMED')).toMatchObject({ actor: 'automatic', subject: target.id });
    expect(JSON.stringify(log)).not.toMatch(/mbx_|[0-9a-f]{64}/);
    expect((await call(staff, 'GET', '/api/compliance/log')).status).toBe(403);
  });

  it('with the settings off, automatic requests are refused and Staff no longer sees pending deletions', async () => {
    await call(owner, 'PATCH', '/api/partner/settings', { autoConfirmReceipts: false, autoApplyDeletions: false });
    const lead = ((await call(owner, 'GET', '/api/leads')).body.leads as any[]).find((l) => l.status === 'SEALED')!;
    const o = await openLead(lead, ownerKeys, []);
    if (!o.ok) throw new Error('should open');
    await call(owner, 'POST', `/api/leads/${lead.id}/opened`, { status: 'OPEN', digest: o.digest, replyable: o.replyable });
    expect((await call(owner, 'POST', `/api/leads/${lead.id}/receipt`, { ...signReceipt(o.lead, ownerKeys, clock), automatic: true })).body.error).toBe('AUTOMATIC_OFF');
    expect((await call(staff, 'GET', '/api/deletions/pending')).status).toBe(403);
    expect((await call(compliance, 'GET', '/api/deletions/pending')).status).toBe(200);
    const log = (await call(owner, 'GET', '/api/compliance/log')).body.entries as any[];
    expect(log.map((e) => e.action)).toEqual(expect.arrayContaining(['AUTO_RECEIPTS_OFF', 'AUTO_DELETIONS_OFF']));
    await call(owner, 'PATCH', '/api/partner/settings', { autoConfirmReceipts: true, autoApplyDeletions: true });
  });
});

describe('redemption codes', () => {
  let code: string;
  let replyId: string;
  let leadMailbox: string;
  let leadPayloadForDeletion: LeadPayload;

  async function openReplyableLead(summary: string) {
    const sealed = await sealedLeadFor(v1.leadKey, summary);
    queue(sealed.envelope);
    await call(owner, 'POST', '/api/relay/fetch');
    const lead = ((await call(owner, 'GET', '/api/leads')).body.leads as any[]).find((l) => l.mailbox === sealed.lead.replyTo)!;
    const o = await openLead(lead, ownerKeys, []);
    if (!o.ok) throw new Error('should open');
    await call(owner, 'POST', `/api/leads/${lead.id}/opened`, { status: 'OPEN', digest: o.digest, replyable: o.replyable });
    return { id: lead.id as string, lead: o.lead };
  }

  it('is registered with the offer; the API keeps only a hash and the text with {code}', async () => {
    const { id, lead } = await openReplyableLead('code test');
    leadMailbox = lead.replyTo;
    leadPayloadForDeletion = lead;
    code = newRedemptionCode('CL');
    const t = OFFER_TEMPLATES[0]!;
    const values = { business: 'Coffee Lab', expiry: '31 December 2026' };
    const title = fillOfferTemplate(t.title, values);
    const sealedBody = fillOfferTemplate(t.body, { ...values, code });
    const storedBody = fillOfferTemplate(t.body, values);
    const sealed = await sealReply(lead, { title, body: sealedBody, validUntil: '2026-12-31T23:59:59Z' }, ownerKeys, clock);
    const send = (body: string, redemption: unknown) => call(owner, 'POST', `/api/leads/${id}/replies`, { envelope: sealed.envelope, title, body, validUntil: '2026-12-31T23:59:59Z', redemption });

    expect((await send(sealedBody, { code })).body.error).toBe('CODE_PLACEHOLDER_MISSING');
    expect((await send(`${storedBody} ${code.toLowerCase()}`, { code })).body.error).toBe('CODE_IN_CLEAR');
    expect((await send(storedBody, { code: 'nope' })).body.error).toBe('INVALID_CODE');
    expect((await send(storedBody, { code, campaignId: 'no-such-campaign' })).body.error).toBe('UNKNOWN_CAMPAIGN');
    expect((await send(storedBody, { code, expiresAt: '2020-01-01T00:00:00Z' })).body.error).toBe('INVALID_EXPIRY');
    expect(relay.replies).toHaveLength(0);
    const ok = await send(storedBody, { code });
    expect(ok.status).toBe(200);
    expect(ok.body.reply.body).toContain(CODE_PLACEHOLDER);
    expect(ok.body.reply.redemption).toEqual({ expiresAt: Date.parse('2026-12-31T23:59:59Z'), redeemedAt: null });
    replyId = ok.body.reply.replyId;

    const bare = code.replace(/-/g, '');
    for (const f of readdirSync(dir).filter((n) => n.startsWith('portal.sqlite'))) {
      const bytes = readFileSync(join(dir, f));
      expect(bytes.includes(Buffer.from(code))).toBe(false);
      expect(bytes.includes(Buffer.from(bare))).toBe(false);
    }
  });

  it('check → VALID; redeem → REDEEMED, idempotent for the same person, ALREADY_USED for others', async () => {
    const typed = code.toLowerCase().replace(/-/g, ' ');
    const c = (await call(staff, 'POST', '/api/redemptions/check', { code: typed })).body;
    expect(c).toMatchObject({ status: 'VALID', offer: { title: 'A treat from Coffee Lab' }, redeemedAt: null });
    expect(JSON.stringify(c)).not.toMatch(/mbx_|summary/);
    expect((await call(compliance, 'POST', '/api/redemptions/check', { code })).status).toBe(403);

    const r1 = (await call(staff, 'POST', '/api/redemptions/redeem', { code })).body;
    expect(r1).toMatchObject({ status: 'REDEEMED', repeat: false, redeemedBy: 'staff', redeemedAt: clock });
    const r2 = (await call(staff, 'POST', '/api/redemptions/redeem', { code })).body;
    expect(r2).toMatchObject({ status: 'REDEEMED', repeat: true });
    expect((await call(owner, 'POST', '/api/redemptions/redeem', { code })).body).toMatchObject({ status: 'ALREADY_USED', redeemedBy: 'staff' });
    expect((await call(owner, 'POST', '/api/redemptions/check', { code })).body.status).toBe('ALREADY_USED');
  });

  it('stats count issued and redeemed per offer and per campaign', async () => {
    const s = (await call(owner, 'GET', '/api/offers/stats')).body;
    expect(s.totals).toEqual({ issued: 1, redeemed: 1 });
    expect(s.offers[0]).toMatchObject({ title: 'A treat from Coffee Lab', issued: 1, redeemed: 1, open: 0 });
    expect(s.campaigns[0]).toMatchObject({ campaignId: null, issued: 1, redeemed: 1 });
  });

  it('withdrawn and expired codes say so; a code registered after sending works too', async () => {
    const { id, lead } = await openReplyableLead('second code test');
    const later = newRedemptionCode('CL');
    const body = `Show code ${CODE_PLACEHOLDER} at the counter.`;
    const sealed = await sealReply(lead, { title: 'Ten percent off', body: body.replace(CODE_PLACEHOLDER, later), validUntil: null }, ownerKeys, clock);
    const sent = await call(owner, 'POST', `/api/leads/${id}/replies`, { envelope: sealed.envelope, title: 'Ten percent off', body, validUntil: null });
    expect(sent.status).toBe(200);
    expect((await call(owner, 'POST', '/api/redemptions', { replyId: sent.body.reply.replyId, code: later })).body).toEqual({ ok: true, expiresAt: clock + 366 * DAY });
    expect((await call(owner, 'POST', '/api/redemptions', { replyId: sent.body.reply.replyId, code: later })).body.error).toBe('ALREADY_REGISTERED');
    expect((await call(owner, 'POST', '/api/redemptions/check', { code: later })).body.status).toBe('VALID');
    clock += 367 * DAY;
    owner = await signIn('owner@coffeelab.example');
    staff = await signIn('staff@coffeelab.example');
    compliance = await signIn('compliance@coffeelab.example');
    expect((await call(owner, 'POST', '/api/redemptions/check', { code: later })).body.status).toBe('EXPIRED');
    expect((await call(owner, 'POST', '/api/redemptions/redeem', { code: later })).body.status).toBe('EXPIRED');
    clock -= 367 * DAY;
    owner = await signIn('owner@coffeelab.example');
    staff = await signIn('staff@coffeelab.example');
    compliance = await signIn('compliance@coffeelab.example');
    await call(owner, 'POST', `/api/replies/${sent.body.reply.replyId}/withdraw`);
    expect((await call(owner, 'POST', '/api/redemptions/check', { code: later })).body.status).toBe('WITHDRAWN');
  });

  it('a deletion request erases the link from the code to the customer; counts remain', async () => {
    queue(await sealedDeletionFor(v1.leadKey, leadPayloadForDeletion));
    await call(owner, 'POST', '/api/relay/fetch');
    const d = ((await call(owner, 'GET', '/api/deletions')).body.deletions as any[]).find((x) => x.mailbox === leadMailbox)!;
    const od = await openDeletion(d, ownerKeys);
    if (!od.ok) throw new Error('should open');
    await call(owner, 'POST', `/api/deletions/${d.id}/opened`, { status: 'OPEN', leadDigest: od.deletion.leadDigest });
    expect((await call(owner, 'POST', `/api/deletions/${d.id}/complete`, { copiesRemoved: true })).body.deletion.completedBy).toBe('user');
    expect((await call(owner, 'POST', '/api/redemptions/check', { code })).body.status).toBe('UNKNOWN');
    expect(raw.prepare('SELECT COUNT(*) AS n FROM redemptions WHERE reply_id = ?').get(replyId)).toEqual({ n: 0 });
    expect((await call(owner, 'GET', '/api/offers/stats')).body.totals).toEqual({ issued: 2, redeemed: 1 });
  });

  it('limits failed attempts per person and for the whole business', async () => {
    for (let i = 0; i < 5; i++) expect((await call(staff, 'POST', '/api/redemptions/check', { code: newRedemptionCode('CL') })).body.status).toBe('UNKNOWN');
    const blocked = await call(staff, 'POST', '/api/redemptions/redeem', { code: newRedemptionCode('CL') });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe('TOO_MANY_ATTEMPTS');
    expect(blocked.body.retryAfterSeconds).toBeGreaterThan(0);
    // The Owner has their own allowance, until the business-wide limit (8) is reached: 1 earlier
    // unknown code (after the deletion) + 5 from Staff + 2 more here.
    for (let i = 0; i < 2; i++) expect((await call(owner, 'POST', '/api/redemptions/check', { code: 'garbage' })).status).toBe(200);
    expect((await call(owner, 'POST', '/api/redemptions/check', { code: 'garbage' })).status).toBe(429);
    clock += 11 * 60_000;
    expect((await call(owner, 'POST', '/api/redemptions/check', { code: 'garbage' })).status).toBe(200);
  });
});

describe('replace inbox key: previous keys stay usable for the overlap', () => {
  let v2: ReturnType<typeof createPartnerKeys>;
  let oldLeadEnvelope: SealedEnvelope;

  it('rotation keeps version 1 wrapped; grants become NEEDS_UPDATE until re-sealed', async () => {
    oldLeadEnvelope = (await sealedLeadFor(v1.leadKey, 'sealed to v1 during the overlap')).envelope;
    v2 = createPartnerKeys();
    const ring = rotateKeyring(ownerKeys, v2, 2);
    const put = await call(owner, 'PUT', '/api/partner/keys', {
      leadKey: v2.leadKey,
      receiptKey: v2.receiptKey,
      wrappedKeys: await wrapPartnerKeys(v2, 'a brand new passphrase', ITER),
      previousWrapped: await wrapPreviousKeys(ring, 'a brand new passphrase', ITER),
    });
    expect(put.body).toMatchObject({ rotation: true, keyVersion: 2, partner: { keyVersion: 2, catalogStatus: 'CHANGE_REQUESTED', previousKeyVersions: [{ version: 1, retireAfter: null }] } });
    const team = (await call(owner, 'GET', '/api/team/access')).body;
    expect(team.requiredKeyVersions).toEqual([2, 1]);
    expect(team.members.find((m: any) => m.userId === staff.userId).status).toBe('NEEDS_UPDATE');
    const stale = await sealGrant(ownerKeys, { userId: staff.userId, accessPublicKey: team.members.find((m: any) => m.userId === staff.userId).accessKey.publicKey });
    expect((await call(owner, 'PUT', `/api/team/${staff.userId}/grant`, { grant: stale })).body.error).toBe('STALE_KEYS');
    const fresh = await sealGrant(ring, { userId: staff.userId, accessPublicKey: stale.accessKey });
    expect((await call(owner, 'PUT', `/api/team/${staff.userId}/grant`, { grant: fresh })).body.status).toBe('GRANTED');

    // One passphrase opens both versions, and the v1 lead still opens.
    const w = (await call(staff, 'GET', '/api/partner/keys/wrapped')).body as WrappedKeysResponse;
    expect(w.keyVersion).toBe(2);
    expect(w.previous?.map((p) => p.version)).toEqual([1]);
    const keys = (await unlockKeyring(PARTNER, w, 'a brand new passphrase'))!;
    expect(keys.unopenedPrevious).toEqual([]);
    const o = await openLead({ ...oldLeadEnvelope }, keys, []);
    expect(o.ok && o.lead.summary).toBe('sealed to v1 during the overlap');
    ownerKeys = keys;
  });

  it('the overlap starts when the catalog ships; after 30 days the old key is retired', async () => {
    expect((await call(owner, 'POST', '/api/dev/catalog-shipped')).status).toBe(200);
    expect((await call(owner, 'GET', '/api/partner')).body.partner.previousKeyVersions[0].retireAfter).toBe(clock + 30 * DAY);
    clock += 31 * DAY;
    owner = await signIn('owner@coffeelab.example');
    staff = await signIn('staff@coffeelab.example');
    const w = (await call(owner, 'GET', '/api/partner/keys/wrapped')).body;
    expect(w.previous).toEqual([]);
    expect((await call(owner, 'GET', '/api/team/access')).body.requiredKeyVersions).toEqual([2]);
    expect(raw.prepare('SELECT wrapped_keys, retired_at FROM key_versions WHERE version = 1').get()).toEqual({ wrapped_keys: null, retired_at: clock });
    // A retired version can't be re-wrapped; the failed request changes nothing.
    const before = (await call(owner, 'GET', '/api/partner/keys/wrapped')).body;
    const bad = await call(owner, 'PUT', '/api/partner/keys', { leadKey: v2.leadKey, receiptKey: v2.receiptKey, wrappedKeys: await wrapPartnerKeys(v2, 'another passphrase!', ITER), previousWrapped: [{ version: 1, wrappedKeys: before.wrappedKeys }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('UNKNOWN_KEY_VERSION');
    expect((await call(owner, 'GET', '/api/partner/keys/wrapped')).body.wrappedKeys).toEqual(before.wrappedKeys);
  });
});

describe('restore from the recovery file', () => {
  async function challenge(s: Session, leadKey: string) {
    return (await call(s, 'POST', '/api/partner/keys/restore/challenge', { leadKey })).body as any;
  }

  it('restores into an API that lost its keys, with proof of possession', async () => {
    const kitKeys = { partnerId: PARTNER, leadPrivateKey: ownerKeys.leadPrivateKey, receiptPrivateKey: ownerKeys.receiptPrivateKey };
    const w = (await call(owner, 'GET', '/api/partner/keys/wrapped')).body;
    const kit = recoveryKit(PARTNER, w.wrappedKeys, { leadKey: w.leadKey, receiptKey: w.receiptKey, keyVersion: w.keyVersion, previous: w.previous }, clock);
    raw.prepare('UPDATE partner SET lead_key = NULL, receipt_key = NULL, wrapped_keys = NULL').run();

    // Wrong keys can't answer the challenge; a forged answer is refused.
    const c1 = await challenge(owner, kit.leadKey);
    expect(await restoreProof(c1, { partnerId: PARTNER, ...createPartnerKeys() })).toBeNull();
    expect((await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c1.challengeId, kit, signature: btoaBytes(new Uint8Array(64)), leadProof: btoaBytes(new Uint8Array(32)) })).body.error).toBe('PROOF_FAILED');
    // A challenge is single-use.
    expect((await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c1.challengeId, kit, signature: 'x', leadProof: 'y' })).body.error).toBe('CHALLENGE_EXPIRED');
    expect((await call(staff, 'POST', '/api/partner/keys/restore/challenge', { leadKey: kit.leadKey })).status).toBe(403);
    expect((await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: 'x', kit: { ...kit, partnerId: 'someone-else' } })).body.error).toBe('WRONG_PARTNER');

    const c2 = await challenge(owner, kit.leadKey);
    const proof = (await restoreProof(c2, kitKeys))!;
    const r = await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c2.challengeId, kit, ...proof });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ restored: 'NEW', keyVersion: 2, partner: { hasKeys: true, leadKey: kit.leadKey } });
    const log = (await call(owner, 'GET', '/api/compliance/log')).body.entries as any[];
    expect(log[0]).toMatchObject({ action: 'KEYS_RESTORED', actor: 'user', subject: '2:NEW' });
  });

  it('over existing keys it needs a recent sign-in, and different keys need replaceCurrent', async () => {
    const w = (await call(owner, 'GET', '/api/partner/keys/wrapped')).body;
    const kit = recoveryKit(PARTNER, w.wrappedKeys, { leadKey: w.leadKey, receiptKey: w.receiptKey, keyVersion: w.keyVersion }, clock);
    const kitKeys = { partnerId: PARTNER, leadPrivateKey: ownerKeys.leadPrivateKey, receiptPrivateKey: ownerKeys.receiptPrivateKey };
    clock += 6 * 60_000;
    const c = await challenge(owner, kit.leadKey);
    expect((await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c.challengeId, kit, ...(await restoreProof(c, kitKeys))! })).body.error).toBe('REAUTHENTICATE');
    owner = await signIn('owner@coffeelab.example');
    const c2 = await challenge(owner, kit.leadKey);
    expect((await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c2.challengeId, kit, ...(await restoreProof(c2, kitKeys))! })).body.restored).toBe('SAME_KEYS');

    const other = createPartnerKeys();
    const otherKit = recoveryKit(PARTNER, await wrapPartnerKeys(other, PASS, ITER), other, clock);
    const otherKeys = { partnerId: PARTNER, leadPrivateKey: other.leadPrivateKey, receiptPrivateKey: other.receiptPrivateKey };
    const c3 = await challenge(owner, otherKit.leadKey);
    expect((await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c3.challengeId, kit: otherKit, ...(await restoreProof(c3, otherKeys))! })).body.error).toBe('KEYS_DIFFER');
    const c4 = await challenge(owner, otherKit.leadKey);
    const replaced = await call(owner, 'POST', '/api/partner/keys/restore', { challengeId: c4.challengeId, kit: otherKit, ...(await restoreProof(c4, otherKeys))!, replaceCurrent: true });
    expect(replaced.body).toMatchObject({ restored: 'REPLACED_CURRENT', keyVersion: 3, partner: { catalogStatus: 'CHANGE_REQUESTED', previousKeyVersions: [{ version: 2 }] } });
  });
});

describe('campaign timing', () => {
  it('exposes the next OX update date and when each campaign is expected to go live', async () => {
    expect((await call(owner, 'GET', '/api/partner')).body.nextOxUpdate).toEqual({ date: '2026-12-15', source: 'CONFIG' });
    const base = { version: 1, merchantId: PARTNER, synthetic: false, validUntil: '2027-12-01T00:00:00Z', rule: { all: [{ stateIn: ['LAPSED'] }, { daysSinceLastPurchase: { min: 30 } }] } };
    const soon = await call(owner, 'POST', '/api/campaigns', { campaign: { ...base, id: 'soon', validFrom: '2027-01-01T00:00:00Z' } });
    expect(soon.body.campaign.goesLive).toEqual({ expected: '2027-01-01', reason: 'SCHEDULED_START' });
    expect((await call(owner, 'POST', '/api/dev/next-update', { date: '2027-02-01' })).body.nextOxUpdate).toEqual({ date: '2027-02-01', source: 'DEV_OVERRIDE' });
    const list = (await call(owner, 'GET', '/api/campaigns')).body;
    expect(list.nextOxUpdate.date).toBe('2027-02-01');
    expect(list.campaigns.find((c: any) => c.id === 'soon').goesLive).toEqual({ expected: '2027-02-01', reason: 'NEXT_OX_UPDATE' });
    expect((await call(owner, 'GET', '/api/overview')).body.nextOxUpdate.date).toBe('2027-02-01');
    expect((await call(owner, 'POST', '/api/dev/next-update', { date: '2027-02-30' })).status).toBe(400);
    expect((await call(staff, 'POST', '/api/dev/next-update', { date: null })).status).toBe(403);
    expect((await call(owner, 'POST', '/api/dev/next-update', { date: null })).body.nextOxUpdate).toEqual({ date: '2026-12-15', source: 'CONFIG' });
  });
});
