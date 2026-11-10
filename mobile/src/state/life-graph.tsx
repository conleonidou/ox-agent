import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import type { AgentMessage } from '@/core/agent';
import type { IntelligenceEntry } from '@/core/model';
import type { MapArea, MapDisplayDecision } from '@/core/privacy';
import type { MemoryProgress } from '@/data/purchases';
import type { PlaceKind, PlaceUnderstanding } from '@/core/places';
import type { SetupSteps } from '@/core/setup';
import { pinPickerStart, type KeyPlace, type KeyPlaceAnswer, type Landmark, type MapGap, type PinPickerStart, type PlacePin, type PlaceVisits, type Position } from '@/core/visits';
import type { StoredVisit } from '@/data/visits';
import { IntelligenceRepository } from '@/data/repositories';
import { loadCoffeeLabSample } from '@/data/sample';
import { OxNotifications, type NotificationAuthorization } from '@/platform/notifications';
import type { PinSearchOutcome } from '@/data/pin-search';
import { OxPlaces } from '@/platform/places';
import { OxLocation } from '@/platform/visits';
import { OxIntents } from '@/platform/wallet';

import type { LeadMatch, LeadReview } from '@/core/leads';
import type { LeadConsent } from '@/data/leads';

import {
  agent,
  answerKeyPlace,
  answerPlaceKind,
  answerPlaceName,
  clearPlacePin,
  dailyCheck,
  dayOneLine,
  deleteAllVisits,
  dismissApplePayQuiet,
  finishWelcome,
  deleteObservation,
  forgetKeyPlace,
  forgetPlaceDescription,
  forgetUnread,
  handleNativeWork,
  keyPlacesOf,
  landmarks,
  leadMatchFor,
  leads,
  lookupLandmarks,
  placesOf,
  proposePlacesSoon,
  setChatOpen,
  syncKeyPlaceChat,
  tellPlace,
  lookupPlaces,
  mapDisplay,
  searchForPin,
  mapGaps,
  recorder,
  setPlacePin,
  setupOf,
  setupRecords,
  store,
  unreadPurchases,
  useCardName,
  visits,
  welcomeDue,
  type ChatQuestion,
  type SetupRecords,
  type Memory,
  type UnreadPurchase,
} from './memory';

export type MemoryMode = Memory;

type Snapshot = {
  entries: IntelligenceEntry[];
  messages: AgentMessage[];
  /** Personal memory only; null in the sample or when it cannot be read. */
  progress: MemoryProgress | null;
  /** Active local subscriptions in the shown memory. */
  subscriptions: LeadConsent[];
  /** Apple Pay purchases OX could not read; personal memory only. */
  unread: UnreadPurchase[];
  /** Stored visits; personal memory only. */
  visitCount: number;
  /** The newest stored visits, newest first; personal memory only. */
  recentVisits: StoredVisit[];
  /** The visits at each place with a known location, by merchant ID; personal memory only. */
  placeVisits: ReadonlyMap<string, PlaceVisits>;
  /**
   * Where the home map pins each place, by merchant ID; personal memory only. A pin's `source` is
   * `person` when the person placed it themselves (with `setAtMillis`) and `ox` when OX worked it
   * out from paid visits (docs/places-map-design.md, decision G7).
   */
  placePins: ReadonlyMap<string, PlacePin>;
  /** Whether the home map may show; denied in the sample (docs/places-map-design.md, section 4). */
  mapDecision: MapDisplayDecision;
  /** Key places, computed on read (docs/key-places-design.md, section 5.3). */
  keyPlaces: readonly KeyPlace[];
  /** The landmark each place is linked to, by merchant ID, for its "Near …" line (section 6.1). */
  landmarkOf: Readonly<Record<string, Landmark>>;
  /** The "Find key places" switch; off until the person turns it on (section 8). */
  findKeyPlaces: boolean;
  /**
   * Questions in the chat still waiting for an answer, oldest first (the Ask OX badge): key place
   * questions (`about: 'key-place'`) and at most one place question (`about: 'place'`).
   */
  openQuestions: readonly ChatQuestion[];
  /** What OX holds about each place's nature, by merchant ID (docs/place-kinds-design.md). */
  understandingOf: Readonly<Record<string, PlaceUnderstanding>>;
  /**
   * Why each place with Apple Pay purchases isn't on the map yet, by merchant ID: one fixed line
   * (docs/welcome-setup-design.md, 6.1). Pinned places, and places no line fits, are absent. Personal only.
   */
  mapGaps: ReadonlyMap<string, MapGap>;
  /** The OX card's fixed first-purchase line (W11), shown ahead of the introduction; null otherwise. Personal only. */
  firstPurchaseLine: string | null;
  /** Whether the welcome pages should show (section 7.1). Always false in the sample. */
  welcome: boolean;
  /** The records setup is computed from; null in the sample or when they cannot be read. */
  setupRecords: SetupRecords | null;
  error: string | null;
};

