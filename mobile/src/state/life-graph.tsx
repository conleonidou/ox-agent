import { useRouter } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { AgentMessage } from '@/core/agent';
import type { IntelligenceEntry } from '@/core/model';
import type { MemoryProgress } from '@/data/purchases';
import { IntelligenceRepository } from '@/data/repositories';
import { loadCoffeeLabSample } from '@/data/sample';
import { OxNotifications, type NotificationAuthorization } from '@/platform/notifications';
import { OxIntents } from '@/platform/wallet';

import type { LeadMatch, LeadReview } from '@/core/leads';
import type { LeadConsent } from '@/data/leads';

import { agent, dailyCheck, deleteObservation, handleNativeWork, leadMatchFor, leads, recorder, store, type Memory } from './memory';

export type MemoryMode = Memory;

type Snapshot = {
  entries: IntelligenceEntry[];
  messages: AgentMessage[];
  /** Personal memory only; null in the sample or when it cannot be read. */
  progress: MemoryProgress | null;
  /** Active local subscriptions in the shown memory. */
  subscriptions: LeadConsent[];
  error: string | null;
};

export type NotificationState = { enabled: boolean; authorization: NotificationAuthorization | null };

type LifeGraph = Snapshot & {
  mode: MemoryMode;
  notifications: NotificationState;
  exploreSample(): void;
  showPersonal(): void;
  retry(): void;
  /** Appends any nudge or digest that is due in the shown memory (opening the chat). */
  refreshConversation(): void;
  /** Asks OX about the shown memory; resolves false if the question or answer could not be stored. */
  ask(question: string): Promise<boolean>;
  /** True while OX is answering a question. */
  thinking: boolean;
  setNotifications(on: boolean): Promise<void>;
  /** "Yes, I shop here" for a new place in personal memory. */
  confirmPlace(normalizedName: string, displayName: string): void;
  /** "Not a place I shop": deletes its purchases. */
  dismissPlace(normalizedName: string): void;
  /** "Not my purchase": deletes one observation in the shown memory; dependent records follow. */
  deletePurchase(observationId: string): void;
  /** The partner subscription offered for an entry, if any (computed, never stored). */
  leadMatch(entry: IntelligenceEntry): LeadMatch | null;
  /** Records the exact reviewed summary as a local subscription; false if it could not be stored. */
  subscribe(review: LeadReview, reviewedHash: string): boolean;
  unsubscribe(consentId: string): void;
};

const LifeGraphContext = createContext<LifeGraph | null>(null);

export function LifeGraphProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [mode, setMode] = useState<MemoryMode>('personal');
  const [revision, setRevision] = useState(0);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [notifications, setNotificationState] = useState<NotificationState>({
    enabled: OxNotifications.enabledSince() !== null,
    authorization: null,
  });
  const reload = useCallback(() => setRevision((r) => r + 1), []);

  const snapshot = useMemo<Snapshot>(() => {
    try {
      return {
        entries: new IntelligenceRepository(store(mode)).snapshot(),
        messages: agent(mode).messages.messages(),
        progress: mode === 'personal' ? recorder().progress() : null,
        subscriptions: leads(mode).consents().filter((c) => c.revokedAtMillis === null),
        error: null,
      };
    } catch {
      return { entries: [], messages: [], progress: null, subscriptions: [], error: 'Local memory could not be read on this iPhone.' };
    }
    // `revision` re-reads after writes and retries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, revision]);

  // The daily check on launch and foreground, plus replies, taps and background refreshes.
  useEffect(() => {
    const onOpen = (memory: Memory) => {
      setMode(memory);
      router.push('/chat');
    };
    const work = async (check: boolean) => {
      try {
        if (check) await dailyCheck();
        await handleNativeWork(onOpen);
        const authorization = await OxNotifications.authorizationStatus();
        setNotificationState({ enabled: OxNotifications.enabledSince() !== null, authorization });
      } catch {
        // Retried on the next foreground; the timeline shows its own read errors.
      }
      reload();
    };
    void work(true);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void work(true);
    });
    const responses = OxNotifications.addListener('onResponse', () => void work(false));
    // An Apple Pay purchase recorded by the App Intent while the app is open.
    const purchases = OxIntents.addListener('onPurchase', () => void work(true));
    return () => {
      foreground.remove();
      responses.remove();
      purchases.remove();
    };
  }, [router, reload]);

  const value = useMemo<LifeGraph>(
    () => ({
      ...snapshot,
      error: (mode === 'sample' ? sampleError : null) ?? snapshot.error,
      mode,
      notifications,
      exploreSample: () => {
        try {
          loadCoffeeLabSample(store('sample'));
          setSampleError(null);
        } catch {
          setSampleError('The Coffee Lab sample could not be loaded.');
        }
        setMode('sample');
        reload();
      },
      showPersonal: () => setMode('personal'),
      retry: reload,
      refreshConversation: () => {
        try {
          const a = agent(mode);
          a.conversation.refresh();
          void a.notifications.postPending().finally(reload);
        } catch {
          // Shown as the snapshot's read error on reload.
        }
        reload();
      },
      thinking,
      ask: async (question) => {
        setThinking(true);
        try {
          // The question is stored before OX starts answering, so it shows at once.
          const answering = agent(mode).conversation.askOx(question);
          reload();
          await answering;
          return true;
        } catch {
          return false;
        } finally {
          setThinking(false);
          reload();
        }
      },
      setNotifications: async (on) => {
        if (!on) {
          OxNotifications.setEnabledSince(null);
          OxNotifications.removeAll();
        } else {
          let authorization = await OxNotifications.authorizationStatus();
          if (authorization === 'notDetermined') {
            await OxNotifications.requestAuthorization();
            authorization = await OxNotifications.authorizationStatus();
          }
          if (authorization !== 'denied' && authorization !== 'notDetermined') {
            OxNotifications.setEnabledSince(Date.now());
            await agent(mode).notifications.welcome();
          }
        }
        setNotificationState({
          enabled: OxNotifications.enabledSince() !== null,
          authorization: await OxNotifications.authorizationStatus(),
        });
        reload();
      },
      confirmPlace: (normalizedName, displayName) => {
        try {
          recorder().confirmPlace(normalizedName, displayName);
          void dailyCheck().finally(reload);
        } catch {
          reload();
        }
      },
      leadMatch: (entry) => leadMatchFor(mode, entry),
      subscribe: (review, reviewedHash) => {
        try {
          leads(mode).optIn(review, reviewedHash);
          return true;
        } catch {
          return false;
        } finally {
          reload();
        }
      },
      unsubscribe: (consentId) => {
        try {
          leads(mode).withdraw(consentId);
        } finally {
          reload();
        }
      },
      deletePurchase: (observationId) => {
        try {
          deleteObservation(mode, observationId);
        } finally {
          reload();
        }
      },
      dismissPlace: (normalizedName) => {
        try {
          recorder().dismissPlace(normalizedName);
        } finally {
          reload();
        }
      },
    }),
    [snapshot, mode, sampleError, notifications, thinking, reload],
  );

  return <LifeGraphContext value={value}>{children}</LifeGraphContext>;
}

export function useLifeGraph(): LifeGraph {
  const value = use(LifeGraphContext);
  if (value === null) throw new Error('useLifeGraph must be used inside LifeGraphProvider');
  return value;
}
