import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { openDeletion, openLead, signReceipt, unlockPartnerKeys, type PartnerKeys, type WrappedKeys } from '@ox-portal/portal-core';
import type { LeadPayload } from '@ox-portal/shared';
import { api, errorMessage } from '../lib/api';
import { can, type Lead, type RejectReason, type Role } from '../lib/types';
import { useFeedback } from '../ui/feedback';
import { useData } from './data';

/**
 * The inbox key, held in this tab's memory only while unlocked (privacy-and-security §2). Unlocking
 * unwraps the passphrase-wrapped keys the API stores (decision B6); nothing secret is written to
 * storage. While unlocked, sealed leads and deletion requests are opened here and only the outcome
 * (digest, status, reason) goes back to the API. Decrypted summaries exist only in this state.
 */

export const IDLE_LOCK_MILLIS = 15 * 60_000;

export type Opened = { ok: true; lead: LeadPayload } | { ok: false; reason: RejectReason };

type Vault = {
  unlocked: boolean;
  keys: PartnerKeys | null;
  /** False if the passphrase is wrong. */
  unlock: (passphrase: string) => Promise<boolean>;
  /** Keys just made on this device (setup, rotation) unlock the inbox without asking again. */
  adopt: (keys: PartnerKeys) => void;
  lock: () => void;
  /** Decrypted leads by lead ID; empty while locked (FR-10). */
  opened: ReadonlyMap<string, Opened>;
  /** Campaign IDs a lead may name: this partner's submitted and catalog campaigns. */
  campaignIds: readonly string[];
  openSealedDeletions: () => Promise<void>;
  sign: (lead: Lead) => Promise<void>;
};

const VaultContext = createContext<Vault | null>(null);
export const useVault = () => {
  const v = useContext(VaultContext);
  if (!v) throw new Error('useVault outside VaultProvider');
  return v;
};

const wipe = (k: PartnerKeys) => {
  k.leadPrivateKey.fill(0);
  k.receiptPrivateKey.fill(0);
};

