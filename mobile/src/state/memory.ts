import {
  AgentConversation,
  AgentNotifications,
  composeBriefing,
  factPlaces,
  factsFor,
  MESSAGE_INSTRUCTIONS,
  ModelCancelledError,
  NO_KEY_PLACES,
  placeProposalsLeftToday,
  proposePlace,
  SHOW_UNASKED_HIGH,
  type KeyPlaceFacts,
} from '@/core/agent';
import type { PlaceUnderstanding } from '@/core/places/kinds';
import { matchLead, type LeadMatch } from '@/core/leads';
import { isBlank, type IntelligenceEntry } from '@/core/model';
import { firstPurchaseLine, setupSteps, showWelcome, type SetupSteps } from '@/core/setup';
import { DeterministicPrivacyGate, type MapArea, type MapDisplayDecision } from '@/core/privacy';
import { validateMessagePurchase } from '@/core/transactions/message';
import { describeWalletReason, validateWalletPurchase } from '@/core/transactions/wallet';
import type { Clock } from '@/core/time';
import { fixedClock } from '@/core/time';
import { openDeviceLifeGraph } from '@/data/expo-sqlite';
import { LeadConsentRepository } from '@/data/leads';
import { partnersFor } from '@/data/partners';
import { PurchaseRecorder } from '@/data/purchases';
import { MapDisplayCheck } from '@/data/map-display';
import { PinSearch, type PinSearchOutcome } from '@/data/pin-search';
import { PlaceLookupAudit, PlaceLookupRunner } from '@/data/place-lookup';
import { KeyPlaceChat, LandmarkLookupAudit, LandmarkLookupRunner, LandmarkStore, readKeyPlaces } from '@/data/landmarks';
import type { KeyPlaceAnswer, KeyPlacesResult, MapGap, OpenQuestion, Position, RecordingHistory } from '@/core/visits';
import { PlacePinStore } from '@/data/place-pins';
import { VisitStore } from '@/data/visits';
import type { PlaceQuestion } from '@/core/places';
import {
  PlaceChat,
  PlaceProposalRunner,
  PROPOSAL_CANCELLED,
  PlaceUnderstandingStore,
  readPlaces,
  type KindAnswer,
  type PlaceLandmarks,
  type PlacesNow,
  type ProposePlace,
} from '@/data/place-understanding';
import { AgentConversationRepository, HabitRecomputation, IntelligenceRepository, ObservationRepository } from '@/data/repositories';
import { SAMPLE_EVALUATED_AT, sampleKeyPlaces } from '@/data/sample';
import type { Sql } from '@/data/sql';
import { notificationPoster, OxNotifications, type Memory } from '@/platform/notifications';
import { verifiedCatalog } from '@/platform/catalog';
import { deviceCipher } from '@/platform/cipher';
import { deviceModel, modelAvailability } from '@/platform/model';
import { OxPlaces } from '@/platform/places';
import { SHORTCUT_LINK } from '@/platform/shortcut-link';
import { OxStorage } from '@/platform/storage';
import { OxLocation } from '@/platform/visits';
import { OxIntents } from '@/platform/wallet';

/**
 * Which memory the app is showing. The Coffee Lab sample lives in its own database file, so viewing
 * or loading it never imports into, or deletes from, personal memory.
 */
export type { Memory };

/** An Apple Pay purchase the core could not read, as the automation passed it. */
export type UnreadPurchase = Readonly<{
  id: string;
  merchant: string;
  amount: string;
  receivedAt: number;
  reason: string;
  /** The merchant or amount arrived empty: the OX action's fields aren't set to Shortcut Input. */
  emptyFields: boolean;
}>;

const FILES: Record<Memory, string> = { personal: 'personal-life-graph.db', sample: 'coffee-lab-sample.db' };

/** The wall clock, with the person's time zone (getTimezoneOffset is minutes behind UTC). */
const systemClock: Clock = { now: () => Date.now(), zone: (millis) => -new Date(millis).getTimezoneOffset() };

