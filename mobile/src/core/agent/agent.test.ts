/** Behaviour of the agent, ported from the Kotlin AgentConversationTest and AgentNotificationsTest. */
import type { IntelligenceEntry, NegativeEventSeverity, RelationshipState, SignalSource } from '../model';
import { fixedClock } from '../time';
import { AgentConversation, type ConversationStore } from './conversation';
import { validateDraft, type AgentMessage, type AgentMessageDraft, type AgentMessageKind } from './message';
import { AgentNotifications, type MessagePoster } from './notifications';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-03-27T08:00:00Z');

function entry(
  id: string,
  name: string,
  { state = 'REGULAR', severity = null, confidence = 0.9, source = 'SYNTHETIC' }: {
    state?: RelationshipState;
    severity?: NegativeEventSeverity | null;
    confidence?: number;
    source?: SignalSource;
  } = {},
): IntelligenceEntry {
  const last = NOW - 35 * DAY;
  const obs = [1, 2, 3].map((i) => `${id}-obs-${i}`);
  return {
    merchant: { id, displayName: name, normalizedName: name.toUpperCase(), category: null, externalRef: null, resolutionConfidence: 0.9, userConfirmed: false },
    relationship: {
      id: `rel-${id}`,
      merchantId: id,
      firstSeenAtMillis: last - 60 * DAY,
      lastSeenAtMillis: last,
      relationshipType: 'REGULAR',
      state,
      confidence,
      updatedAtMillis: NOW,
      features: { eventCount30d: 0, eventCount90d: 8, eventCount365d: 8, medianIntervalHours: 168, intervalMadHours: 6, dominantDayOfWeek: 5, regularityScore: 0.8 },
      observationIds: obs,
    },
    events: [],
    observations: obs.map((o) => ({
      candidate: { id: o, source, occurredAtMillis: last, sourcePackage: null, normalized: {}, confidence: 0.9, sensitivity: 'PERSONAL' },
      receivedAtMillis: last,
    })),
    negativeEvent:
      severity === null
        ? null
        : {
            id: `neg-${id}`,
            merchantId: id,
            expectedAtMillis: last + 7 * DAY,
            evaluatedAtMillis: NOW,
            expectedIntervalHours: 168,
            gapHours: 672,
            confidence: 0.9,
            severity,
            observationIds: [`${id}-neg`],
          },
  };
}

/** In-memory store, like the Kotlin test Store; `at` is the creation time of appended messages. */
class Store implements ConversationStore {
  all: AgentMessage[] = [];
  at = NOW;
  notified = new Set<string>();

  messages = () => [...this.all];
  recent = (limit: number) => this.all.slice(-limit);
  unnotified = (kinds: readonly AgentMessageKind[], since: number) =>
    this.all.filter((m) => m.role === 'AGENT' && kinds.includes(m.kind) && !this.notified.has(m.id) && m.createdAtMillis >= since);
  markNotified(id: string) {
    if (this.notified.has(id)) throw new Error('notified twice');
    this.notified.add(id);
  }
  append(drafts: readonly AgentMessageDraft[]) {
    drafts.forEach(validateDraft);
    const topics = new Set(this.all.flatMap((m) => (m.topic === null ? [] : [m.topic])));
    for (const d of drafts) {
      if (d.topic != null && topics.has(d.topic)) continue;
      if (d.topic != null) topics.add(d.topic);
      this.all.push({
        id: `m${this.all.length}`,
        role: d.role,
        kind: d.kind,
        text: d.text,
        merchantId: d.merchantId ?? null,
        topic: d.topic ?? null,
        modelPhrased: d.modelPhrased ?? false,
        createdAtMillis: this.at,
      });
    }
  }
}

const conversation = (entries: IntelligenceEntry[], store = new Store(), at = NOW, sample = true) =>
  new AgentConversation(store, { snapshot: () => entries }, fixedClock(at), sample);

