import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  createAccessKey,
  openDeletion,
  openGrant,
  openLead,
  sealGrant,
  signReceipt,
  unlockKeyring,
  unwrapAccessKey,
  wrapAccessKey,
  type PartnerKeys,
  type WrappedKeysResponse,
} from '@ox-portal/portal-core';
import type { LeadPayload } from '@ox-portal/shared';
import { api, errorMessage } from '../lib/api';
import { storedLockMinutes, saveLockMinutes, lockLabel, type LockMinutes } from '../lib/device';
import { plural } from '../lib/format';
import { passkeysAvailable, prfFromPasskey, type PasskeyPrf } from '../lib/passkey';
import { can, type AccessKeyView, type AccessStatus, type Lead, type MyGrant, type RejectReason, type Role, type TeamAccess } from '../lib/types';
import { useFeedback } from '../ui/feedback';
import { useData } from './data';
import { useSession, useUser } from './session';

/**
 * The inbox: the business's private keys, held in this tab's memory only while unlocked
 * (privacy-and-security §2). Nothing secret is written to storage.
 *
 * One sign-in (redesign item 1): a person's passkey unlocks their own access key, which opens the
 * "grant" an Owner's browser sealed for them. The backup password (the shared passphrase) stays as a
 * fallback. While unlocked, customers' requests and deletion requests are opened here, and only
 * outcomes (digest, status) go back to the API. Receipts and deletion requests are handled
 * automatically when the business has those settings on (redesign item 6).
 */

export type Opened = { ok: true; lead: LeadPayload } | { ok: false; reason: RejectReason };
export type UnlockResult = 'OK' | 'CANCELLED' | 'NO_PASSKEY' | 'NO_PRF' | 'WAITING' | 'FAILED';

type AccessInfo = { accessKey: AccessKeyView; prfSalt: string; status: AccessStatus; grantedAt: number | null };

type Vault = {
  unlocked: boolean;
  keys: PartnerKeys | null;
  /** This person's passkey unlock state; null until loaded. */
  access: AccessInfo | null;
  /** True when this person can try "Unlock with passkey" in this browser. */
  canUsePasskey: boolean;
  unlockWithPassphrase: (passphrase: string) => Promise<boolean>;
  unlockWithPasskey: () => Promise<UnlockResult>;
  /** Turns on passkey unlock for someone who signed in another way first (asks the passkey once). */
  setUpPasskeyUnlock: () => Promise<UnlockResult>;
  refreshAccess: () => Promise<AccessInfo | null>;
  /** Keys just made or restored in this browser unlock the inbox without asking again. */
  adopt: (keys: PartnerKeys) => void;
  lock: () => void;
  opened: ReadonlyMap<string, Opened>;
  campaignIds: readonly string[];
  sign: (lead: Lead) => Promise<void>;
  /** Owner: seals the inbox keys to a team member's access key ("Give access"). */
  grantAccess: (userId: string, accessPublicKey: string) => Promise<void>;
  openSealedDeletions: () => Promise<void>;
  /** Deletion requests applied automatically in this session, for the calm notice on Home. */
  autoForgotten: number;
  dismissAutoForgotten: () => void;
  lockMinutes: LockMinutes;
  setLockMinutes: (n: LockMinutes) => void;
};

const VaultContext = createContext<Vault | null>(null);
export const useVault = () => {
  const v = useContext(VaultContext);
  if (!v) throw new Error('useVault outside VaultProvider');
  return v;
};

const buffers = (k: PartnerKeys) => [k.leadPrivateKey, k.receiptPrivateKey, ...(k.previous ?? []).flatMap((p) => [p.leadPrivateKey, p.receiptPrivateKey])];

/**
 * Zeroes a keyring that is no longer used. A keyring that replaces it may reuse some of the same
 * buffers (after "Replace inbox key", the old current key becomes the new ring's previous key), so
 * those are kept.
 */
const wipe = (k: PartnerKeys, keep?: PartnerKeys | null) => {
  const kept = new Set(keep ? buffers(keep) : []);
  for (const b of buffers(k)) if (!kept.has(b)) b.fill(0);
};

type PendingDeletion = { id: string; enc: string | null; ct: string | null; mailbox: string | null; status: string };

