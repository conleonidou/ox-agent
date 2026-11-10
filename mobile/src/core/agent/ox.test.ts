import type { IntelligenceEntry } from '../model';
import { fixedClock } from '../time';
import { AgentConversation, type ConversationStore } from './conversation';
import { validateDraft, type AgentMessage, type AgentMessageDraft } from './message';
import {
  addsReason,
  BRIEFING_INSTRUCTIONS,
  BRIEFING_REQUEST,
  claimsUnlearnedRoutine,
  claimsUnstoredKind,
  composeBriefing,
  fitsHomeCard,
  factsFor,
  instructionsFor,
  OX_INSTRUCTIONS,
  stillLearning,
  validateAnswer,
  type KeyPlaceFacts,
  type OxModel,
} from './ox';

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
      'Today is Friday 27 March 2026.\n' +
        '1 place, 1 with a learned routine:\n' +
        '- Coffee Lab: looks like you stopped going. Usually every 7 days. Last purchase 35 days ago (Friday 20 February). ' +
        '0 purchases in the last 30 days, 8 in 90 days and 8 in 365 days. 90% confident.',
    );
    expect(instructionsFor(facts)).toBe(`${OX_INSTRUCTIONS}\n\nFACTS:\n${facts}`);
    expect(factsFor([entry('weak', 'Weak Place', 0.5)], NOW, false)).toContain('Weak Place: still learning');
  });

  it("dates today and each last purchase in the person's time zone", () => {
    // 23:30 UTC on Friday 27 March is already Saturday 28 March in Cyprus (UTC+2).
    const late = Date.UTC(2026, 2, 27, 23, 30);
    expect(factsFor([coffee], late, false)).toContain('Today is Friday 27 March 2026.');
    expect(factsFor([coffee], late, false, undefined, () => 120)).toContain('Today is Saturday 28 March 2026.');
    // A model that copies the date gets past the number check, since the date is in the facts.
    const facts = factsFor([coffee], NOW, false);
    expect(validateAnswer('Your last Coffee Lab purchase was on Friday 20 February.', 'When did I last go to Coffee Lab?', facts, [coffee], [coffee], false)).not.toBeNull();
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
    expect(learning(NOW - DAY, 1)).toContain('New Place: still learning, 1 purchase recorded so far, last bought 1 day ago (Thursday 26 March).');
    expect(learning(NOW - 3 * DAY, 2)).toContain('2 purchases recorded so far, last bought 3 days ago (Tuesday 24 March).');
    expect(learning(NOW - 3_600_000, 1)).toContain('last bought today.');
  });
});

describe('validateAnswer', () => {
  const facts = factsFor([coffee], NOW, false);
  const check = (text: string, question = 'How is Coffee Lab?') => validateAnswer(text, question, facts, [coffee], [coffee, bakery], false);

  it('refuses an answer with reasoning or chat markup in it', () => {
    expect(check('I should check the gap first.</think>You usually go to Coffee Lab every 7 days.')).toBeNull();
    expect(check('<think></think>You usually go to Coffee Lab every 7 days.')).toBeNull();
    expect(check('You usually go to Coffee Lab every 7 days.<|im_end|>')).toBeNull();
  });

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

  it('does not take a longer name for a shorter one it contains', () => {
    const annex = entry('annex', 'Coffee Lab Annex');
    const annexFacts = factsFor([annex], NOW, false);
    const draft = validateAnswer('Coffee Lab Annex was last visited 35 days ago.', 'How is Coffee Lab Annex?', annexFacts, [annex], [coffee, annex], false);
    expect(draft).toMatchObject({ merchantId: 'annex' });
    expect(validateAnswer('Coffee Lab Annex is quiet, and so is Coffee Lab.', 'How is Coffee Lab Annex?', annexFacts, [annex], [coffee, annex], false)).toBeNull();
  });
});

