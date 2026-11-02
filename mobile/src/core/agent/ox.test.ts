import type { IntelligenceEntry } from '../model';
import { fixedClock } from '../time';
import { AgentConversation, type ConversationStore } from './conversation';
import { validateDraft, type AgentMessage, type AgentMessageDraft } from './message';
import { BRIEFING_REQUEST, composeBriefing, factsFor, instructionsFor, OX_INSTRUCTIONS, validateAnswer, type OxModel } from './ox';

const DAY = 86_400_000;
const NOW = Date.parse('2026-03-27T08:00:00Z');

function entry(id: string, name: string, confidence = 0.9): IntelligenceEntry {
  const last = NOW - 35 * DAY;
  const obs = [1, 2, 3].map((i) => `${id}-obs-${i}`);
  return {
    merchant: { id, displayName: name, normalizedName: name.toUpperCase(), category: null, externalRef: null, resolutionConfidence: 0.9, userConfirmed: true },
    relationship: {
      id: `rel-${id}`,
      merchantId: id,
      firstSeenAtMillis: last - 60 * DAY,
      lastSeenAtMillis: last,
      relationshipType: 'REGULAR',
      state: 'LAPSED',
      confidence,
      updatedAtMillis: NOW,
      features: { eventCount30d: 0, eventCount90d: 8, eventCount365d: 8, medianIntervalHours: 168, intervalMadHours: 6, dominantDayOfWeek: 5, regularityScore: 0.8 },
      observationIds: obs,
    },
    events: [],
    observations: obs.map((o) => ({
      candidate: { id: o, source: 'WALLET_SHORTCUT', occurredAtMillis: last, sourcePackage: null, normalized: {}, confidence: 0.98, sensitivity: 'PERSONAL' },
      receivedAtMillis: last,
    })),
    negativeEvent: null,
  };
}

class Store implements ConversationStore {
  all: AgentMessage[] = [];
  messages = () => [...this.all];
  recent = (limit: number) => this.all.slice(-limit);
  unnotified = () => [];
  markNotified() {}
  append(drafts: readonly AgentMessageDraft[]) {
    drafts.forEach(validateDraft);
    for (const d of drafts) {
      this.all.push({
        id: `m${this.all.length}`,
        role: d.role,
        kind: d.kind,
        text: d.text,
        merchantId: d.merchantId ?? null,
        topic: d.topic ?? null,
        modelPhrased: d.modelPhrased ?? false,
        createdAtMillis: NOW,
      });
    }
  }
}

/** A stand-in for the on-device model that records what it was told. */
const model = (reply: string | null) => {
  const calls: { instructions: string; question: string }[] = [];
  const m: OxModel = {
    respond: async (instructions, question) => {
      calls.push({ instructions, question });
      return reply;
    },
    proposePurchase: async () => null,
  };
  return { m, calls };
};

const coffee = entry('coffee', 'Coffee Lab');
const bakery = entry('bakery', 'Alpha Bakery');

describe("OX's main prompt and facts", () => {
  it('tells OX who it is and what it must not do, then gives it only deterministic facts', () => {
    expect(OX_INSTRUCTIONS).toMatch(/^You are OX/);
    expect(OX_INSTRUCTIONS).toContain('Never invent places');
    expect(OX_INSTRUCTIONS).toContain('nothing leaves this iPhone');
    const facts = factsFor([coffee], NOW, false);
    expect(facts).toBe(
      '1 place, 1 with a learned routine:\n' +
        '- Coffee Lab: looks like you stopped going. Usually every 7 days. Last purchase 35 days ago. ' +
        '0 purchases in the last 30 days, 8 in 90 days and 8 in 365 days. 90% confident.',
    );
    expect(instructionsFor(facts)).toBe(`${OX_INSTRUCTIONS}\n\nFACTS:\n${facts}`);
    expect(factsFor([entry('weak', 'Weak Place', 0.5)], NOW, false)).toContain('Weak Place: still learning');
  });

  it('writes counts and days in plain English, so OX copies them right', () => {
    const learning = (lastSeen: number, purchases: number) => {
      const e = entry('new', 'New Place', 0.5);
      const events = Array.from({ length: purchases }, (_, i) => ({
        id: `ev${i}`,
        merchantId: 'new',
        occurredAtMillis: lastSeen,
        eventType: 'PURCHASE_AT_MERCHANT' as const,
        amountMinor: null,
        currency: null,
        confidence: 0.9,
        observationIds: [`new-obs-${i}`],
      }));
      return factsFor([{ ...e, relationship: { ...e.relationship, lastSeenAtMillis: lastSeen }, events }], NOW, false);
    };
    expect(learning(NOW - DAY, 1)).toContain('New Place: still learning, 1 purchase recorded so far, last bought 1 day ago.');
    expect(learning(NOW - 3 * DAY, 2)).toContain('2 purchases recorded so far, last bought 3 days ago.');
    expect(learning(NOW - 3_600_000, 1)).toContain('last bought today.');
  });
});

