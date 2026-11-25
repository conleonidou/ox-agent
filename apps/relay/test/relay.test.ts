import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { btoaBytes, mailboxId, replyId } from '@ox-portal/shared';
import { buildRelay, LEASE_MILLIS, RETENTION_MILLIS } from '../src/server';

const ADMIN = 'local-admin-token-for-tests';
const PARTNER = 'coffee-lab-nicosia';
const MBX = mailboxId(new Uint8Array(16).fill(3));
const envelope = (kind: 'lead' | 'deletion' | 'reply' = 'lead', extra: object = {}) => ({
  schema: 'sealed.v1',
  kind,
  partnerId: PARTNER,
  mailbox: MBX,
  enc: btoaBytes(new Uint8Array(32).fill(1)),
  ct: btoaBytes(new Uint8Array(48).fill(2)),
  sentAt: '2026-11-12T10:00:00Z',
  ...extra,
});

let clock = Date.UTC(2026, 10, 12);
let app: Awaited<ReturnType<typeof buildRelay>>;
let token: string;
const auth = () => ({ authorization: `Bearer ${token}` });

beforeEach(async () => {
  clock = Date.UTC(2026, 10, 12);
  app = await buildRelay({ dbPath: ':memory:', adminToken: ADMIN, now: () => clock, rateLimitPerMinute: 10_000 });
  const r = await app.inject({ method: 'POST', url: '/v1/admin/partners', headers: { 'x-relay-admin': ADMIN }, payload: { id: PARTNER } });
  token = r.json().token;
});
afterEach(async () => app.close());

describe('relay', () => {
  it('refuses registration without the admin token', async () => {
    const r = await app.inject({ method: 'POST', url: '/v1/admin/partners', headers: { 'x-relay-admin': 'nope' }, payload: { id: 'x' } });
    expect(r.statusCode).toBe(403);
  });

  it('stores a sealed lead, leases it on fetch and deletes it on acknowledgement', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/envelopes', payload: envelope() })).statusCode).toBe(202);
    const first = (await app.inject({ method: 'GET', url: '/v1/inbox', headers: auth() })).json();
    expect(first.items).toHaveLength(1);
    expect(first.items[0].envelope.ct).toBe(envelope().ct);
    // Leased: not offered again straight away, but offered again after the lease if never acknowledged.
    expect((await app.inject({ method: 'GET', url: '/v1/inbox', headers: auth() })).json().items).toHaveLength(0);
    clock += LEASE_MILLIS + 1;
    const again = (await app.inject({ method: 'GET', url: '/v1/inbox', headers: auth() })).json();
    expect(again.items).toHaveLength(1);
    const ack = await app.inject({ method: 'POST', url: '/v1/inbox/ack', headers: auth(), payload: { ids: [again.items[0].id] } });
    expect(ack.json()).toEqual({ deleted: 1 });
    clock += LEASE_MILLIS + 1;
    expect((await app.inject({ method: 'GET', url: '/v1/inbox', headers: auth() })).json().items).toHaveLength(0);
  });

  it('rejects envelopes with extra fields, unknown partners or replies from phones', async () => {
    expect((await app.inject({ method: 'POST', url: '/v1/envelopes', payload: { ...envelope(), name: 'Alice' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/envelopes', payload: { ...envelope(), partnerId: 'unknown-partner' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/v1/envelopes', payload: envelope('reply', { replyId: replyId(new Uint8Array(16)) }) })).statusCode).toBe(400);
  });

  it('requires the partner token for the inbox', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/inbox' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/v1/inbox', headers: { authorization: 'Bearer wrong' } })).statusCode).toBe(401);
  });

  it('delivers receipts and replies to the mailbox, and lets the partner withdraw a reply', async () => {
    const receipt = { receipt: { schema: 'receipt.v1', partnerId: PARTNER, leadDigest: 'a'.repeat(64), replyTo: MBX, receivedAt: '2026-11-12T10:01:00Z' }, signature: 'c2ln' };
    expect((await app.inject({ method: 'POST', url: `/v1/mailboxes/${MBX}/receipts`, headers: auth(), payload: receipt })).statusCode).toBe(201);
    const rid = replyId(new Uint8Array(16).fill(9));
    expect((await app.inject({ method: 'POST', url: `/v1/mailboxes/${MBX}/replies`, headers: auth(), payload: envelope('reply', { replyId: rid }) })).statusCode).toBe(201);
    let box = (await app.inject({ method: 'GET', url: `/v1/mailboxes/${MBX}` })).json();
    expect(box.receipts).toHaveLength(1);
    expect(box.replies).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `/v1/mailboxes/${MBX}/replies/${rid}`, headers: auth() })).json()).toEqual({ withdrawn: true });
    box = (await app.inject({ method: 'GET', url: `/v1/mailboxes/${MBX}` })).json();
    expect(box.replies).toHaveLength(0);
  });

  it('forgets everything after 30 days', async () => {
    await app.inject({ method: 'POST', url: '/v1/envelopes', payload: envelope() });
    clock += RETENTION_MILLIS + 1;
    expect((await app.inject({ method: 'GET', url: '/v1/inbox', headers: auth() })).json().items).toHaveLength(0);
  });
});