describe('a routine claimed for a place still being learned', () => {
  const weak = entry('weak', 'Kypros Pharmacy', 0.5);
  const fresh: IntelligenceEntry = { ...entry('fresh', 'Book Nook'), relationship: { ...entry('fresh', 'Book Nook').relationship, relationshipType: 'NEW', state: 'NEW' } };
  const claims = (text: string, given: IntelligenceEntry[] = [weak], known: IntelligenceEntry[] = [weak, coffee, fresh]) =>
    claimsUnlearnedRoutine(text, given, known, false);

  it('counts weak evidence and places that are not regulars yet as still learning', () => {
    expect([weak, fresh, coffee].map((e) => stillLearning(e, false))).toEqual([true, true, false]);
  });

  it.each([
    'You usually go to Kypros Pharmacy every 7 days.',
    'Kypros Pharmacy is a regular stop for you.',
    'You buy there weekly.',
    'I’m still learning, but you go there twice a week.',
    'You go there most weeks.',
    'You go to Kypros Pharmacy on Fridays, if not more often.',
    'Kypros Pharmacy is new. You usually go there in the mornings.',
    'You go to Coffee Lab and Kypros Pharmacy every week.',
  ])('refuses "%s"', (text) => {
    expect(claims(text)).toBe(true);
  });

  it.each([
    "I'm still learning Kypros Pharmacy: 3 purchases recorded so far, last bought 35 days ago.",
    "I haven't learned a routine for Kypros Pharmacy yet.",
    'It’s too early to say how often you go to Kypros Pharmacy.',
    "I can't tell whether Kypros Pharmacy is part of your routine yet, so ask me again in a week.",
    'Kypros Pharmacy is not a routine yet; I need more purchases.',
    'Your last purchase there was 1 day ago.',
  ])('accepts "%s"', (text) => {
    expect(claims(text)).toBe(false);
  });

  it('allows a routine for a learned place beside a place still being learned', () => {
    const all = [weak, coffee, fresh];
    expect(claims('You usually go to Coffee Lab every 7 days, but Kypros Pharmacy is still new.', all)).toBe(false);
    expect(claims('Book Nook is new. Coffee Lab you visit every week.', all)).toBe(false);
    expect(claims('Book Nook is new. You go there every week.', all)).toBe(true);
    // Without a name, a cadence must be about some place with a learned routine.
    expect(claims('You shop every week.', all)).toBe(false);
    expect(claims('You shop every week.', [weak, fresh])).toBe(true);
  });

  it('reads place names as names, not as words', () => {
    const regular = entry('rc', 'Regular Cafe', 0.5);
    const notJust = entry('nj', 'Not Just Pizza', 0.5);
    expect(claims('Regular Cafe is still new to me.', [regular], [regular])).toBe(false);
    expect(claims('You go to Not Just Pizza every week.', [notJust], [notJust])).toBe(true);
  });

  it('makes validateAnswer refuse the answer', () => {
    const facts = factsFor([weak], NOW, false);
    expect(validateAnswer('You usually go to Kypros Pharmacy every week.', 'How often do I go to Kypros Pharmacy?', facts, [weak], [weak], false)).toBeNull();
    expect(validateAnswer("I'm still learning Kypros Pharmacy.", 'How often do I go to Kypros Pharmacy?', facts, [weak], [weak], false)).toMatchObject({
      merchantId: 'weak',
      evidence: weak.relationship.observationIds,
      modelPhrased: true,
    });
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

  it('asks the model about a place still being learned, from that place alone, and keeps the answer uncertain', async () => {
    const weak = entry('weak', 'Weak Place', 0.5);
    const { store, calls } = await ask("I'm still learning Weak Place: 0 purchases recorded so far.", [weak, coffee], 'How is Weak Place?');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.instructions).toContain('- Weak Place: still learning');
    expect(calls[0]!.instructions).not.toContain('Coffee Lab');
    expect(store.all[1]).toMatchObject({ text: "I'm still learning Weak Place: 0 purchases recorded so far.", modelPhrased: true, merchantId: 'weak' });
  });

  it('falls back to "not enough evidence" when the model claims a routine for a place still being learned', async () => {
    for (const reply of [null, 'You usually go to Weak Place every week.']) {
      const { store } = await ask(reply, [entry('weak', 'Weak Place', 0.5)], 'How is Weak Place?');
      expect(store.all[1]).toMatchObject({ text: "I don't have enough reliable evidence about Weak Place yet.", modelPhrased: false, merchantId: 'weak' });
    }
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

  it('gives the Home card its own short brief, and keeps only a short headline', async () => {
    const { m, calls } = model('Coffee Lab has gone quiet; you usually buy there every week.');
    await composeBriefing(m, [coffee, bakery], NOW, false);
    expect(calls[0]!.instructions).toContain(BRIEFING_INSTRUCTIONS);
    expect(calls[0]!.instructions.indexOf(BRIEFING_INSTRUCTIONS)).toBeLessThan(calls[0]!.instructions.indexOf('FACTS:'));
    const listing = 'I see 2 places. Coffee Lab was last bought 35 days ago and Alpha Bakery was last bought 1 day ago, and I am still learning about both of them.';
    expect(await composeBriefing(model(listing).m, [coffee, bakery], NOW, false)).toBeNull();
  });

  it('measures a headline by sentences, words and places named', () => {
    expect(fitsHomeCard('Coffee Lab has gone quiet; you usually buy there every week.', [coffee, bakery])).toBe(true);
    expect(fitsHomeCard('One. Two. Three.', [coffee])).toBe(false);
    // The home card can't take a reply, so it never asks or says OX doesn't know (iPhone, 10 November 2026).
    expect(fitsHomeCard("I don't know yet; could you tell me the place I buy from most recently?", [coffee])).toBe(false);
    expect(fitsHomeCard('Which place matters most to you?', [coffee])).toBe(false);
    expect(fitsHomeCard('I do not know yet which place matters most.', [coffee])).toBe(false);
    expect(fitsHomeCard('Tell me more about Coffee Lab.', [coffee])).toBe(false);
    expect(fitsHomeCard(Array(31).fill('word').join(' '), [coffee])).toBe(false);
    expect(fitsHomeCard('Coffee Lab, Alpha Bakery and Coffee Lab Annex.', [coffee, bakery, entry('annex', 'Coffee Lab Annex')])).toBe(false);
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

describe('key places in the facts', () => {
  const zorbas = entry('zorbas', 'Zorbas Hod 1');
  const lab = entry('lab', 'Coffee Lab');
  const kiosk = entry('kiosk', 'Gate Kiosk');
  const ucy = { name: 'University of Cyprus', category: 'university', latE4: 351450, lonE4: 333800 } as const;
  const airport = { name: 'Larnaca International Airport', category: 'airport', latE4: 348750, lonE4: 336240 } as const;
  const links: Record<string, typeof ucy | typeof airport> = { zorbas: ucy, lab: ucy, kiosk: airport };
  const keyPlaces = (ucyAnswer: 'YES' | 'NO' | null, airportAnswer: 'YES' | 'NO' | null = null): KeyPlaceFacts => ({
    keyPlaces: [
      { landmark: ucy, places: [{ merchantId: 'zorbas', name: 'Zorbas Hod 1' }, { merchantId: 'lab', name: 'Coffee Lab' }], answer: ucyAnswer },
      { landmark: airport, places: [{ merchantId: 'kiosk', name: 'Gate Kiosk' }], answer: airportAnswer },
    ],
    landmarkOf: links,
  });
  const lines = (facts: string) => facts.split('\n').filter((l) => / near |spend time/.test(l));

  it('tells OX not to guess why someone goes somewhere', () => {
    expect(OX_INSTRUCTIONS).toContain('Never guess why someone goes somewhere, or what they do there. Say only what the facts say.');
  });

  it('gives a confirmed key place one line with its places, and other linked places a "near" line', () => {
    expect(lines(factsFor([zorbas, lab, kiosk, bakery], NOW, false, keyPlaces('YES')))).toEqual([
      '- University of Cyprus: a place you said you spend time. Nearby: Zorbas Hod 1, Coffee Lab.',
      '- Gate Kiosk is near Larnaca International Airport.',
    ]);
  });

  it('says only "near" for a key place that is declined or not answered, and nothing about the person', () => {
    for (const answer of ['NO', null] as const) {
      const facts = factsFor([zorbas, lab], NOW, false, keyPlaces(answer, answer));
      expect(lines(facts)).toEqual(['- Zorbas Hod 1 is near University of Cyprus.', '- Coffee Lab is near University of Cyprus.']);
      expect(facts).not.toMatch(/spend time|you said/);
    }
  });

  it('names only the places OX was given, and leaves out a key place none of them is near', () => {
    expect(lines(factsFor([lab], NOW, false, keyPlaces('YES', 'YES')))).toEqual(['- University of Cyprus: a place you said you spend time. Nearby: Coffee Lab.']);
    expect(lines(factsFor([bakery], NOW, false, keyPlaces('YES', 'YES')))).toEqual([]);
  });

  it('gives no distances, positions or times, and nothing without key places', () => {
    const extra = lines(factsFor([zorbas, kiosk], NOW, false, keyPlaces('YES'))).join(' ');
    expect(extra).not.toMatch(/\d{3,}|\bm\b|metres|km|ago|today|morning|day/);
    expect(factsFor([coffee], NOW, false, { keyPlaces: [], landmarkOf: {} })).toBe(factsFor([coffee], NOW, false));
  });

  describe('an answer that adds a reason or role', () => {
    const facts = factsFor([zorbas, lab], NOW, false, keyPlaces('YES'));
    const check = (text: string) => validateAnswer(text, 'Why do I go to Zorbas Hod 1?', facts, [zorbas, lab], [zorbas, lab], false);

    it.each([
      'You study at University of Cyprus, so you buy at Zorbas Hod 1.',
      'As a student, you often grab food at Zorbas Hod 1.',
      'You probably work at the university.',
      "You're working there, I think.",
      'You live near University of Cyprus.',
      'Zorbas Hod 1 is near where your classes are.',
      'You are staff at University of Cyprus.',
      'You buy at Zorbas Hod 1 before your lectures.',
    ])('refuses "%s"', (text) => {
      expect(addsReason(text, facts, [zorbas, lab])).toBe(true);
      expect(check(text)).toBeNull();
    });

    it.each([
      'Zorbas Hod 1 is near University of Cyprus, a place you said you spend time.',
      "I don't know why you go there. I only know it's near University of Cyprus.",
      'Coffee Lab and Zorbas Hod 1 are both near University of Cyprus.',
      // Ordinary words that tie the person to no key place.
      'You usually stop at Coffee Lab after work.',
      'Zorbas Hod 1 is a quick trip from University of Cyprus.',
      'Coffee Lab is near University of Cyprus, handy before a flight or a match.',
    ])('accepts "%s"', (text) => {
      expect(addsReason(text, facts, [zorbas, lab])).toBe(false);
      expect(check(text)).not.toBeNull();
    });

    it('reads place names as names, and checks only when the facts mention a key place', () => {
      const cafe = entry('biz', 'Business Cafe');
      const bizFacts = factsFor([cafe], NOW, false, { keyPlaces: [], landmarkOf: { biz: ucy } });
      expect(addsReason('Business Cafe is near University of Cyprus.', bizFacts, [cafe])).toBe(false);
      expect(addsReason('You study near Coffee Lab.', factsFor([coffee], NOW, false), [coffee])).toBe(false);
    });
  });

  it('reaches the model through AgentConversation and the briefing', async () => {
    const store = new Store();
    const { m, calls } = model('Zorbas Hod 1 is near University of Cyprus.');
    await new AgentConversation(store, { snapshot: () => [zorbas, lab], keyPlaces: () => keyPlaces(null) }, fixedClock(NOW), false, m).askOx('Why do I go to Zorbas Hod 1?');
    expect(calls[0]!.instructions).toContain('- Zorbas Hod 1 is near University of Cyprus.');
    expect(calls[0]!.instructions).not.toContain('Coffee Lab is near');
    expect(store.all[1]).toMatchObject({ text: 'Zorbas Hod 1 is near University of Cyprus.', modelPhrased: true, merchantId: 'zorbas' });

    const student = model('You are a student at University of Cyprus.');
    expect(await composeBriefing(student.m, [zorbas, lab], NOW, false, keyPlaces('YES'))).toBeNull();
    expect(student.calls[0]!.instructions).toContain('University of Cyprus: a place you said you spend time. Nearby: Zorbas Hod 1, Coffee Lab.');
  });
});

describe('a kind OX did not store (docs/place-kinds-design.md, section 5)', () => {
  const kids = entry('m-kids', 'Private Kindergarten Kids');
  const lab = entry('m-lab', 'Coffee Lab');
  const known = [kids, lab];
  const understood = (kind: 'education' | 'other' | 'cafe', probably = false) => [{ merchantId: 'm-kids', kind, probably, knownAs: null, proposal: null, observationIds: [] }];
  const plain = factsFor(known, NOW, false);
  const asOther = factsFor(known, NOW, false, undefined, undefined, understood('other'));
  const asEducation = factsFor(known, NOW, false, undefined, undefined, understood('education'));
  const OWNER_QUESTION = 'Private Kindergarten Kids is a Kids School';
  const MODEL_REPLY = 'I see that Private Kindergarten Kids is a kids school. I haven’t learned how you use it yet.';

  it("refuses the reply the owner got: the kind was never stored, 'something else' was", () => {
    expect(asOther).not.toContain('you said');
    expect(claimsUnstoredKind(MODEL_REPLY, asOther, known)).toBe(true);
    expect(validateAnswer(MODEL_REPLY, OWNER_QUESTION, asOther, [kids], known, false)).toBeNull();
    expect(validateAnswer(MODEL_REPLY, OWNER_QUESTION, plain, [kids], known, false)).toBeNull();
  });

  it('falls back to OX’s own line, so the chat never confirms it', async () => {
    const store = new Store();
    const model: OxModel = { respond: async () => MODEL_REPLY, proposePurchase: async () => null };
    const source = { snapshot: () => known, placeUnderstanding: () => understood('other') };
    await new AgentConversation(store, source, fixedClock(NOW), false, model).askOx(OWNER_QUESTION);
    const answer = store.all.at(-1)!;
    expect(answer.modelPhrased).toBe(false);
    expect(answer.text).not.toMatch(/school/i);
  });

  it('lets the same sentence through once the person recorded that kind', () => {
    expect(asEducation).toContain('- Private Kindergarten Kids: a place of education (you said).');
    expect(claimsUnstoredKind(MODEL_REPLY, asEducation, known)).toBe(false);
    expect(validateAnswer(MODEL_REPLY, OWNER_QUESTION, asEducation, [kids], known, false)).not.toBeNull();
    const probably = factsFor(known, NOW, false, undefined, undefined, understood('cafe', true));
    expect(claimsUnstoredKind('Private Kindergarten Kids is probably a coffee shop.', probably, known)).toBe(false);
  });

  it('catches the other ways of saying it, and a different kind from the stored one', () => {
    for (const text of [
      'Private Kindergarten Kids is a nursery.',
      'Got it. I’ll remember Private Kindergarten Kids as a kindergarten.',
      'Private Kindergarten Kids, a school, is still being learned.',
      'Thanks! Private Kindergarten Kids is indeed a private school.',
      'Coffee Lab is a café.',
    ]) {
      expect([text, claimsUnstoredKind(text, asOther, known)]).toEqual([text, true]);
    }
    expect(claimsUnstoredKind('Private Kindergarten Kids is a café.', asEducation, known)).toBe(true);
  });

  it('leaves ordinary answers alone', () => {
    for (const text of [
      // The name holds a kind word; a name is never read as words.
      'Private Kindergarten Kids is still being learned, with 3 purchases so far.',
      'You last bought from Private Kindergarten Kids 35 days ago.',
      'I don’t know yet whether Private Kindergarten Kids is a school.',
      'I can’t say if Private Kindergarten Kids is a kindergarten.',
      'Private Kindergarten Kids is not a café as far as I know.',
      'Coffee Lab is a place you have bought from 8 times.',
      'Coffee Lab is a regular stop for you.',
      'Your routine at Coffee Lab is quiet.',
    ]) {
      expect([text, claimsUnstoredKind(text, asOther, known)]).toEqual([text, false]);
    }
  });
});