describe('AgentConversation', () => {
  it('nudges by severity, never twice for one negative event, at most once a day', () => {
    const store = new Store();
    const entries = [
      entry('a', 'Alpha Bakery', { state: 'AT_RISK', severity: 'MEDIUM' }),
      entry('b', 'Coffee Lab', { state: 'LAPSED', severity: 'HIGH' }),
      entry('c', 'Corner Shop', { state: 'AT_RISK', severity: 'LOW' }),
    ];
    conversation(entries, store).refresh();
    const nudges = () => store.all.filter((m) => m.kind === 'NUDGE');
    expect(nudges().map((m) => m.text)).toEqual([
      "It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.",
    ]);
    const before = store.all.length;
    conversation(entries, store, NOW + 23 * HOUR).refresh();
    expect(store.all).toHaveLength(before);
    store.at = NOW + 25 * HOUR;
    conversation(entries, store, NOW + 25 * HOUR).refresh();
    conversation(entries, store, NOW + 50 * HOUR).refresh();
    expect(nudges().map((m) => m.topic)).toEqual(['nudge:neg-b', 'nudge:neg-a']);
  });

  it('says nothing proactively from unreliable evidence', () => {
    const store = new Store();
    conversation([entry('a', 'Alpha Bakery', { severity: 'HIGH', confidence: 0.5 })], store).refresh();
    expect(store.all).toEqual([]);
  });

  it('sends a weekly digest, ordered, limited and one merchant per message', () => {
    const store = new Store();
    const entries = [
      entry('r', 'Regular Deli'),
      entry('l', 'Lapsed Gym', { state: 'LAPSED' }),
      entry('k', 'Risky Cafe', { state: 'AT_RISK' }),
      entry('n', 'New Books', { state: 'NEW' }),
      entry('o', 'Odd Florist', { state: 'OCCASIONAL' }),
      entry('d', 'Dormant Bar', { state: 'DORMANT' }),
    ];
    conversation(entries, store).refresh();
    const digest = store.all.filter((m) => m.kind === 'DIGEST');
    expect(digest[0]!.text).toBe("Your weekly summary: 5 routines I'm following.");
    expect(digest[0]!.merchantId).toBeNull();
    expect(digest.slice(1).map((m) => m.merchantId)).toEqual(['k', 'l', 'r', 'o', 'n']);
    expect(digest[1]!.text).toBe('Risky Cafe: at risk, 0 purchases in the last 30 days.');
    conversation(entries, store, NOW + 6 * DAY).refresh();
    expect(store.all.filter((m) => m.kind === 'DIGEST')).toHaveLength(6);
    store.at = NOW + 7 * DAY;
    conversation(entries, store, NOW + 7 * DAY).refresh();
    expect(store.all.filter((m) => m.kind === 'DIGEST')).toHaveLength(12);
  });

  it('grounds answers, prefers the most specific name and flags weak evidence', () => {
    const store = new Store();
    const agent = conversation(
      [entry('b', 'Coffee Lab', { state: 'LAPSED' }), entry('c', 'Coffee Lab Annex'), entry('w', 'Weak Shop', { confidence: 0.5 })],
      store,
    );
    agent.ask('How often do I go to the gym?');
    agent.ask('what about coffee lab annex');
    agent.ask('Tell me about Coffee');
    agent.ask('And weak shop?');
    agent.ask('   Coffee Lab?  ');
    expect(store.all.filter((m) => m.role === 'AGENT').map((m) => m.text)).toEqual([
      'Which merchant do you mean? Use its name as it appears in your timeline.',
      'Coffee Lab Annex: regular. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.',
      'Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.',
      "I don't have enough reliable evidence about Weak Shop yet.",
      'Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.',
    ]);
    // Questions are stored trimmed (Kotlin whitespace) and never bound to a merchant.
    expect(store.all.filter((m) => m.role === 'USER').at(-1)!.text).toBe('Coffee Lab?');
    expect(store.all.filter((m) => m.role === 'USER').every((m) => m.merchantId === null)).toBe(true);
  });

  it('asks for clarification when a name matches several merchants', () => {
    const store = new Store();
    conversation([entry('b', 'Coffee Lab'), entry('x', 'Coffee Lab')], store).ask('coffee lab?');
    expect(store.all.at(-1)!.text).toBe('That matches more than one merchant. Use the full name, please.');
  });

  it('rejects blank and over-long questions', () => {
    expect(() => conversation([]).ask('   ')).toThrow(RangeError);
    expect(() => conversation([]).ask('x'.repeat(501))).toThrow(RangeError);
    expect(() => conversation([]).ask(` ${'x'.repeat(500)} `)).not.toThrow();
  });
});