export type NotificationState = { enabled: boolean; authorization: NotificationAuthorization | null };

type LifeGraph = Omit<Snapshot, 'setupRecords'> & {
  /**
   * The guided setup's steps as of this render (docs/welcome-setup-design.md, section 4): Apple Pay,
   * visits and notifications, each Working, Not working yet or Not working with its one fix. Null in
   * the sample or when memory cannot be read.
   */
  setup: SetupSteps | null;
  /** Set Up OX or Skip on the welcome: the welcome never shows again on this install. */
  finishWelcome(): void;
  /** "I haven't paid": hides the gone-quiet Apple Pay row until the next purchase reaches OX. */
  dismissApplePayQuiet(): void;
  /** The memory this screen shows: personal, or the fictional sample (see MemoryScope). */
  mode: MemoryMode;
  /** Route params that keep the next screen in this memory, e.g. `{ memory: 'sample' }`. */
  memoryParams: { memory?: 'sample' };
  notifications: NotificationState;
  /** Loads the fictional sample into its own store, idempotently; the example screen calls it. */
  openSample(): void;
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
  /** "Same place as…" in personal memory: moves every purchase and name of `fromId` to `intoId`. */
  mergePlace(fromId: string, intoId: string): void;
  /** "Dismiss": keeps its purchases and stops asking until the next purchase there. */
  hidePlace(normalizedName: string): void;
  /** Deletes a purchase OX could not read. */
  forgetUnread(id: string): void;
  /** Stops visit recording and deletes every stored visit. */
  deleteAllVisits(): void;
  /** The visits at a place, or null while OX doesn't know where it is (docs/visits-design.md, 5.2). */
  visitsFor(merchantId: string): PlaceVisits | null;
  /** Deletes one stored visit. */
  deleteVisit(id: string): void;
  /**
   * The person moved a place's pin to `position` (degrees × 10⁴, as the pin picker reports it): it
   * becomes the place's anchor, over OX's own pin. True when stored; false in the fictional
   * example, for a place without purchases or for a point that isn't on Earth. Kept on this iPhone.
   */
  setPlacePin(merchantId: string, position: Position): boolean;
  /** "Use OX's pin": deletes the person's pin; the place returns to OX's pin, or to none. */
  clearPlacePin(merchantId: string): void;
  /**
   * The person tapped Search in the Move pin picker (docs/places-map-design.md, decision G8).
   * `query` is exactly what they typed (OX never fills it in) and `region` the area the picker's
   * map shows, as `onCentreChange` last reported it. Apple Maps gets the trimmed words and that
   * area made coarse, and only after the place-search check allows it; every decision is audited
   * without the words. Resolves with at most 8 `results` to move the map to, `denied` with the
   * check's reason (`MAP_OFF`, `TOO_SOON`, `DAILY_LIMIT`, `EMPTY_QUERY`, `QUERY_TOO_LONG`, …), or
   * `failed` when Apple Maps gave no answer or a newer search replaced this one. Never rejects.
   * Neither the words nor the results are kept anywhere: hold them in the screen's own state only.
   */
  searchForPin(query: string, region: MapArea): Promise<PinSearchOutcome>;
  /**
   * Where the pin picker opens for a place: its pin (the person's, OX's, or its one paid visit),
   * else the middle of the other places' pins. Null when no place is pinned, and in the fictional
   * example: the picker can't open then, and the map-display check denies it too (`NO_PINS`).
   */
  pinPickerStart(merchantId: string): PinPickerStart | null;
  /** "Show the map": off removes the home map, and with it every map-tile request. */
  setMap(on: boolean): void;
  /** "Name nearby shops": on starts looking up new visits; off stops every lookup at once. */
  setPlaceLookup(on: boolean): void;
  /** Yes, No or Not now for a key place; also adds the person's reply and OX's fixed acknowledgement to the chat. */
  answerKeyPlace(id: string, answer: KeyPlaceAnswer): void;
  /** "Forget this": deletes the person's answer; OX asks again only after a newer purchase at a linked place. */
  forgetKeyPlace(id: string): void;
  /** Yes, Not sure or a chosen kind for a place; with its question open, adds the exchange to the chat. */
  answerPlaceKind(merchantId: string, answer: 'YES' | 'NOT_SURE' | PlaceKind): void;
  /** The name on the sign; null is Skip. The card name stores no name; an invalid name is ignored. */
  answerPlaceName(merchantId: string, name: string | null): void;
  /** "Forget this": deletes the person's answers and OX's proposal; asks again only after newer evidence. */
  forgetPlaceDescription(merchantId: string): void;
  /** "Use the card name": deletes the name the person gave. */
  useCardName(merchantId: string): void;
  /** "Find key places": on starts landmark lookups; off stops them at once. */
  setFindKeyPlaces(on: boolean): void;
  /** "Delete key places": deletes every landmark lookup and every answer. */
  deleteKeyPlaces(): void;
  /** Re-reads memory, e.g. after visit recording was turned on. */
  reload(): void;
  /** "Not my purchase": deletes one observation in the shown memory; dependent records follow. */
  deletePurchase(observationId: string): void;
  /** The partner subscription offered for an entry, if any (computed, never stored). */
  leadMatch(entry: IntelligenceEntry): LeadMatch | null;
  /** Records the exact reviewed summary as a local subscription; false if it could not be stored. */
  subscribe(review: LeadReview, reviewedHash: string): boolean;
  unsubscribe(consentId: string): void;
};

