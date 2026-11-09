import {
  AgentConversation,
  AgentNotifications,
  composeBriefing,
  factPlaces,
  factsFor,
  MESSAGE_INSTRUCTIONS,
  NO_KEY_PLACES,
  type KeyPlaceFacts,
} from '@/core/agent';
import { matchLead, type LeadMatch } from '@/core/leads';
import type { IntelligenceEntry } from '@/core/model';
import { DeterministicPrivacyGate, type MapDisplayDecision } from '@/core/privacy';
import { validateMessagePurchase } from '@/core/transactions/message';
import { describeWalletReason, validateWalletPurchase } from '@/core/transactions/wallet';
import type { Clock } from '@/core/time';
import { fixedClock } from '@/core/time';
import { openDeviceLifeGraph } from '@/data/expo-sqlite';
import { LeadConsentRepository } from '@/data/leads';
import { partnersFor } from '@/data/partners';
import { PurchaseRecorder } from '@/data/purchases';
import { MapDisplayCheck } from '@/data/map-display';
import { PlaceLookupAudit, PlaceLookupRunner } from '@/data/place-lookup';
import { KeyPlaceChat, LandmarkLookupAudit, LandmarkLookupRunner, LandmarkStore, readKeyPlaces } from '@/data/landmarks';
import type { KeyPlaceAnswer, KeyPlacesResult, OpenQuestion } from '@/core/visits';
import { VisitStore } from '@/data/visits';
import { AgentConversationRepository, HabitRecomputation, IntelligenceRepository, ObservationRepository } from '@/data/repositories';
import { SAMPLE_EVALUATED_AT, sampleKeyPlaces } from '@/data/sample';
import type { Sql } from '@/data/sql';
import { notificationPoster, OxNotifications, type Memory } from '@/platform/notifications';
import { verifiedCatalog } from '@/platform/catalog';
import { deviceCipher } from '@/platform/cipher';
import { deviceModel } from '@/platform/model';
import { OxPlaces } from '@/platform/places';
import { OxLocation } from '@/platform/visits';
import { OxIntents } from '@/platform/wallet';

/**
 * Which memory the app is showing. The Coffee Lab sample lives in its own database file, so viewing
 * or loading it never imports into, or deletes from, personal memory.
 */
export type { Memory };

/** An Apple Pay purchase the core could not read, as the automation passed it. */
export type UnreadPurchase = Readonly<{ id: string; merchant: string; amount: string; receivedAt: number; reason: string }>;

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
    const source = { snapshot: () => repo.snapshot(), keyPlaces: () => keyPlaceFacts(memory) };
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

/** OX's briefing over `entries` in its own words, or null to show the deterministic text. */
export function briefing(memory: Memory, entries: readonly IntelligenceEntry[]): Promise<string | null> {
  const clock = clockFor(memory);
  const now = clock.now();
  const sample = memory === 'sample';
  const keyPlaces = keyPlaceFacts(memory, [...entries]);
  const facts = factsFor(factPlaces(entries), now, sample, keyPlaces, clock.zone);
  const cached = briefings.get(memory);
  if (cached?.facts === facts) return cached.text;
  const text = composeBriefing(deviceModel, entries, now, sample, keyPlaces, clock.zone);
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
  await ingestMessages();
  new HabitRecomputation(store('personal'), systemClock).recomputeAll();
  visits().pruneUnmatched();
  landmarks('personal').prune(placeCells());
  reconcileLeads('personal', new IntelligenceRepository(store('personal')).snapshot());
  const { conversation, notifications } = agent('personal');
  conversation.refresh();
  await notifications.postPending();
}

export const recorder = () => new PurchaseRecorder(store('personal'), systemClock);

/** Visits live in personal memory only (docs/visits-design.md). */
export const visits = () => new VisitStore(store('personal'), systemClock);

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

/** "Delete all visits": stops recording, empties the inbox and deletes every stored visit and landmark lookup. */
export function deleteAllVisits(): number {
  OxLocation.stop();
  const n = visits().deleteAll();
  landmarks('personal').deleteLandmarks();
  return n;
}

/** Landmark lookups and key place answers in one memory (docs/key-places-design.md). */
export const landmarks = (memory: Memory) => new LandmarkStore(store(memory), clockFor(memory));

/** The anchor cells of personal memory now. */
/** Where key places are looked up: each place's map position, exact or from its one visit. */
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
 * Puts each due key place question in the chat once and removes key place messages with nothing
 * behind them; returns the questions still waiting for an answer (docs/key-places-design.md, 6.1).
 */
export function syncKeyPlaceChat(memory: Memory, result: KeyPlacesResult = keyPlacesOf(memory)): OpenQuestion[] {
  const chat = keyPlaceChat(memory);
  chat.sync(result);
  return chat.open(result);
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
      unread.push({ id: p.id, merchant: p.merchant, amount: p.amount, receivedAt: p.receivedAt, reason: describeWalletReason(result.reason) });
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