/** Message IDs only need to be unique within one database. */
let sequence = 0;
const newId = () => `${Date.now().toString(36)}-${(sequence++).toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** The sample lives at its fixed evaluation time; personal memory on the wall clock. */
const clockFor = (memory: Memory): Clock => (memory === 'sample' ? fixedClock(SAMPLE_EVALUATED_AT) : systemClock);

/**
 * "Not my purchase": deletes one observation. Deletion propagates (guardrail 8): its events,
 * relationship evidence and agent messages go, and the affected relationships are recomputed.
 */
export function deleteObservation(memory: Memory, observationId: string): void {
  const sql = store(memory);
  const clock = clockFor(memory);
  new ObservationRepository(sql, clock).delete(observationId);
  // A place whose last purchase this was keeps no pin the person placed (decision G7).
  new PlacePinStore(sql, clock).prune();
  new HabitRecomputation(sql, clock).recomputePending();
  reconcileLeads(memory, new IntelligenceRepository(sql).snapshot());
}

/** One connection per store for the app's lifetime, opened on first use. */
const stores = new Map<Memory, Sql>();

export function store(memory: Memory): Sql {
  let sql = stores.get(memory);
  if (sql === undefined) {
    sql = openDeviceLifeGraph(FILES[memory]);
    stores.set(memory, sql);
  }
  return sql;
}

type Agent = { messages: AgentConversationRepository; conversation: AgentConversation; notifications: AgentNotifications };
const agents = new Map<Memory, Agent>();

/**
 * The agent over one memory. The sample speaks at its fixed evaluation time, like the Android
 * sample, and posts all of its own messages once notifications are on; personal memory posts only
 * messages written after the opt-in.
 */
export function agent(memory: Memory): Agent {
  let a = agents.get(memory);
  if (a === undefined) {
    const sql = store(memory);
    const sample = memory === 'sample';
    const clock = clockFor(memory);
    const messages = new AgentConversationRepository(sql, clock, newId);
    const repo = new IntelligenceRepository(sql);
    const source = { snapshot: () => repo.snapshot(), keyPlaces: () => keyPlaceFacts(memory), placeUnderstanding: () => placeFacts(memory) };
    const conversation = new AgentConversation(messages, source, clock, sample, deviceModel);
    const enabledSince = () => {
      const since = OxNotifications.enabledSince();
      return since === null ? null : sample ? 0 : since;
    };
    a = { messages, conversation, notifications: new AgentNotifications(conversation, messages, enabledSince, notificationPoster(memory), clock) };
    agents.set(memory, a);
  }
  return a;
}

/** The latest briefing per memory and its facts, so re-renders and reloads don't ask the model again. */
const briefings = new Map<Memory, { facts: string; text: Promise<string | null> }>();

/**
 * The key places for OX's facts (docs/key-places-design.md, section 7). A read error leaves them out:
 * OX then answers without key place lines, never with wrong ones.
 */
function keyPlaceFacts(memory: Memory, entries?: IntelligenceEntry[]): KeyPlaceFacts {
  try {
    return keyPlacesOf(memory, entries);
  } catch {
    return NO_KEY_PLACES;
  }
}

/**
 * What OX holds about each place's nature, for its facts (docs/place-kinds-design.md, section 5). A
 * read error leaves them out: OX then answers without place kind lines, never with wrong ones.
 */
function placeFacts(memory: Memory, entries?: IntelligenceEntry[]): PlaceUnderstanding[] {
  try {
    return Object.values(placesOf(memory, entries).understandingOf);
  } catch {
    return [];
  }
}

/** OX's briefing over `entries` in its own words, or null to show the deterministic text. */
export function briefing(memory: Memory, entries: readonly IntelligenceEntry[]): Promise<string | null> {
  const clock = clockFor(memory);
  const now = clock.now();
  const sample = memory === 'sample';
  const keyPlaces = keyPlaceFacts(memory, [...entries]);
  const understood = placeFacts(memory, [...entries]);
  const facts = factsFor(factPlaces(entries), now, sample, keyPlaces, clock.zone, understood);
  const cached = briefings.get(memory);
  if (cached?.facts === facts) return cached.text;
  const text = composeBriefing(deviceModel, entries, now, sample, keyPlaces, clock.zone, understood);
  briefings.set(memory, { facts, text });
  return text;
}

/**
 * The daily check (Android HabitRecomputeWorker): recompute personal habits, then append and post
 * any nudge or digest that became due. Deterministic and idempotent, so it also runs on launch.
 */
export async function dailyCheck(): Promise<void> {
  ingestWallet();
  ingestVisits();
  visits().prune();
  visits().pruneRejected();
  await ingestMessages();
  new HabitRecomputation(store('personal'), systemClock).recomputeAll();
  placePins().prune();
  visits().pruneUnmatched();
  landmarks('personal').prune(placeCells());
  placeStore('personal').prune(placesOf('personal').bases);
  reconcileLeads('personal', new IntelligenceRepository(store('personal')).snapshot());
  const { conversation, notifications } = agent('personal');
  conversation.refresh();
  await notifications.postPending();
}

export const recorder = () => new PurchaseRecorder(store('personal'), systemClock);

/** Visits live in personal memory only (docs/visits-design.md). */
export const visits = () => new VisitStore(store('personal'), systemClock);

/** The pins the person placed, in personal memory only (docs/places-map-design.md, decision G7). */
export const placePins = () => new PlacePinStore(store('personal'), systemClock);

/**
 * The person put a place's pin at `position` (degrees × 10⁴): it becomes the place's anchor. True
 * when stored; false for a point that isn't on Earth or a place without purchases. Stored on this
 * iPhone only; nothing is sent.
 */
export function setPlacePin(merchantId: string, position: Position): boolean {
  const stored = placePins().set(merchantId, position) === 'SET';
  // Replacing a pin deletes its record; whatever cited it is recomputed, as after any deletion.
  new HabitRecomputation(store('personal'), systemClock).recomputePending();
  return stored;
}

/** "Use OX's pin": deletes the person's pin, so the place is where OX's paid visits put it, or nowhere. */
export function clearPlacePin(merchantId: string): void {
  placePins().clear(merchantId);
  new HabitRecomputation(store('personal'), systemClock).recomputePending();
}

/**
 * Stores the completed visits iOS delivered. Stored, already stored or rejected, each then leaves the
 * inbox; one that fails to store stays queued and is retried on the next trigger.
 */
export function ingestVisits(): void {
  const done: string[] = [];
  for (const v of OxLocation.pendingVisits()) {
    try {
      visits().record(v);
      done.push(v.id);
    } catch {
      // Kept for the next trigger.
    }
  }
  if (done.length > 0) OxLocation.removeVisits(done);
}

let placeLookup: PlaceLookupRunner | null = null;

/**
 * Names the shops near new visits through Apple Maps (docs/place-lookup-design.md). Runs after the
 * daily check without blocking it; resolves with how many visits got an answer.
 */
export function lookupPlaces(): Promise<number> {
  placeLookup ??= new PlaceLookupRunner(
    visits(),
    new PlaceLookupAudit(store('personal'), systemClock, newId),
    systemClock,
    () => ({ recording: OxLocation.status().enabled, lookupsOn: OxPlaces.enabled() }),
    (decision, lat, lon, radiusM) => OxPlaces.nearbyShops(decision, lat, lon, radiusM),
    (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  );
  return placeLookup.run();
}

/** Whether the home map may show `pins` places, audited (docs/places-map-design.md, section 4). */
export function mapDisplay(pins: number): MapDisplayDecision {
  return new MapDisplayCheck(store('personal'), systemClock, newId).decide({ personal: true, mapOn: OxPlaces.mapEnabled(), pins });
}

/**
 * The person's own search in the Move pin picker (docs/places-map-design.md, decision G8): `typed`
 * is what they typed and `area` what the picker's map shows. Checked and audited in personal memory
 * (the audit never holds the words); only an ALLOW reaches Apple Maps. Nothing is kept: the answers
 * go back to the caller. `personal` and `mapShown` are the memory on screen and its map decision.
 */
export function searchForPin(typed: string, area: MapArea, shown: { personal: boolean; mapShown: boolean }): Promise<PinSearchOutcome> {
  return new PinSearch(
    store('personal'),
    systemClock,
    newId,
    () => ({ ...shown, mapOn: OxPlaces.mapEnabled() }),
    (decision, query, latE2, lonE2, spanM) => OxPlaces.searchPlaces(decision, query, latE2, lonE2, spanM),
  ).search(typed, area);
}

/**
 * When visit recording was on, for the map's explained gaps (docs/welcome-setup-design.md, 6.1): the
 * closed periods iOS-side storage kept, plus the current one while recording is on.
 */
export function recordingHistory(): RecordingHistory {
  const status = OxLocation.status();
  const { knownSince, periods } = OxLocation.recordingHistory();
  const closed = periods.map(([from, to]) => ({ from: from < 0 ? null : from, to }));
  return { knownSince, periods: status.enabled ? [...closed, { from: status.enabledSince, to: null }] : closed };
}

/** Why each place with Apple Pay purchases isn't on the map, by merchant ID; personal memory only. */
export function mapGaps(): ReadonlyMap<string, MapGap> {
  return visits().mapGaps(recordingHistory());
}

/** What guided setup reads from records now; notifications come from the provider's iOS state. */
export type SetupRecords = Readonly<{
  facts: ReturnType<PurchaseRecorder['setupFacts']>;
  unread: readonly UnreadPurchase[];
  visitStatus: ReturnType<typeof OxLocation.status>;
  quietDismissedAt: number | null;
}>;

export function setupRecords(unread: readonly UnreadPurchase[]): SetupRecords {
  return { facts: recorder().setupFacts(), unread, visitStatus: OxLocation.status(), quietDismissedAt: OxStorage.applePayQuietDismissedAt() };
}

/** The setup steps as of `now` (docs/welcome-setup-design.md, section 4). */
export function setupOf(records: SetupRecords, notifications: { enabled: boolean; authorization: string | null }, now: number): SetupSteps {
  const { facts, unread, visitStatus } = records;
  return setupSteps({
    now,
    applePay: {
      purchaseTimes: facts.applePayTimes,
      firstPurchase: facts.firstApplePay,
      unread: unread.map((u) => ({ receivedAt: u.receivedAt, reason: u.reason, emptyFields: u.emptyFields })),
      quietDismissedAt: records.quietDismissedAt,
      shortcutLink: SHORTCUT_LINK !== null,
    },
    visits: visitStatus,
    notifications,
  });
}

/** The OX card's fixed first-purchase line (W11), or null. */
export function dayOneLine(records: SetupRecords): string | null {
  const { facts } = records;
  return firstPurchaseLine({
    purchases: facts.purchases,
    first: facts.firstPurchase,
    confirmedPlaces: facts.confirmedPlaces,
    routineAfter: recorder().progress().routineAfter,
  });
}

/** Whether the welcome pages show (section 7.1): never finished or skipped, and memory empty. */
export function welcomeDue(records: SetupRecords, storedVisits: number): boolean {
  const history = OxLocation.recordingHistory();
  return showWelcome({
    doneAt: OxStorage.welcomeDoneAt(),
    purchases: records.facts.purchases,
    unreadPurchases: records.unread.length,
    visitsEverOn: records.visitStatus.enabled || history.periods.length > 0 || storedVisits > 0,
  });
}

/** Set Up OX or Skip on the welcome: it never shows again on this install. Idempotent. */
export function finishWelcome(): void {
  if (OxStorage.welcomeDoneAt() === null) OxStorage.setWelcomeDoneAt(systemClock.now());
}

/** "I haven't paid": hides the gone-quiet Apple Pay row until the next purchase reaches OX. */
export function dismissApplePayQuiet(): void {
  OxStorage.setApplePayQuietDismissedAt(systemClock.now());
}

/** "Delete all visits": stops recording, empties the inbox and deletes every stored visit, rejected stop and landmark lookup. */
export function deleteAllVisits(): number {
  OxLocation.stop();
  const n = visits().deleteAll();
  landmarks('personal').deleteLandmarks();
  return n;
}

/** Landmark lookups and key place answers in one memory (docs/key-places-design.md). */
export const landmarks = (memory: Memory) => new LandmarkStore(store(memory), clockFor(memory));

/**
 * Where key places are looked up: each place's map position, exact (the person's pin or OX's
 * anchor) or from its one visit.
 */
const placeCells = () => [...visits().pins().values()].map((p) => ({ latE4: p.latE4, lonE4: p.lonE4 }));

/**
 * Key places as of now, computed from live observations. Personal memory uses its anchors and the
 * landmarks looked up for them; the sample uses its one fixed fictional landmark and never looks up.
 */
export function keyPlacesOf(memory: Memory, entries = new IntelligenceRepository(store(memory)).snapshot()): KeyPlacesResult {
  if (memory === 'sample') return sampleKeyPlaces(landmarks('sample'), entries);
  return readKeyPlaces(landmarks('personal'), visits().pins().values(), entries);
}

/** Yes, No or Not now for a key place that exists now; anything else is ignored. */
export function answerKeyPlace(memory: Memory, id: string, answer: KeyPlaceAnswer): void {
  const place = keyPlacesOf(memory).keyPlaces.find((k) => k.id === id);
  if (place !== undefined) keyPlaceChat(memory).answer(place, answer);
}

const keyPlaceChat = (memory: Memory) => new KeyPlaceChat(landmarks(memory), agent(memory).messages);

/**
 * Puts each due key place question and place question in the chat once and removes messages with
 * nothing behind them; returns the questions still waiting for an answer (docs/key-places-design.md,
 * 6.1; docs/place-kinds-design.md, 4). A place question is asked only while no key place question
 * is open, and no key place question while a place question is.
 */
export function syncKeyPlaceChat(memory: Memory, result: KeyPlacesResult = keyPlacesOf(memory), places: PlacesNow = placesOf(memory, undefined, result)): ChatQuestion[] {
  const chat = keyPlaceChat(memory);
  const placeChat = placeChatOf(memory);
  chat.sync(result, placeChat.open(places) === null);
  const keyPlaceQuestions = chat.open(result);
  const placeQuestion = placeChat.sync(places, keyPlaceQuestions.length > 0);
  const questions: ChatQuestion[] = placeQuestion === null ? keyPlaceQuestions : [...keyPlaceQuestions, placeQuestion];
  // The list OX offered after a typed sentence goes last, so its chips are the ones showing.
  const offer = kindOffers.get(memory);
  if (offer === undefined) return questions;
  const offered = placeQuestion?.merchantId === offer.merchantId ? null : placeChat.offered(places, offer.merchantId, offer.messageId);
  if (offered === null) {
    kindOffers.delete(memory);
    return questions;
  }
  return [...questions, offered];
}

/**
 * The list of kinds OX is offering after "X is a …" with a kind it has no word for
 * (docs/place-kinds-design.md, section 4.1): the place and OX's line. Kept only while the app runs;
 * it ends with an answer, with the person's next message, or when its line or place is gone.
 */
const kindOffers = new Map<Memory, { merchantId: string; messageId: string }>();

/**
 * Reads a typed message by fixed rules before OX is asked (section 4.1). True when it said what
 * kind a place is, or named a kind OX has no word for: the exchange is then in the chat, recorded
 * or not, and the model is not asked. False for anything else, with nothing written.
 */
export function tellPlace(memory: Memory, text: string): boolean {
  const offer = kindOffers.get(memory);
  kindOffers.delete(memory);
  const told = placeChatOf(memory).tell(placesOf(memory), text, offer?.merchantId ?? null);
  if (told === null) return false;
  if (told.offer !== null) kindOffers.set(memory, { merchantId: told.merchantId, messageId: told.offer });
  return true;
}

/** A question in the chat waiting for an answer: about a key place, or about what a place is. */
export type ChatQuestion = OpenQuestion | PlaceQuestion;

/** Proposals and answers about places in one memory (docs/place-kinds-design.md). */
export const placeStore = (memory: Memory) => new PlaceUnderstandingStore(store(memory), clockFor(memory));
const placeChatOf = (memory: Memory) => new PlaceChat(placeStore(memory), agent(memory).messages);

/** The landmark each place is linked to, and the observations the link rests on. */
function placeLandmarks(memory: Memory, result: KeyPlacesResult): PlaceLandmarks {
  if (memory === 'sample') return new Map(Object.entries(result.landmarkOf).map(([id, l]) => [id, { name: l.name, observationIds: [] }]));
  const out = new Map<string, { name: string; observationIds: string[] }>();
  for (const pin of visits().pins().values()) {
    const landmark = result.landmarkOf[pin.merchantId];
    const found = landmark === undefined ? null : landmarks('personal').forCell(pin);
    if (landmark !== undefined && found !== null) out.set(pin.merchantId, { name: landmark.name, observationIds: [...pin.observationIds, found.observationId] });
  }
  return out;
}

/**
 * The places of one memory as they stand now: evidence, proposals, answers and due questions.
 * Personal memory reads its paid visits; the sample has none and is never proposed about.
 */
export function placesOf(memory: Memory, entries = new IntelligenceRepository(store(memory)).snapshot(), result = keyPlacesOf(memory, entries)): PlacesNow {
  const paidVisits = memory === 'personal' ? visits().paidVisits() : new Map();
  return readPlaces(placeStore(memory), { entries, paidVisits, landmarks: placeLandmarks(memory, result) }, SHOW_UNASKED_HIGH);
}

/** Yes, Not sure or a chosen kind for a place; with its question open, the exchange goes in the chat. */
export function answerPlaceKind(memory: Memory, merchantId: string, answer: KindAnswer): void {
  const chat = placeChatOf(memory);
  const places = placesOf(memory);
  // A chip of the list OX offered after a typed sentence: the same record, with the exchange in the chat.
  if (kindOffers.get(memory)?.merchantId === merchantId) {
    kindOffers.delete(memory);
    if (answer === 'NOT_SURE') chat.leaveAsIs(places, merchantId);
    else chat.answerKind(places, merchantId, answer, '');
    return;
  }
  chat.answerKind(places, merchantId, answer);
}

/** The name on the sign; null is Skip, the card name keeps the card name, an invalid name is ignored. */
export function answerPlaceName(memory: Memory, merchantId: string, name: string | null): void {
  placeChatOf(memory).answerName(placesOf(memory), merchantId, name);
}

/** "Forget this": deletes what the person said and what OX proposed; asks again only after newer evidence. */
export function forgetPlaceDescription(memory: Memory, merchantId: string): void {
  const basis = placesOf(memory).bases.find((b) => b.merchantId === merchantId);
  if (basis !== undefined) placeStore(memory).forget(basis);
}

/** "Use the card name": deletes the name the person gave. */
export function useCardName(memory: Memory, merchantId: string): void {
  const basis = placesOf(memory).bases.find((b) => b.merchantId === merchantId);
  if (basis !== undefined) placeStore(memory).useCardName(basis);
}

/** When each place proposal was asked for in this app session, for the daily cap. */
const proposalAsks: number[] = [];

/**
 * The model's checked proposal for a place's pack, thinking first (core/agent/places.ts). One the
 * person's own request stopped (ModelCancelledError) is PROPOSAL_CANCELLED: the runner then stores
 * nothing, doesn't count it and asks again on its next run.
 */
const proposeWith: ProposePlace = async (pack) => {
  try {
    return await proposePlace(deviceModel, pack);
  } catch (e) {
    if (e instanceof ModelCancelledError) return PROPOSAL_CANCELLED;
    throw e;
  }
};

let placeProposals: PlaceProposalRunner | null = null;

/**
 * Whether the chat or the Model check screen is showing. The person comes first: while one is, no place is proposed, and a
 * run stops before its next place (a proposal already thinking is cancelled by the model module
 * as soon as the person asks).
 */
let chatOpen = false;
export function setChatOpen(open: boolean): void {
  chatOpen = open;
}

/**
 * Asks the model what each changed, unanswered place is, one at a time, after the daily check.
 * Personal memory only. Without the model nothing happens (guardrail 12). Resolves with how many
 * proposals were stored.
 */
export function proposePlaces(): Promise<number> {
  if (chatOpen) return Promise.resolve(0);
  // At most 5 places a day, so a backlog never keeps the model thinking for long (the rest wait).
  // Today's stored proposals count too, so restarting the app doesn't reopen the day's allowance.
  const now = systemClock.now();
  let stored: number[] = [];
  try {
    stored = placeStore('personal').records().proposals.map((p) => p.atMillis);
  } catch {
    stored = [];
  }
  const left = Math.min(placeProposalsLeftToday(proposalAsks, now, systemClock.zone), placeProposalsLeftToday(stored, now, systemClock.zone));
  if (left === 0) return Promise.resolve(0);
  placeProposals ??= new PlaceProposalRunner(
    placeStore('personal'),
    () => placesOf('personal'),
    () => modelAvailability() === 'available',
    proposeWith,
    systemClock.zone,
    // Each finished ask counts towards the day's 5, whatever the model replied; a cancelled one doesn't.
    { paused: () => chatOpen, onAsked: () => proposalAsks.push(systemClock.now()) },
  );
  return placeProposals.run(left);
}

/** How long after launch, foregrounding or leaving the chat proposals wait, so the Home card goes first. */
export const PROPOSALS_DELAY_MS = 15_000;
let soon: ReturnType<typeof setTimeout> | null = null;

/**
 * Proposes a little later: after PROPOSALS_DELAY_MS and once the Home briefing asked of the model
 * meanwhile has its answer, and only if the chat isn't open then. A newer call replaces a waiting one.
 */
export function proposePlacesSoon(delayMs: number = PROPOSALS_DELAY_MS): Promise<number> {
  if (soon !== null) clearTimeout(soon);
  return new Promise<number>((resolve) => {
    soon = setTimeout(() => {
      soon = null;
      const home = briefings.get('personal')?.text ?? Promise.resolve(null);
      void home
        .catch(() => null)
        .then(() => (chatOpen ? 0 : proposePlaces()))
        .then(resolve, () => resolve(0));
    }, delayMs);
  });
}

/** "Forget this" for a key place that exists now: deletes its answer and asks again only after a newer purchase. */
export function forgetKeyPlace(memory: Memory, id: string): void {
  const place = keyPlacesOf(memory).keyPlaces.find((k) => k.id === id);
  if (place !== undefined) landmarks(memory).forget(place);
}

let landmarkLookup: LandmarkLookupRunner | null = null;

/**
 * Finds the landmarks near each anchor through Apple Maps (docs/key-places-design.md, section 4).
 * Personal memory only; runs after the daily check without blocking it; resolves with how many
 * cells got an answer.
 */
export function lookupLandmarks(): Promise<number> {
  landmarkLookup ??= new LandmarkLookupRunner(
    landmarks('personal'),
    new LandmarkLookupAudit(store('personal'), systemClock, newId),
    systemClock,
    () => ({ recording: OxLocation.status().enabled, keyPlacesOn: OxPlaces.landmarksEnabled() }),
    placeCells,
    (decision, latE4, lonE4) => OxPlaces.nearbyLandmarks(decision, latE4, lonE4),
    (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  );
  return landmarkLookup.run();
}

/**
 * Records the Apple Pay purchases the App Intent queued, into personal memory only. Each one is
 * validated by the deterministic core; recorded or held for review, it then leaves the inbox. One the
 * core cannot read stays in the inbox, unrecorded, so Home can show it with the reason until the user
 * dismisses it. A purchase that fails to store stays queued and is retried on the next trigger.
 */
export function ingestWallet(): void {
  const done: string[] = [];
  for (const p of OxIntents.pendingPurchases()) {
    if (p.kind === 'message') continue;
    try {
      const result = validateWalletPurchase({ merchant: p.merchant, amount: p.amount, receivedAtMillis: p.receivedAt });
      if (result.kind !== 'purchase') continue;
      recorder().recordWallet(p.id, result.value);
      done.push(p.id);
    } catch {
      // Kept for the next trigger.
    }
  }
  if (done.length > 0) OxIntents.removePurchases(done);
}

/** Apple Pay purchases OX could not read, newest first, each with why. They exist only in the inbox. */
export function unreadPurchases(): UnreadPurchase[] {
  const unread: UnreadPurchase[] = [];
  for (const p of OxIntents.pendingPurchases()) {
    if (p.kind === 'message') continue;
    const result = validateWalletPurchase({ merchant: p.merchant, amount: p.amount, receivedAtMillis: p.receivedAt });
    if (result.kind === 'unresolved') {
      unread.push({
        id: p.id,
        merchant: p.merchant,
        amount: p.amount,
        receivedAt: p.receivedAt,
        reason: describeWalletReason(result.reason),
        emptyFields: isBlank(p.merchant) || isBlank(p.amount),
      });
    }
  }
  return unread.reverse();
}

/** "Dismiss": deletes an unread purchase from the inbox; nothing else refers to it. */
export function forgetUnread(id: string): void {
  OxIntents.removePurchases([id]);
}

/**
 * Reads the queued bank text messages with OX's on-device model, into personal memory only. The
 * model only proposes; the core validates, and a valid purchase is recorded at reduced confidence (a
 * new place still waits for the user). Read or rejected, the message text then leaves the inbox.
 * While the model is unavailable, messages wait in the inbox, never read by any other means.
 */
let reading: Promise<void> | null = null;
export function ingestMessages(): Promise<void> {
  reading ??= (async () => {
    const done: string[] = [];
    for (const p of OxIntents.pendingPurchases()) {
      if (p.kind !== 'message') continue;
      try {
        const proposal = await deviceModel.proposePurchase(MESSAGE_INSTRUCTIONS, p.text);
        if (proposal === null) break;
        const result = validateMessagePurchase(p.text, proposal, p.receivedAt);
        if (result.kind === 'purchase') recorder().recordMessage(p.id, result.value);
        done.push(p.id);
      } catch {
        // Kept for the next trigger.
      }
    }
    if (done.length > 0) OxIntents.removePurchases(done);
  })().finally(() => {
    reading = null;
  });
  return reading;
}

/**
 * Local subscriptions in one memory. Receipts are LOCAL_PREVIEW only; the Privacy Gate has no
 * protocol enabled, so nothing here can reach a merchant.
 */
export const leads = (memory: Memory) =>
  new LeadConsentRepository(store(memory), deviceCipher, clockFor(memory), new DeterministicPrivacyGate(clockFor(memory)), newId);

/** The subscription offer for an entry, if its merchant is a partner and the evidence qualifies. */
export function leadMatchFor(memory: Memory, entry: IntelligenceEntry): LeadMatch | null {
  for (const partner of partnersFor(memory === 'sample', entry, verifiedCatalog())) {
    const match = matchLead(entry, partner, memory === 'sample');
    if (match !== null) return match;
  }
  return null;
}

/** Withdraws subscriptions whose merchant no longer qualifies (deletion propagates). Idempotent. */
export function reconcileLeads(memory: Memory, entries: readonly IntelligenceEntry[]): void {
  const matched = new Set<string>();
  for (const entry of entries) {
    const match = leadMatchFor(memory, entry);
    if (match !== null) matched.add(`${entry.merchant.id}|${match.partner.id}`);
  }
  leads(memory).withdrawUnmatched(matched);
}

const memoryOf = (value: string): Memory => (value === 'sample' ? 'sample' : 'personal');

/**
 * Handles replies, taps and background refreshes queued by the native module, then tells iOS they
 * finished. Each failure is contained so one bad item cannot block the rest.
 */
export async function handleNativeWork(onOpen: (memory: Memory) => void): Promise<void> {
  const work = OxNotifications.takeResponses();
  for (const item of work) {
    try {
      if (item.action === 'refresh') await dailyCheck();
      else if (item.action === 'reply') await agent(memoryOf(item.memory)).notifications.onReply(item.text);
      else onOpen(memoryOf(item.memory));
    } catch {
      // Left for the next trigger; the conversation itself stays consistent.
    }
  }
  if (work.length > 0) OxNotifications.finishResponses();
}