/** Screens where the person uses the model themselves: no place is proposed while one shows. */
const MODEL_SCREENS: readonly string[] = ['/chat', '/model-check'];

/** How many visits the visit sheet lists (docs/place-lookup-design.md, section 6). */
const RECENT_VISITS = 20;

const NO_MAP: MapDisplayDecision = { kind: 'DENY', reason: 'NOT_PERSONAL' };
const EMPTY: Snapshot = { entries: [], messages: [], progress: null, subscriptions: [], unread: [], visitCount: 0, recentVisits: [], placeVisits: new Map(), placePins: new Map(), mapDecision: NO_MAP, keyPlaces: [], landmarkOf: {}, findKeyPlaces: false, openQuestions: [], understandingOf: {}, mapGaps: new Map(), firstPurchaseLine: null, welcome: false, setupRecords: null, error: null };

/** One memory as read now. Subscriptions are read apart, so one unreadable receipt cannot hide the rest. */
function read(memory: Memory): Snapshot {
  try {
    let subscriptions: LeadConsent[] = [];
    try {
      subscriptions = leads(memory).consents().filter((c) => c.revokedAtMillis === null);
    } catch {
      // An unreadable receipt (for example after the device key changed) counts as not subscribed;
      // subscribing again replaces it.
    }
    let unread: UnreadPurchase[] = [];
    try {
      if (memory === 'personal') unread = unreadPurchases();
    } catch {
      // The inbox is read again on the next reload.
    }
    let visitCount = 0;
    let recentVisits: StoredVisit[] = [];
    let placeVisits: ReadonlyMap<string, PlaceVisits> = new Map();
    let placePins: ReadonlyMap<string, PlacePin> = new Map();
    try {
      if (memory === 'personal') {
        visitCount = visits().count();
        recentVisits = visits().recent(RECENT_VISITS);
        placeVisits = visits().atPlaces();
        placePins = visits().pins();
      }
    } catch {
      // Shown as no visits; the next reload reads again.
    }
    let gaps: ReadonlyMap<string, MapGap> = new Map();
    let records: SetupRecords | null = null;
    let firstPurchaseLine: string | null = null;
    let welcome = false;
    try {
      if (memory === 'personal') {
        gaps = mapGaps();
        records = setupRecords(unread);
        firstPurchaseLine = dayOneLine(records);
        welcome = welcomeDue(records, visitCount);
      }
    } catch {
      // Shown as no gaps and no setup facts; the next reload reads again.
    }
    let mapDecision = NO_MAP;
    try {
      if (memory === 'personal') mapDecision = mapDisplay(placePins.size);
    } catch {
      mapDecision = { kind: 'DENY', reason: 'AUDIT_UNAVAILABLE' };
    }
    const entries = new IntelligenceRepository(store(memory)).snapshot();
    let keyPlaces: Snapshot['keyPlaces'] = [];
    let landmarkOf: Snapshot['landmarkOf'] = {};
    let openQuestions: Snapshot['openQuestions'] = [];
    let understandingOf: Snapshot['understandingOf'] = {};
    try {
      const result = keyPlacesOf(memory, entries);
      ({ keyPlaces, landmarkOf } = result);
      const places = placesOf(memory, entries, result);
      understandingOf = places.understandingOf;
      // Idempotent: due questions are added once and stale question messages removed, before the
      // conversation is read below.
      openQuestions = syncKeyPlaceChat(memory, result, places);
    } catch {
      // Shown as no key places; the next reload reads again.
    }
    return {
      entries,
      messages: agent(memory).messages.messages(),
      progress: memory === 'personal' ? recorder().progress() : null,
      subscriptions,
      unread,
      visitCount,
      recentVisits,
      placeVisits,
      placePins,
      mapDecision,
      keyPlaces,
      landmarkOf,
      findKeyPlaces: memory === 'personal' && OxPlaces.landmarksEnabled(),
      openQuestions,
      understandingOf,
      mapGaps: gaps,
      firstPurchaseLine,
      welcome,
      setupRecords: records,
      error: null,
    };
  } catch {
    return { ...EMPTY, error: 'Local memory could not be read on this iPhone.' };
  }
}

