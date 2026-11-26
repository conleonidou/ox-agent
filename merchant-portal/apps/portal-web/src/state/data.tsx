import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, errorMessage } from '../lib/api';
import { notificationsOn } from '../lib/device';
import { plural } from '../lib/format';
import { can, type Campaign, type Deletion, type FetchResult, type Lead, type NextOxUpdate, type OfferStats, type Overview, type Partner, type RelayCheck, type Reply, type Role, type Updates } from '../lib/types';

/**
 * What the portal API holds for this business: ciphertext, statuses and counts. Decrypted content
 * never enters this store; it lives in the vault (state/vault.tsx) and only while unlocked.
 *
 * Push, not pull (redesign item 2): the API fetches from OX by itself; this store asks it every
 * 25 seconds what changed (counts only) and refreshes the lists when something did, so new
 * customers simply appear. Browser notifications, when the person turned them on, show counts only.
 */

export type DataKey = 'partner' | 'overview' | 'leads' | 'replies' | 'campaigns' | 'deletions' | 'stats';

export const POLL_MILLIS = 25_000;

type Data = {
  partner: Partner | null;
  partnerLoaded: boolean;
  overview: Overview | null;
  leads: Lead[] | null;
  replies: Reply[] | null;
  campaigns: Campaign[] | null;
  deletions: Deletion[] | null;
  stats: OfferStats | null;
  nextOxUpdate: NextOxUpdate;
  errors: Partial<Record<DataKey, string>>;
  /** The API's last check with OX (its own background fetch), and when this browser last asked. */
  relayCheck: RelayCheck;
  checkedAt: number | null;
  /** Increments after every poll, so pages can refresh what they load themselves (team access, grants). */
  tick: number;
  reload: (...keys: DataKey[]) => Promise<void>;
  setPartner: (p: Partner) => void;
  replaceLead: (l: Lead) => void;
  /** "Check now": asks the API to fetch from OX straight away. */
  checkNow: () => Promise<FetchResult>;
};

const DataContext = createContext<Data | null>(null);
export const useData = () => {
  const d = useContext(DataContext);
  if (!d) throw new Error('useData outside DataProvider');
  return d;
};

export function allowedKeys(role: Role): DataKey[] {
  const keys: DataKey[] = ['partner', 'overview'];
  if (can.readLeads(role)) keys.push('leads', 'replies', 'campaigns', 'stats');
  if (can.handleDeletions(role)) keys.push('deletions');
  return keys;
}

export function DataProvider({ role, children }: { role: Role; children: ReactNode }) {
  const [partner, setPartner] = useState<Partner | null>(null);
  const [partnerLoaded, setPartnerLoaded] = useState(false);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [replies, setReplies] = useState<Reply[] | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [deletions, setDeletions] = useState<Deletion[] | null>(null);
  const [stats, setStats] = useState<OfferStats | null>(null);
  const [nextOxUpdate, setNextOxUpdate] = useState<NextOxUpdate>(null);
  const [errors, setErrors] = useState<Partial<Record<DataKey, string>>>({});
  const [relayCheck, setRelayCheck] = useState<RelayCheck>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const allowed = useMemo(() => allowedKeys(role), [role]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = useCallback(async (key: DataKey) => {
    try {
      switch (key) {
        case 'partner': {
          const r = await api<{ partner: Partner | null; nextOxUpdate?: NextOxUpdate }>('GET', '/api/partner');
          if (!alive.current) return;
          setPartner(r.partner);
          setNextOxUpdate(r.nextOxUpdate ?? null);
          setPartnerLoaded(true);
          break;
        }
        case 'overview': {
          const o = await api<Overview>('GET', '/api/overview');
          setOverview(o);
          if (o.lastRelayCheck !== undefined) setRelayCheck(o.lastRelayCheck);
          break;
        }
        case 'leads':
          setLeads((await api<{ leads: Lead[] }>('GET', '/api/leads')).leads);
          break;
        case 'replies':
          setReplies((await api<{ replies: Reply[] }>('GET', '/api/replies')).replies);
          break;
        case 'campaigns': {
          const r = await api<{ campaigns: Campaign[]; nextOxUpdate?: NextOxUpdate }>('GET', '/api/campaigns');
          setCampaigns(r.campaigns);
          if (r.nextOxUpdate !== undefined) setNextOxUpdate(r.nextOxUpdate);
          break;
        }
        case 'deletions':
          setDeletions((await api<{ deletions: Deletion[] }>('GET', '/api/deletions')).deletions);
          break;
        case 'stats':
          setStats(await api<OfferStats>('GET', '/api/offers/stats'));
          break;
      }
      setErrors((e) => ({ ...e, [key]: undefined }));
    } catch (e) {
      if (!alive.current) return;
      if (key === 'partner') setPartnerLoaded(true);
      setErrors((x) => ({ ...x, [key]: errorMessage(e) }));
    }
  }, []);

  const reload = useCallback(
    async (...keys: DataKey[]) => {
      const wanted = (keys.length ? keys : allowed).filter((k) => allowed.includes(k));
      await Promise.all(wanted.map(load));
    },
    [allowed, load],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const replaceLead = useCallback((l: Lead) => setLeads((list) => (list ? list.map((x) => (x.id === l.id ? l : x)) : list)), []);

  // ---- Push instead of pull: ask what changed, counts only ------------------------------------
  const since = useRef<number | null>(null);
  const poll = useCallback(async () => {
    try {
      const u = await api<Updates>('GET', `/api/updates?since=${since.current ?? 0}`);
      if (!alive.current) return;
      setRelayCheck(u.lastRelayCheck);
      setCheckedAt(Date.now());
      const first = since.current === null;
      since.current = Math.max(since.current ?? 0, u.latest ?? 0);
      const leadsNew = first ? 0 : (u.newLeads ?? 0);
      const deletionsNew = first ? 0 : (u.newDeletionRequests ?? 0);
      if (leadsNew || deletionsNew) {
        await reload('leads', 'deletions', 'overview', 'stats');
        if (typeof document !== 'undefined' && document.hidden && notificationsOn()) {
          const parts = [leadsNew ? `${plural(leadsNew, 'new customer')} asked to hear from you` : '', deletionsNew ? `${plural(deletionsNew, 'customer')} asked to be forgotten` : ''].filter(Boolean);
          try {
            // Counts only: no names, campaigns or message text (contract §5).
            new Notification('OX Merchant Portal', { body: `${parts.join('. ')}.`, tag: 'oxp-updates' });
          } catch {
            // Some browsers only allow notifications from a service worker; the in-page list still updates.
          }
        }
      } else if (!first) await reload('overview', 'partner');
    } catch {
      // Offline for a moment: the status line shows the last successful check; the next poll retries.
    } finally {
      if (alive.current) setTick((t) => t + 1);
    }
  }, [reload]);

  useEffect(() => {
    void poll();
    const timer = setInterval(() => void poll(), POLL_MILLIS);
    const visible = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [poll]);

  const checkNow = useCallback(async () => {
    const result = await api<FetchResult>('POST', '/api/relay/fetch');
    await reload('leads', 'deletions', 'overview', 'stats');
    await poll();
    return result;
  }, [reload, poll]);

  const value = useMemo<Data>(
    () => ({ partner, partnerLoaded, overview, leads, replies, campaigns, deletions, stats, nextOxUpdate, errors, relayCheck, checkedAt, tick, reload, setPartner, replaceLead, checkNow }),
    [partner, partnerLoaded, overview, leads, replies, campaigns, deletions, stats, nextOxUpdate, errors, relayCheck, checkedAt, tick, reload, replaceLead, checkNow],
  );
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