export function VaultProvider({ role, children }: { role: Role; children: ReactNode }) {
  const data = useData();
  const session = useSession();
  const user = useUser();
  const { toast } = useFeedback();
  const [keys, setKeys] = useState<PartnerKeys | null>(null);
  const keysRef = useRef<PartnerKeys | null>(null);
  const [opened, setOpened] = useState<Map<string, Opened>>(new Map());
  const [access, setAccess] = useState<AccessInfo | null>(null);
  const [autoForgotten, setAutoForgotten] = useState(0);
  const [lockMinutes, setLockMinutesState] = useState<LockMinutes>(storedLockMinutes);
  const inflight = useRef(new Set<string>());
  const signing = useRef(new Set<string>());
  const { partner, leads, deletions, campaigns, replaceLead, reload, tick } = data;

  const use = useCallback((k: PartnerKeys | null) => {
    if (keysRef.current && keysRef.current !== k) wipe(keysRef.current, k);
    keysRef.current = k;
    setKeys(k);
    if (!k) setOpened(new Map());
  }, []);
  const lock = useCallback(() => use(null), [use]);
  useEffect(
    () => () => {
      if (keysRef.current) wipe(keysRef.current);
      keysRef.current = null;
    },
    [],
  );

  // ---- Access (passkey unlock) ------------------------------------------------------------------

  const refreshAccess = useCallback(async () => {
    try {
      const [k, g] = await Promise.all([api<{ accessKey: AccessKeyView; prfSalt: string }>('GET', '/api/me/access-key'), api<MyGrant>('GET', '/api/me/grant')]);
      const info: AccessInfo = { accessKey: k.accessKey, prfSalt: k.prfSalt, status: g.status, grantedAt: g.grantedAt };
      setAccess(info);
      return info;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => {
    void refreshAccess();
  }, [refreshAccess]);

  /** Opens the inbox with a passkey's PRF output: unwrap my access key, then open my grant. */
  const openWithPrf = useCallback(
    async (p: PasskeyPrf, info: AccessInfo): Promise<UnlockResult> => {
      const p0 = partner;
      if (!p0?.leadKey || !p0.receiptKey || !info.accessKey) return 'FAILED';
      let prf = p;
      const wrap = info.accessKey.wraps.find((w) => w.credentialId === prf.credentialId);
      if (!wrap) return 'NO_PASSKEY';
      if (wrap.prfSalt !== info.prfSalt || prf.prfOutput.length === 0) {
        // This wrap was made with another salt: ask the same passkey for that salt (locally).
        const again = await prfFromPasskey([wrap.credentialId], wrap.prfSalt);
        if (!again) return 'NO_PRF';
        prf = again;
      }
      const priv = await unwrapAccessKey(wrap.wrapped, prf.prfOutput, info.accessKey.publicKey);
      if (prf !== p) prf.prfOutput.fill(0);
      if (!priv) return 'FAILED';
      try {
        const g = await api<MyGrant>('GET', '/api/me/grant');
        if (!g.grant || g.status === 'WAITING') return 'WAITING';
        const k = await openGrant(g.grant, priv, { partnerId: p0.id, userId: user.id, published: { leadKey: p0.leadKey, receiptKey: p0.receiptKey } });
        if (!k) return 'WAITING';
        use(k);
        return 'OK';
      } finally {
        priv.fill(0);
      }
    },
    [partner, user.id, use],
  );

  /** First passkey sign-in: make my access key in this browser and store it wrapped (contract §3.3 A). */
  const createAccess = useCallback(
    async (p: PasskeyPrf, info: AccessInfo): Promise<UnlockResult> => {
      let prf = p;
      if (prf.prfOutput.length === 0) {
        const again = await prfFromPasskey([prf.credentialId], info.prfSalt);
        if (!again) return 'NO_PRF';
        prf = again;
      }
      const a = createAccessKey();
      try {
        const wrapped = await wrapAccessKey(a.privateKey, prf.prfOutput);
        await api('PUT', '/api/me/access-key', { publicKey: a.publicKey, credentialId: prf.credentialId, prfSalt: info.prfSalt, wrapped });
      } finally {
        a.privateKey.fill(0);
        if (prf !== p) prf.prfOutput.fill(0);
      }
      await refreshAccess();
      return 'WAITING';
    },
    [refreshAccess],
  );

  // One sign-in: the PRF output from a passkey sign-in unlocks the inbox once the business is loaded.
  const prfTaken = useRef(false);
  const { takePasskeyPrf } = session;
  useEffect(() => {
    if (prfTaken.current || !data.partnerLoaded) return;
    const p = takePasskeyPrf();
    if (!p) return;
    prfTaken.current = true;
    void (async () => {
      try {
        const info = await refreshAccess();
        if (!info) return;
        if (!info.accessKey) await createAccess(p, info);
        else if (partner?.hasKeys) {
          const r = await openWithPrf(p, info);
          if (r === 'OK') toast('Signed in. Your inbox is unlocked.', 'unlock');
        }
      } catch (e) {
        toast(`Passkey unlock isn’t available right now: ${errorMessage(e)} You can still unlock with the backup password.`, 'alert', 10_000);
      } finally {
        p.prfOutput.fill(0);
      }
    })();
  }, [data.partnerLoaded, partner?.hasKeys, takePasskeyPrf, refreshAccess, createAccess, openWithPrf, toast]);

  const unlockWithPasskey = useCallback(async (): Promise<UnlockResult> => {
    const info = (await refreshAccess()) ?? access;
    const wraps = info?.accessKey?.wraps ?? [];
    if (!info || !wraps.length) return 'NO_PASSKEY';
    let p: PasskeyPrf | null;
    try {
      p = await prfFromPasskey(
        wraps.map((w) => w.credentialId),
        wraps[0]!.prfSalt,
      );
    } catch (e) {
      if (e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return 'CANCELLED';
      throw e;
    }
    if (!p) return 'NO_PRF';
    try {
      return await openWithPrf(p, { ...info, prfSalt: wraps.find((w) => w.credentialId === p!.credentialId)?.prfSalt ?? info.prfSalt });
    } finally {
      p.prfOutput.fill(0);
    }
  }, [access, refreshAccess, openWithPrf]);

  const setUpPasskeyUnlock = useCallback(async (): Promise<UnlockResult> => {
    const info = (await refreshAccess()) ?? access;
    if (!info) return 'FAILED';
    let p: PasskeyPrf | null;
    try {
      // No allowCredentials: the person picks their passkey; its ID tells the API which one it is.
      p = await prfFromPasskey([], info.prfSalt);
    } catch (e) {
      if (e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'AbortError')) return 'CANCELLED';
      throw e;
    }
    if (!p) return 'NO_PRF';
    try {
      if (info.accessKey?.wraps.some((w) => w.credentialId === p!.credentialId)) return keysRef.current ? 'OK' : openWithPrf(p, info);
      return await createAccess(p, { ...info, accessKey: null });
    } finally {
      p.prfOutput.fill(0);
    }
  }, [access, refreshAccess, openWithPrf, createAccess]);

  const unlockWithPassphrase = useCallback(
    async (passphrase: string) => {
      if (!partner) return false;
      const w = await api<WrappedKeysResponse>('GET', '/api/partner/keys/wrapped');
      const k = await unlockKeyring(partner.id, w, passphrase);
      if (!k) return false;
      use(k);
      return true;
    },
    [partner, use],
  );

  const grantAccess = useCallback(async (userId: string, accessPublicKey: string) => {
    const k = keysRef.current;
    if (!k) throw new Error('Unlock the inbox first.');
    const grant = await sealGrant(k, { userId, accessPublicKey });
    await api('PUT', `/api/team/${encodeURIComponent(userId)}/grant`, { grant });
  }, []);

  // After every unlock, an Owner's browser keeps access up to date: their own (right after setup or
  // a passphrase unlock) and anyone whose access predates a key change (contract §3.3 D).
  useEffect(() => {
    if (!keys || !can.manage(role)) return;
    void (async () => {
      try {
        const team = await api<TeamAccess>('GET', '/api/team/access');
        let changed = false;
        for (const m of team.members) {
          if (!m.accessKey || keysRef.current !== keys) continue;
          const self = m.userId === user.id;
          if (m.status === 'NEEDS_UPDATE' || (self && m.status === 'WAITING')) {
            await grantAccess(m.userId, m.accessKey.publicKey);
            changed = true;
          }
        }
        if (changed) await refreshAccess();
      } catch {
        // Not fatal: the Team page shows who still needs access.
      }
    })();
  }, [keys, role, user.id, grantAccess, refreshAccess]);

  // Someone waiting for access learns when it arrives.
  const lastStatus = useRef<AccessStatus | null>(null);
  useEffect(() => {
    if (!access?.accessKey || keysRef.current) return;
    if (access.status === 'GRANTED' || access.status === 'NEEDS_UPDATE') return;
    void refreshAccess();
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = access?.status ?? null;
    if (before === 'WAITING' && access?.status === 'GRANTED' && !keysRef.current) toast('You’ve been given access. Unlock with your passkey to see customers.', 'unlock', 10_000);
  }, [access?.status, toast]);

  // ---- Auto-lock ("Lock when I step away"), with a warning a minute before (WCAG 2.2.1) ----------

  const setLockMinutes = useCallback((n: LockMinutes) => {
    saveLockMinutes(n);
    setLockMinutesState(n);
  }, []);
  const lastActivity = useRef(Date.now());
  useEffect(() => {
    if (!keys) return;
    const limit = lockMinutes * 60_000;
    lastActivity.current = Date.now();
    let warned = false;
    const touch = () => {
      lastActivity.current = Date.now();
      warned = false;
    };
    const check = () => {
      const idle = Date.now() - lastActivity.current;
      if (keysRef.current && !warned && idle >= limit - 60_000 && idle < limit) {
        warned = true;
        toast('Your inbox locks in about a minute because nobody has used the portal. Tap or press a key to keep it open.', 'clock', 60_000);
      }
      if (keysRef.current && idle >= limit) {
        use(null);
        toast(`Inbox locked after ${lockLabel(lockMinutes)} without use, to keep customers’ messages private. Unlock it to continue.`, 'lock', 10_000);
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
  }, [keys, use, toast, lockMinutes]);

  // ---- Opening customers' requests -------------------------------------------------------------

  const campaignIds = useMemo(() => (campaigns ?? []).filter((c) => c.status !== 'DRAFT' && c.status !== 'WITHDRAWN').map((c) => c.id), [campaigns]);
  const readsLeads = can.readLeads(role);
  const handlesDeletions = can.handleDeletions(role);
  const autoReceipts = partner?.autoConfirmReceipts ?? partner?.autoReceipt ?? false;
  const autoDeletions = partner?.autoApplyDeletions ?? false;

  const sign = useCallback(
    async (lead: Lead) => {
      const k = keysRef.current;
      const o = opened.get(lead.id);
      if (!k || !o?.ok) throw new Error('Unlock the inbox to confirm.');
      const r = await api<{ lead: Lead }>('POST', `/api/leads/${lead.id}/receipt`, signReceipt(o.lead, k, lead.fetchedAt));
      replaceLead(r.lead);
      void reload('overview');
    },
    [opened, replaceLead, reload],
  );

  // Open every request this browser hasn't opened yet; report only the digest (or why it was refused).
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
            }
            setOpened((m) => new Map(m).set(l.id, result.ok ? { ok: true, lead: result.lead } : { ok: false, reason: result.reason }));
          } catch (e) {
            toast(`A customer’s message couldn’t be opened: ${errorMessage(e)}`, 'alert');
          }
        }
      } finally {
        for (const l of pending) inflight.current.delete(l.id);
        if (reported) void reload('overview');
      }
    })();
  }, [keys, readsLeads, leads, campaigns, campaignIds, opened, replaceLead, reload, toast]);

  // Automatic receipts: the customer's app shows "Received by …" as soon as any unlocked browser has it.
  useEffect(() => {
    if (!keys || !readsLeads || !autoReceipts || !leads) return;
    const todo = leads.filter((l) => l.status === 'OPEN' && !l.receiptSignedAt && opened.get(l.id)?.ok && !signing.current.has(l.id));
    if (!todo.length) return;
    for (const l of todo) signing.current.add(l.id);
    void (async () => {
      let n = 0;
      try {
        for (const l of todo) {
          const o = opened.get(l.id);
          if (!o?.ok || keysRef.current !== keys) return;
          try {
            const r = await api<{ lead: Lead }>('POST', `/api/leads/${l.id}/receipt`, { ...signReceipt(o.lead, keys, l.fetchedAt), automatic: true });
            replaceLead(r.lead);
            n++;
          } catch {
            // Switched off meanwhile, or the request went away: nothing to do.
          }
        }
      } finally {
        for (const l of todo) signing.current.delete(l.id);
        if (n) void reload('overview');
      }
    })();
  }, [keys, readsLeads, autoReceipts, leads, opened, replaceLead, reload]);

  // Forget opened copies of requests the API no longer holds (deleted, or erased on request).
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

  // ---- Deletion requests ------------------------------------------------------------------------

  const deletionRun = useRef<Promise<void> | null>(null);

  /** Automatic deletions (contract §7): open, match and complete every pending request. */
  const applyDeletions = useCallback(async () => {
    const k = keysRef.current;
    if (!k || deletionRun.current) return;
    const run = (async () => {
      const r = await api<{ autoApplyDeletions: boolean; deletions: PendingDeletion[] }>('GET', '/api/deletions/pending');
      if (!r.autoApplyDeletions) {
        // The setting changed in another browser: follow the server, and let a person confirm.
        deletionRun.current = null;
        await reload('partner');
        if (handlesDeletions) await openSealedDeletionsRef.current?.();
        return;
      }
      if (!r.deletions.length) return;
      let done = 0;
      for (const d of r.deletions) {
        let status = d.status;
        if (status === 'SEALED') {
          if (!d.enc || !d.ct || !d.mailbox) continue;
          const result = await openDeletion({ enc: d.enc, ct: d.ct, mailbox: d.mailbox }, k);
          if (keysRef.current !== k) return;
          await api('POST', `/api/deletions/${d.id}/opened`, result.ok ? { status: 'OPEN', leadDigest: result.deletion.leadDigest, automatic: true } : { status: 'REJECTED', automatic: true });
          if (!result.ok) continue;
          status = 'OPEN';
        }
        if (status === 'OPEN') {
          await api('POST', `/api/deletions/${d.id}/complete`, { automatic: true });
          done++;
        }
      }
      if (done) {
        setAutoForgotten((n) => n + done);
        await reload('deletions', 'leads', 'replies', 'overview', 'stats');
      }
    })();
    deletionRun.current = run;
    try {
      await run;
    } catch (e) {
      toast(`Deletion requests couldn’t be handled automatically: ${errorMessage(e)}`, 'alert');
    } finally {
      deletionRun.current = null;
    }
  }, [reload, toast, handlesDeletions]);

  /** Manual mode (automatic handling off): open sealed requests so a person can confirm them. */
  const openSealedDeletions = useCallback(async () => {
    const k = keysRef.current;
    if (!k || !handlesDeletions) return;
    if (deletionRun.current) return deletionRun.current;
    const run = (async () => {
      const list = (await api<{ deletions: PendingDeletion[] }>('GET', '/api/deletions')).deletions;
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

  const openSealedDeletionsRef = useRef(openSealedDeletions);
  openSealedDeletionsRef.current = openSealedDeletions;

  // On unlock and whenever a request arrives: apply automatically, or open them for a person to confirm.
  const pendingDeletions = (deletions ?? []).some((d) => d.status === 'SEALED' || (autoDeletions && d.status === 'OPEN'));
  useEffect(() => {
    if (!keys) return;
    if (autoDeletions && (role === 'STAFF' || pendingDeletions)) void applyDeletions();
    else if (!autoDeletions && handlesDeletions && pendingDeletions) openSealedDeletions().catch((e) => toast(`Deletion requests couldn’t be checked: ${errorMessage(e)}`, 'alert'));
    // Staff can't list deletion requests, so their browser looks for pending ones on every poll.
  }, [keys, autoDeletions, pendingDeletions, role === 'STAFF' ? tick : 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const canUsePasskey = passkeysAvailable() && !!access?.accessKey?.wraps.length && (access.status === 'GRANTED' || access.status === 'NEEDS_UPDATE');

  const value = useMemo<Vault>(
    () => ({
      unlocked: keys !== null,
      keys,
      access,
      canUsePasskey,
      unlockWithPassphrase,
      unlockWithPasskey,
      setUpPasskeyUnlock,
      refreshAccess,
      adopt: use,
      lock,
      opened,
      campaignIds,
      sign,
      grantAccess,
      openSealedDeletions,
      autoForgotten,
      dismissAutoForgotten: () => setAutoForgotten(0),
      lockMinutes,
      setLockMinutes,
    }),
    [keys, access, canUsePasskey, unlockWithPassphrase, unlockWithPasskey, setUpPasskeyUnlock, refreshAccess, use, lock, opened, campaignIds, sign, grantAccess, openSealedDeletions, autoForgotten, lockMinutes, setLockMinutes],
  );
  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

export const forgottenText = (n: number) => `${plural(n, 'customer')} asked to be forgotten. Their details were deleted automatically.`;