class Shade implements MessagePoster {
  shown: [string[], string][] = [];
  constructor(public fail = false) {}
  async post(thread: readonly AgentMessage[], newest: AgentMessage) {
    if (this.fail) throw new Error('notifications blocked');
    this.shown.push([thread.map((m) => m.text), newest.text]);
  }
}

describe('AgentNotifications', () => {
  const entries = [entry('b', 'Coffee Lab', { state: 'LAPSED', severity: 'HIGH', source: 'TRANSACTION_NOTIFICATION' })];
  const agent = (store: Store) => conversation(entries, store, NOW, false);
  const notifications = (store: Store, shade: Shade, since: number | null = NOW - 60_000) =>
    new AgentNotifications(agent(store), store, () => since, shade, fixedClock(NOW));

  it('shows proactive messages once each after the opt-in', async () => {
    const store = new Store();
    agent(store).refresh();
    const shade = new Shade();
    const n = notifications(store, shade);
    expect(await n.postPending()).toBe(3);
    expect(await n.postPending()).toBe(0);
    expect(shade.shown.map(([, newest]) => newest)).toEqual([
      "It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.",
      "Your weekly summary: 1 routine I'm following.",
      'Coffee Lab: lapsed, 0 purchases in the last 30 days.',
    ]);
    expect(shade.shown.every(([thread, newest]) => thread.includes(newest))).toBe(true);
  });

  it('shows nothing while off or for history before the opt-in', async () => {
    const store = new Store();
    agent(store).refresh();
    const shade = new Shade();
    expect(await notifications(store, shade, null).postPending()).toBe(0);
    await notifications(store, shade, null).welcome();
    await notifications(store, shade, null).onReply('Coffee Lab?');
    expect(await notifications(store, shade, NOW + 1000).postPending()).toBe(0);
    expect(shade.shown).toEqual([]);
    expect(store.all).toHaveLength(3);
  });

  it('retries after a failure', async () => {
    const store = new Store();
    agent(store).refresh();
    const shade = new Shade(true);
    expect(await notifications(store, shade).postPending()).toBe(0);
    expect(store.notified.size).toBe(0);
    shade.fail = false;
    expect(await notifications(store, shade).postPending()).toBe(3);
  });

  it('welcomes once per opt-in and answers replies in the notification', async () => {
    const store = new Store();
    const shade = new Shade();
    const n = notifications(store, shade);
    await n.welcome();
    expect(shade.shown[0]![1].startsWith("I'll message you here")).toBe(true);
    await n.welcome();
    expect(store.all.filter((m) => m.kind === 'NOTE')).toHaveLength(1);
    await n.onReply('  How am I doing with Coffee Lab? ');
    expect(shade.shown.at(-1)![1]).toBe(
      'Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.',
    );
    expect(shade.shown.at(-1)![0]).toContain('How am I doing with Coffee Lab?');
    await n.onReply('   ');
    expect(store.all.filter((m) => m.kind !== 'NUDGE' && m.kind !== 'DIGEST').map((m) => m.role)).toEqual(['AGENT', 'USER', 'AGENT']);
  });
});