export function VaultProvider({ role, children }: { role: Role; children: ReactNode }) {
  const data = useData();
  const { toast } = useFeedback();
  const [keys, setKeys] = useState<PartnerKeys | null>(null);
  const keysRef = useRef<PartnerKeys | null>(null);
  const [opened, setOpened] = useState<Map<string, Opened>>(new Map());
  const inflight = useRef(new Set<string>());

  const use = useCallback((k: PartnerKeys | null) => {
    if (keysRef.current && keysRef.current !== k) wipe(keysRef.current);
    keysRef.current = k;
    setKeys(k);
    if (!k) setOpened(new Map());
  }, []);

  const lock = useCallback(() => use(null), [use]);
  useEffect(() => () => {
    if (keysRef.current) wipe(keysRef.current);
    keysRef.current = null;
  }, []);

  const unlock = useCallback(
    async (passphrase: string) => {
      const partner = data.partner;
      if (!partner) return false;
      const w = await api<{ wrappedKeys: WrappedKeys; leadKey: string; receiptKey: string }>('GET', '/api/partner/keys/wrapped');
      const k = await unlockPartnerKeys(partner.id, w.wrappedKeys, passphrase, { leadKey: w.leadKey, receiptKey: w.receiptKey });
      if (!k) return false;
      use(k);
      return true;
    },
    [data.partner, use],
  );

  // Auto-lock after 15 minutes without activity.
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    if (!keys) return;
    lastActivity.current = Date.now();
    let warned = false;
    const touch = () => {
      lastActivity.current = Date.now();
      warned = false;
    };
    const check = () => {
      const idle = Date.now() - lastActivity.current;
      // One minute's notice before locking, so nobody loses their place (WCAG 2.2.1). Any activity keeps it unlocked.
      if (keysRef.current && !warned && idle >= IDLE_LOCK_MILLIS - 60_000 && idle < IDLE_LOCK_MILLIS) {
        warned = true;
        toast('Your inbox locks in about a minute because there has been no activity. Move the mouse or press a key to keep it unlocked.', 'clock', 60_000);
      }
      if (keysRef.current && idle >= IDLE_LOCK_MILLIS) {
        use(null);
        toast('Inbox locked after 15 minutes without activity, to keep leads private. Unlock it to continue.', 'lock', 10_000);
      }
    };
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 15_000);
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
      document.removeEventListener('visibilitychange', check);
      clearInterval(timer);
    };
  }, [keys, use, toast]);

  const campaignIds = useMemo(() => (data.campaigns ?? []).filter((c) => c.status !== 'DRAFT' && c.status !== 'WITHDRAWN').map((c) => c.id), [data.campaigns]);
  const readsLeads = can.readLeads(role);
  const handlesDeletions = can.handleDeletions(role);
  const { leads, deletions, campaigns, partner, replaceLead, reload } = data;

  const sign = useCallback(
    async (lead: Lead) => {
      const k = keysRef.current;
      const o = opened.get(lead.id);
      if (!k || !o?.ok) throw new Error('Unlock the inbox to confirm receipts.');
      const r = await api<{ lead: Lead }>('POST', `/api/leads/${lead.id}/receipt`, signReceipt(o.lead, k, lead.fetchedAt));
      replaceLead(r.lead);
      void reload('overview');
    },
    [opened, replaceLead, reload],
  );

  // Open every lead this device hasn't opened yet. A first opening is reported to the API (FR-7):
  // only the digest and whether it can be replied to, or why it was rejected.
  useEffect(() => {
    if (!keys || !readsLeads || !leads || !campaigns) return;
    const pending = leads.filter((l) => l.status !== 'REJECTED' && !opened.has(l.id) && !inflight.current.has(l.id));
    if (!pending.length) return;
    for (const l of pending) inflight.current.add(l.id);
    void (async () => {
      let reported = false;
      try {
        for (const l of pending) {
          try {
            const result = await openLead(l, keys, campaignIds);
            if (keysRef.current !== keys) return; // locked meanwhile: discard
            if (l.status === 'SEALED') {
              const r = await api<{ lead: Lead }>(
                'POST',
                `/api/leads/${l.id}/opened`,
                result.ok ? { status: 'OPEN', digest: result.digest, replyable: result.replyable } : { status: 'REJECTED', reason: result.reason },
              );
              reported = true;
              if (keysRef.current !== keys) return;
              replaceLead(r.lead);
              if (r.lead.status === 'REJECTED') continue; // e.g. a duplicate: never shown
              if (result.ok && partner?.autoReceipt && !r.lead.receiptSignedAt) {
                const signed = await api<{ lead: Lead }>('POST', `/api/leads/${l.id}/receipt`, signReceipt(result.lead, keys, l.fetchedAt));
                replaceLead(signed.lead);
              }
            }
            setOpened((m) => new Map(m).set(l.id, result.ok ? { ok: true, lead: result.lead } : { ok: false, reason: result.reason }));
          } catch (e) {
            toast(`A lead couldn’t be opened: ${errorMessage(e)}`, 'alert');
          }
        }
      } finally {
        for (const l of pending) inflight.current.delete(l.id);
        if (reported) void reload('overview');
      }
    })();
  }, [keys, readsLeads, leads, campaigns, campaignIds, opened, partner?.autoReceipt, replaceLead, reload, toast]);

  // Forget decrypted copies of leads the API no longer holds (deleted, or removed by a deletion request).
  useEffect(() => {
    if (!leads) return;
    const ids = new Set(leads.map((l) => l.id));
    setOpened((m) => {
      const stale = [...m.keys()].filter((id) => !ids.has(id));
      if (!stale.length) return m;
      const next = new Map(m);
      for (const id of stale) next.delete(id);
      return next;
    });
  }, [leads]);

  const deletionRun = useRef<Promise<void> | null>(null);
  const openSealedDeletions = useCallback(async () => {
    const k = keysRef.current;
    if (!k || !handlesDeletions) return;
    if (deletionRun.current) return deletionRun.current;
    const run = (async () => {
      const list = (await api<{ deletions: { id: string; enc: string | null; ct: string | null; mailbox: string | null; status: string }[] }>('GET', '/api/deletions')).deletions;
      let changed = false;
      for (const d of list) {
        if (d.status !== 'SEALED' || !d.enc || !d.ct || !d.mailbox) continue;
        const result = await openDeletion({ enc: d.enc, ct: d.ct, mailbox: d.mailbox }, k);
        if (keysRef.current !== k) return;
        await api('POST', `/api/deletions/${d.id}/opened`, result.ok ? { status: 'OPEN', leadDigest: result.deletion.leadDigest } : { status: 'REJECTED' });
        changed = true;
      }
      if (changed) await reload('deletions', 'overview');
    })();
    deletionRun.current = run;
    try {
      await run;
    } finally {
      deletionRun.current = null;
    }
  }, [handlesDeletions, reload]);

  // Deletion requests are matched by digest as soon as the inbox is unlocked (FR-21).
  useEffect(() => {
    if (keys && deletions?.some((d) => d.status === 'SEALED')) openSealedDeletions().catch((e) => toast(`Deletion requests couldn’t be checked: ${errorMessage(e)}`, 'alert'));
  }, [keys, deletions, openSealedDeletions, toast]);

  const value = useMemo<Vault>(
    () => ({ unlocked: keys !== null, keys, unlock, adopt: use, lock, opened, campaignIds, openSealedDeletions, sign }),
    [keys, unlock, use, lock, opened, campaignIds, openSealedDeletions, sign],
  );
  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}
