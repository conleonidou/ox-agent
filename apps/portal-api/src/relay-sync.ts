import { randomBytes } from 'node:crypto';
import { base64Url, parseEnvelope } from '@ox-portal/shared';
import { getPartner, setSetting, transaction } from './common';
import type { Db } from './db';
import type { RelayClient } from './relay-client';

/** Deletion requests are due one month after they arrive. Placeholder pending legal review (Q10). */
export const DELETION_DUE_MILLIS = 30 * 86_400_000;

export type FetchResult = { leads: number; deletions: number; dropped: number };
export type RelayErrorCode = 'RELAY_NOT_CONNECTED' | 'RELAY_UNAVAILABLE' | 'RELAY_ACK_FAILED';

export class RelaySyncError extends Error {
  constructor(
    readonly code: RelayErrorCode,
    readonly partial?: FetchResult,
  ) {
    super(code);
  }
}

export type LastRelayCheck = { at: number; ok: boolean; error: RelayErrorCode | null };

/**
 * Pulls waiting envelopes from the relay and stores them (FR-7). Used by the background poller
 * ("push instead of pull", decision B10 item 2) and by POST /api/relay/fetch. Ciphertext is stored
 * before the relay is told to delete it (B8 lease/ack), so a crash means re-delivery, never loss.
 * Concurrent calls share one run.
 */
export function createRelaySync(db: Db, relay: RelayClient, now: () => number) {
  let running: Promise<FetchResult> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;

  function record(ok: boolean, error: RelayErrorCode | null) {
    if (stopped) return;
    const check: LastRelayCheck = { at: now(), ok, error };
    setSetting(db, 'relay_last_check', JSON.stringify(check));
  }

  async function once(): Promise<FetchResult> {
    const p = getPartner(db);
    if (!p?.relay_token) throw new RelaySyncError('RELAY_NOT_CONNECTED');
    let items: { id: string; envelope: unknown }[];
    try {
      items = await relay.fetchInbox();
    } catch {
      record(false, 'RELAY_UNAVAILABLE');
      throw new RelaySyncError('RELAY_UNAVAILABLE');
    }
    if (stopped) throw new RelaySyncError('RELAY_UNAVAILABLE');
    const result: FetchResult = { leads: 0, deletions: 0, dropped: 0 };
    const t = now();
    transaction(db, () => {
      for (const item of items) {
        const env = parseEnvelope(item.envelope);
        if (env === null || env.partnerId !== p.id || env.kind === 'reply') {
          result.dropped++;
          continue;
        }
        const id = base64Url(randomBytes(16));
        if (env.kind === 'lead') {
          db.prepare('INSERT INTO leads (id, mailbox, enc, ct, sent_at, fetched_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, env.mailbox, env.enc, env.ct, env.sentAt, t);
          result.leads++;
        } else {
          db.prepare('INSERT INTO deletions (id, enc, ct, mailbox, received_at, due_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, env.enc, env.ct, env.mailbox, t, t + DELETION_DUE_MILLIS);
          result.deletions++;
        }
      }
    });
    // Acknowledge only after everything is stored (committed above).
    try {
      await relay.ack(items.map((i) => i.id));
    } catch {
      record(false, 'RELAY_ACK_FAILED');
      throw new RelaySyncError('RELAY_ACK_FAILED', result);
    }
    record(true, null);
    return result;
  }

  function run(): Promise<FetchResult> {
    if (!running) running = once().finally(() => (running = null));
    return running;
  }

  /** Runs now and then every `seconds` (0 = off). Errors are recorded, not thrown. */
  function start(seconds: number) {
    if (!(seconds > 0) || timer) return;
    const tick = () => {
      if (!stopped && getPartner(db)?.relay_token) run().catch(() => undefined);
    };
    tick();
    timer = setInterval(tick, seconds * 1000);
    timer.unref?.();
  }

  /** Stops the poller and waits for a run in progress, so the database can be closed safely. */
  async function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    await running?.catch(() => undefined);
  }

  return { run, start, stop };
}

export type RelaySync = ReturnType<typeof createRelaySync>;
