import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, errorMessage } from '../lib/api';
import { can, type Campaign, type Deletion, type FetchResult, type Lead, type Overview, type Partner, type Reply, type Role } from '../lib/types';

/**
 * What the portal API holds for this partner: ciphertext, statuses and metadata. Decrypted content
 * never enters this store; it lives in the vault (state/vault.tsx) and only while unlocked.
 */

export type DataKey = 'partner' | 'overview' | 'leads' | 'replies' | 'campaigns' | 'deletions';

type Data = {
  partner: Partner | null;
  partnerLoaded: boolean;
  overview: Overview | null;
  leads: Lead[] | null;
  replies: Reply[] | null;
  campaigns: Campaign[] | null;
  deletions: Deletion[] | null;
  errors: Partial<Record<DataKey, string>>;
  lastFetch: { at: number; result: FetchResult } | null;
  reload: (...keys: DataKey[]) => Promise<void>;
  setPartner: (p: Partner) => void;
  replaceLead: (l: Lead) => void;
  fetchRelay: () => Promise<FetchResult>;
};

const DataContext = createContext<Data | null>(null);
export const useData = () => {
  const d = useContext(DataContext);
  if (!d) throw new Error('useData outside DataProvider');
  return d;
};

export function allowedKeys(role: Role): DataKey[] {
  const keys: DataKey[] = ['partner', 'overview'];
  if (can.readLeads(role)) keys.push('leads', 'replies', 'campaigns');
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
  const [errors, setErrors] = useState<Partial<Record<DataKey, string>>>({});
  const [lastFetch, setLastFetch] = useState<Data['lastFetch']>(null);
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
          const r = await api<{ partner: Partner | null }>('GET', '/api/partner');
          if (!alive.current) return;
          setPartner(r.partner);
          setPartnerLoaded(true);
          break;
        }
        case 'overview':
          setOverview(await api<Overview>('GET', '/api/overview'));
          break;
        case 'leads':
          setLeads((await api<{ leads: Lead[] }>('GET', '/api/leads')).leads);
          break;
        case 'replies':
          setReplies((await api<{ replies: Reply[] }>('GET', '/api/replies')).replies);
          break;
        case 'campaigns':
          setCampaigns((await api<{ campaigns: Campaign[] }>('GET', '/api/campaigns')).campaigns);
          break;
        case 'deletions':
          setDeletions((await api<{ deletions: Deletion[] }>('GET', '/api/deletions')).deletions);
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

  const fetchRelay = useCallback(async () => {
    const result = await api<FetchResult>('POST', '/api/relay/fetch');
    setLastFetch({ at: Date.now(), result });
    await reload('leads', 'deletions', 'overview');
    return result;
  }, [reload]);

  const value = useMemo<Data>(
    () => ({ partner, partnerLoaded, overview, leads, replies, campaigns, deletions, errors, lastFetch, reload, setPartner, replaceLead, fetchRelay }),
    [partner, partnerLoaded, overview, leads, replies, campaigns, deletions, errors, lastFetch, reload, replaceLead, fetchRelay],
  );
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