const LifeGraphContext = createContext<((memory: Memory) => LifeGraph) | null>(null);
/** Set by a screen that always shows one memory (the fictional example); others take it from the route. */
const MemoryScopeContext = createContext<Memory | null>(null);

export function MemoryScope({ memory, children }: { memory: Memory; children: ReactNode }) {
  return <MemoryScopeContext value={memory}>{children}</MemoryScopeContext>;
}

export function LifeGraphProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [revision, setRevision] = useState(0);
  const [sampleReady, setSampleReady] = useState(false);
  const [sampleError, setSampleError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [notifications, setNotificationState] = useState<NotificationState>({
    enabled: OxNotifications.enabledSince() !== null,
    authorization: null,
  });
  const reload = useCallback(() => setRevision((r) => r + 1), []);

  const openSample = useCallback(() => {
    try {
      loadCoffeeLabSample(store('sample'));
      setSampleError(null);
    } catch {
      setSampleError('The Coffee Lab sample could not be loaded.');
    }
    setSampleReady(true);
    reload();
  }, [reload]);

  const snapshots = useMemo<Record<Memory, Snapshot>>(
    () => ({ personal: read('personal'), sample: sampleReady ? read('sample') : EMPTY }),
    // `revision` re-reads after writes and retries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [revision, sampleReady],
  );

  // The person comes first: no place is proposed while the chat or Model check shows (a measurement
  // never runs behind or alongside a proposal), and leaving them lets proposals resume.
  const pathname = usePathname();
  const inChat = useRef(false);
  useEffect(() => {
    const open = MODEL_SCREENS.includes(pathname);
    setChatOpen(open);
    if (inChat.current && !open) void proposePlacesSoon().then((stored) => stored > 0 && reload(), () => undefined);
    inChat.current = open;
  }, [pathname, reload]);

  // The daily check on launch and foreground, plus replies, taps and background refreshes.
  useEffect(() => {
    const onOpen = (memory: Memory) => {
      if (memory === 'sample') openSample();
      router.push({ pathname: '/chat', params: memory === 'sample' ? { memory } : {} });
    };
    const work = async (check: boolean) => {
      try {
        if (check) await dailyCheck();
        await handleNativeWork(onOpen);
        // Lookups wait between requests; they finish in the background and show when done.
        if (check) void lookupPlaces().then((answered) => answered > 0 && reload(), () => undefined);
        if (check) void lookupLandmarks().then((answered) => answered > 0 && reload(), () => undefined);
        // One place at a time through the on-device model, a little later so the Home card goes
        // first, and never while the chat is open; nothing without the model.
        if (check) void proposePlacesSoon().then((stored) => stored > 0 && reload(), () => undefined);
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
    // A visit iOS delivered while the app is open.
    const visits = OxLocation.addListener('onVisit', () => void work(true));
    return () => {
      foreground.remove();
      responses.remove();
      purchases.remove();
      visits.remove();
    };
  }, [router, reload, openSample]);

  const forMemory = useCallback(
    (memory: Memory): LifeGraph => ({
      ...snapshots[memory],
      setup: (() => {
        const records = snapshots[memory].setupRecords;
        return records === null ? null : setupOf(records, notifications, Date.now());
      })(),
      finishWelcome: () => {
        try {
          finishWelcome();
        } finally {
          reload();
        }
      },
      dismissApplePayQuiet: () => {
        try {
          dismissApplePayQuiet();
        } finally {
          reload();
        }
      },
      error: (memory === 'sample' ? sampleError : null) ?? snapshots[memory].error,
      mode: memory,
      memoryParams: memory === 'sample' ? { memory: 'sample' } : {},
      notifications,
      openSample,
      retry: reload,
      refreshConversation: () => {
        try {
          const a = agent(memory);
          a.conversation.refresh();
          void a.notifications.postPending().finally(reload);
        } catch {
          // Shown as the snapshot's read error on reload.
        }
        reload();
      },
      thinking,
      ask: async (question) => {
        // "X is a school" is the person's own answer about a place: fixed rules read and record it,
        // and OX's fixed line replies, before any model (docs/place-kinds-design.md, section 4.1).
        try {
          if (tellPlace(memory, question)) {
            reload();
            return true;
          }
        } catch {
          reload();
          return false;
        }
        setThinking(true);
        try {
          // The question is stored before OX starts answering, so it shows at once.
          const answering = agent(memory).conversation.askOx(question);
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
            await agent(memory).notifications.welcome();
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
      leadMatch: (entry) => leadMatchFor(memory, entry),
      subscribe: (review, reviewedHash) => {
        try {
          leads(memory).optIn(review, reviewedHash);
          return true;
        } catch {
          return false;
        } finally {
          reload();
        }
      },
      unsubscribe: (consentId) => {
        try {
          leads(memory).withdraw(consentId);
        } finally {
          reload();
        }
      },
      deletePurchase: (observationId) => {
        try {
          deleteObservation(memory, observationId);
        } finally {
          reload();
        }
      },
      deleteAllVisits: () => {
        try {
          deleteAllVisits();
        } finally {
          reload();
        }
      },
      visitsFor: (merchantId) => snapshots[memory].placeVisits.get(merchantId) ?? null,
      deleteVisit: (id) => {
        try {
          visits().delete(id);
        } finally {
          reload();
        }
      },
      setPlacePin: (merchantId, position) => {
        if (memory !== 'personal') return false;
        try {
          const stored = setPlacePin(merchantId, position);
          // The pin is the place's anchor now: its landmarks are looked up as any anchor's are,
          // behind the same check and switches (docs/key-places-design.md, section 4).
          if (stored) void lookupLandmarks().then((answered) => answered > 0 && reload(), () => undefined);
          return stored;
        } catch {
          return false;
        } finally {
          reload();
        }
      },
      clearPlacePin: (merchantId) => {
        if (memory !== 'personal') return;
        try {
          clearPlacePin(merchantId);
        } finally {
          reload();
        }
      },
      pinPickerStart: (merchantId) => (memory === 'personal' ? pinPickerStart(merchantId, snapshots[memory].placePins) : null),
      searchForPin: (query, region) =>
        searchForPin(query, region, { personal: memory === 'personal', mapShown: snapshots[memory].mapDecision.kind === 'ALLOW' }).catch((): PinSearchOutcome => ({ failed: true })),
      setMap: (on) => {
        OxPlaces.setMapEnabled(on);
        reload();
      },
      setPlaceLookup: (on) => {
        OxPlaces.setEnabled(on);
        if (on) void lookupPlaces().then((answered) => answered > 0 && reload(), () => undefined);
        reload();
      },
      answerKeyPlace: (id, answer) => {
        try {
          answerKeyPlace(memory, id, answer);
        } finally {
          reload();
        }
      },
      forgetKeyPlace: (id) => {
        try {
          forgetKeyPlace(memory, id);
        } finally {
          reload();
        }
      },
      answerPlaceKind: (merchantId, answer) => {
        try {
          answerPlaceKind(memory, merchantId, answer);
        } finally {
          reload();
        }
      },
      answerPlaceName: (merchantId, name) => {
        try {
          answerPlaceName(memory, merchantId, name);
        } finally {
          reload();
        }
      },
      forgetPlaceDescription: (merchantId) => {
        try {
          forgetPlaceDescription(memory, merchantId);
        } finally {
          reload();
        }
      },
      useCardName: (merchantId) => {
        try {
          useCardName(memory, merchantId);
        } finally {
          reload();
        }
      },
      // The switch is personal: the sample never looks anything up.
      setFindKeyPlaces: (on) => {
        OxPlaces.setLandmarksEnabled(on);
        if (on) void lookupLandmarks().then((answered) => answered > 0 && reload(), () => undefined);
        reload();
      },
      deleteKeyPlaces: () => {
        try {
          landmarks(memory).deleteKeyPlaces();
        } finally {
          reload();
        }
      },
      reload,
      forgetUnread: (id) => {
        try {
          forgetUnread(id);
        } finally {
          reload();
        }
      },
      hidePlace: (normalizedName) => {
        try {
          recorder().hidePlace(normalizedName);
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
      mergePlace: (fromId, intoId) => {
        try {
          recorder().mergePlace(fromId, intoId);
          void dailyCheck().finally(reload);
        } catch {
          reload();
        }
      },
    }),
    [snapshots, sampleError, notifications, thinking, reload, openSample],
  );

  return <LifeGraphContext value={forMemory}>{children}</LifeGraphContext>;
}

/**
 * The Life Graph as this screen shows it. The memory comes from an enclosing MemoryScope, else from
 * the route's `memory` param (screens opened from the example carry `memory=sample`), else personal.
 * Because each screen names its memory, going back never shows one memory's data in another's screen.
 */
export function useLifeGraph(): LifeGraph {
  const forMemory = use(LifeGraphContext);
  const scope = use(MemoryScopeContext);
  const { memory: param } = useLocalSearchParams<{ memory?: string }>();
  if (forMemory === null) throw new Error('useLifeGraph must be used inside LifeGraphProvider');
  const memory: Memory = scope ?? (param === 'sample' ? 'sample' : 'personal');
  return useMemo(() => forMemory(memory), [forMemory, memory]);
}