describe('validateAnswer', () => {
  const facts = factsFor([coffee], NOW, false);
  const check = (text: string, question = 'How is Coffee Lab?') => validateAnswer(text, question, facts, [coffee], [coffee, bakery]);

  it('accepts a grounded answer and ties it to the purchases it was given', () => {
    expect(check('  You usually go to Coffee Lab every 7 days, but your last visit was 35 days ago. ')).toEqual({
      role: 'AGENT',
      kind: 'ANSWER',
      text: 'You usually go to Coffee Lab every 7 days, but your last visit was 35 days ago.',
      merchantId: 'coffee',
      evidence: coffee.relationship.observationIds,
      modelPhrased: true,
    });
  });

  it.each([
    ['a number not in the facts', 'You went to Coffee Lab 12 times.'],
    ['a place it was not given', 'Coffee Lab and Alpha Bakery are both quiet.'],
    ['a link', 'See https://example.com for Coffee Lab.'],
    ['an empty answer', '   '],
    ['an over-long answer', 'Coffee Lab. '.repeat(60)],
  ])('rejects %s', (_, text) => {
    expect(check(text)).toBeNull();
  });

  it('allows numbers the person used in their question', () => {
    expect(check('I can’t tell whether 3 visits a week is normal for you yet.', 'Is 3 visits a week normal?')).not.toBeNull();
  });
});

describe('AgentConversation.askOx', () => {
  const ask = async (reply: string | null, entries: IntelligenceEntry[], question: string) => {
    const store = new Store();
    const { m, calls } = model(reply);
    await new AgentConversation(store, { snapshot: () => entries }, fixedClock(NOW), false, m).askOx(question);
    return { store, calls };
  };

  it("stores OX's validated answer about the place asked", async () => {
    const { store, calls } = await ask('Coffee Lab looks quiet: 35 days since your last purchase.', [coffee, bakery], 'How is Coffee Lab?');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.instructions).toContain('- Coffee Lab:');
    expect(calls[0]!.instructions).not.toContain('Alpha Bakery');
    expect(store.all.map((m) => [m.role, m.text, m.modelPhrased, m.merchantId])).toEqual([
      ['USER', 'How is Coffee Lab?', false, null],
      ['AGENT', 'Coffee Lab looks quiet: 35 days since your last purchase.', true, 'coffee'],
    ]);
  });

  it('answers a general question from every place', async () => {
    const { store, calls } = await ask('I follow Coffee Lab and Alpha Bakery.', [coffee, bakery], 'What do you follow?');
    expect(calls[0]!.instructions).toContain('Alpha Bakery');
    expect(store.all[1]).toMatchObject({ text: 'I follow Coffee Lab and Alpha Bakery.', modelPhrased: true });
  });

  it('falls back to the deterministic answer when the model is unavailable or invents', async () => {
    for (const reply of [null, 'You went to Coffee Lab 40 times.']) {
      const { store } = await ask(reply, [coffee], 'How is Coffee Lab?');
      expect(store.all[1]).toMatchObject({
        text: 'Coffee Lab: lapsed. 0 purchases in the last 30 days, 8 in 90 and 8 in 365. Last purchase 35 days ago.',
        modelPhrased: false,
      });
    }
  });

  it('keeps "not enough evidence" without asking the model', async () => {
    const { store, calls } = await ask('All good!', [entry('weak', 'Weak Place', 0.5)], 'How is Weak Place?');
    expect(calls).toEqual([]);
    expect(store.all[1]!.text).toBe("I don't have enough reliable evidence about Weak Place yet.");
  });
});

describe("OX's briefing", () => {
  it('asks the model about every place and keeps a validated answer', async () => {
    const { m, calls } = model('Coffee Lab has gone quiet; you usually buy there every week.');
    expect(await composeBriefing(m, [coffee, bakery], NOW, false)).toBe('Coffee Lab has gone quiet; you usually buy there every week.');
    expect(calls[0]!.question).toBe(BRIEFING_REQUEST);
    expect(calls[0]!.instructions).toContain('Coffee Lab');
    expect(calls[0]!.instructions).toContain('Alpha Bakery');
  });

  it('returns null without places, without the model, or when the answer invents', async () => {
    expect(await composeBriefing(model('Hello').m, [], NOW, false)).toBeNull();
    for (const reply of [null, 'You went to Coffee Lab 40 times.', 'Try Nowhere Cafe, see https://x.y']) {
      expect(await composeBriefing(model(reply).m, [coffee], NOW, false)).toBeNull();
    }
    const failing: OxModel = { respond: () => Promise.reject(new Error('refused')), proposePurchase: async () => null };
    expect(await composeBriefing(failing, [coffee], NOW, false)).toBeNull();
  });
});
