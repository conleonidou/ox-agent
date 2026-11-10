import { nodeSqlite } from '../../test/node-sqlite';
import { matchLead } from '../core/leads';
import { needsProposal, type PlaceEvidence, type PlaceProposal } from '../core/places';
import { fixedClock } from '../core/time';
import { validateWalletPurchase } from '../core/transactions/wallet';
import { KeyPlaceChat, LandmarkStore } from './landmarks';
import { PurchaseRecorder } from './purchases';
import { partnersFor } from './partners';
import { PlaceChat, PlaceProposalRunner, PlaceUnderstandingStore, PROPOSAL_CANCELLED, readPlaces, type ProposePlace, type RunnerOptions } from './place-understanding';
import { AgentConversationRepository, HabitRecomputation, IntelligenceRepository, ObservationRepository } from './repositories';
import { loadCoffeeLabSample, SAMPLE_EVALUATED_AT, SAMPLE_ID, SAMPLE_PROPOSAL, sampleKeyPlaces } from './sample';
import { openLifeGraph } from './schema';

const COFFEE = 'merchant-01';
const txn = (i: number) => `sample:${SAMPLE_ID}:txn-00${i}`;

/** The fictional sample: Coffee Lab, its key place, and its fixed proposal (a café, "Coffee Lab Ledra"). */
function setup(clockAt = SAMPLE_EVALUATED_AT) {
  const sql = openLifeGraph(nodeSqlite());
  loadCoffeeLabSample(sql);
  let at = clockAt;
  const clock = { now: () => at };
  let n = 0;
  const store = new PlaceUnderstandingStore(sql, clock);
  const messages = new AgentConversationRepository(sql, clock, () => `m${n++}`);
  const chat = new PlaceChat(store, messages);
  const landmarks = new LandmarkStore(sql, clock);
  const keyChat = new KeyPlaceChat(landmarks, messages);
  const entries = () => new IntelligenceRepository(sql).snapshot();
  const now = () => readPlaces(store, { entries: entries(), paidVisits: new Map(), landmarks: new Map() });
  /** Both chats as state syncs them, with no key place question in the way unless asked for. */
  const sync = (keyPlaces = false) => {
    const result = sampleKeyPlaces(landmarks, entries());
    const places = now();
    if (keyPlaces) keyChat.sync(result, chat.open(places) === null);
    const keyOpen = keyPlaces ? keyChat.open(result) : [];
    return { keyOpen, place: chat.sync(places, keyOpen.length > 0) };
  };
  const thread = () => messages.messages().map((m) => `${m.role} ${m.kind}: ${m.text}`);
  const observations = new ObservationRepository(sql, clock);
  const deletePurchase = (i: number) => {
    observations.delete(txn(i));
    new HabitRecomputation(sql, clock).recomputePending();
  };
  const tick = () => (at += 60_000);
  return { sql, store, messages, chat, now, sync, thread, deletePurchase, tick, entries, landmarks, keyChat };
}

describe('the place question in the chat', () => {
  it('asks once, with fixed text, from the stored proposal', () => {
    const { sync, thread, messages, now } = setup();
    const { place } = sync();
    sync();
    expect(thread()).toEqual(['AGENT QUESTION: I think Coffee Lab is a café. Is it?']);
    const [question] = messages.messages();
    expect(question!.merchantId).toBe(COFFEE);
    expect(question!.topic).toBe(`place-question:kind:${now().records.proposals[0]!.observationId}`);
    expect(place).toEqual({
      about: 'place',
      merchantId: COFFEE,
      messageId: question!.id,
      step: 'kind',
      cardName: 'Coffee Lab',
      asked: 'cafe',
      kinds: ['fuel', 'supermarket', 'pharmacy'],
      knownAs: 'Coffee Lab Ledra',
    });
    // Nothing is shown unasked while the gate is closed.
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: null, probably: false, knownAs: null, proposal: SAMPLE_PROPOSAL });
  });

  it('Yes records a fact, acknowledges it, and asks the name on the sign', () => {
    const { sync, chat, now, thread } = setup();
    sync();
    expect(chat.answerKind(now(), COFFEE, 'YES')).toBe(true);
    const { place } = sync();
    expect(thread()).toEqual([
      'AGENT QUESTION: I think Coffee Lab is a café. Is it?',
      'USER ANSWER: Yes',
      'AGENT ANSWER: Thanks. I’ll remember Coffee Lab as a café.',
      'AGENT QUESTION: What’s it called on the sign?',
    ]);
    expect(place).toMatchObject({ step: 'name', asked: 'cafe', knownAs: 'Coffee Lab Ledra', cardName: 'Coffee Lab' });
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'cafe', probably: false, knownAs: null });

    expect(chat.answerName(now(), COFFEE, 'Coffee Lab Ledra')).toBe(true);
    expect(sync().place).toBeNull();
    expect(thread().slice(4)).toEqual(['USER ANSWER: It’s called Coffee Lab Ledra', 'AGENT ANSWER: Thanks. I’ll call it Coffee Lab Ledra.']);
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'cafe', knownAs: 'Coffee Lab Ledra' });
  });

  it('writes the person’s words for each reply', () => {
    for (const [kind, name, words] of [
      ['bakery', 'Skip', ['No, it’s a bakery', 'Thanks. I’ll remember Coffee Lab as a bakery.', 'Skip', 'All right. I’ll keep the name on your card.']],
      ['other', 'card', ['No, it’s something else', 'Thanks. I’ll remember Coffee Lab isn’t any of those.', 'It’s called Coffee Lab', 'All right. I’ll keep calling it Coffee Lab.']],
    ] as const) {
      const { sync, chat, now, thread } = setup();
      sync();
      chat.answerKind(now(), COFFEE, kind);
      sync();
      chat.answerName(now(), COFFEE, name === 'Skip' ? null : ' coffee lab ');
      expect(sync().place).toBeNull();
      expect(thread().filter((_, i) => i !== 0 && i !== 3).map((t) => t.replace(/^\w+ \w+: /, ''))).toEqual(words);
      // Neither Skip nor the card name stores a name.
      expect(now().understandingOf[COFFEE]).toMatchObject({ kind, knownAs: null });
    }
  });

  it('Not sure asks again only after newer evidence', () => {
    const { sync, chat, now, thread, store, deletePurchase } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'NOT_SURE');
    expect(sync().place).toBeNull();
    expect(thread().slice(1)).toEqual(['USER ANSWER: Not sure', 'AGENT ANSWER: All right. I’ll ask again once I know more about it.']);
    expect(now().due).toEqual([]);
    expect(store.records().hidden).toHaveLength(1);
    // Losing a purchase is no newer evidence: still not asked, and the model isn't asked either.
    deletePurchase(5);
    expect(sync().place).toBeNull();
    expect(needsProposal(now().bases[0]!, now().records)).toBe(false);
  });

  it('ignores an invalid name, and Yes without an open question', () => {
    const { sync, chat, now, thread } = setup();
    expect(chat.answerKind(now(), COFFEE, 'YES')).toBe(false);
    sync();
    chat.answerKind(now(), COFFEE, 'YES');
    sync();
    expect(chat.answerName(now(), COFFEE, 'Shell <b>')).toBe(false);
    expect(thread()).toHaveLength(4);
  });

  it('asks no place question while a key place question is open, and none of those while it is', () => {
    const { sync, chat, now, thread, keyChat, landmarks, entries } = setup();
    const first = sync(true);
    expect(first.keyOpen).toHaveLength(1);
    expect(first.place).toBeNull();
    expect(thread()).toEqual(['AGENT QUESTION: You often buy near Ledra Hill University. Do you spend time there?']);
    keyChat.answer(sampleKeyPlaces(landmarks, entries()).keyPlaces[0]!, 'YES');
    const second = sync(true);
    expect(second.keyOpen).toEqual([]);
    expect(second.place).toMatchObject({ about: 'place', step: 'kind' });
    expect(chat.open(now())).not.toBeNull();
  });
});

describe('deletion and new evidence (guardrail 8)', () => {
  it('deleting a purchase removes the proposal’s question and the proposal', () => {
    const { sync, now, thread, deletePurchase, store } = setup();
    sync();
    deletePurchase(3);
    expect(now().understandingOf[COFFEE]).toBeUndefined();
    expect(sync().place).toBeNull();
    expect(thread()).toEqual([]);
    expect(store.prune(now().bases)).toBe(1);
    expect(store.records().proposals).toEqual([]);
  });

  it('keeps an answered question as history, and the answer, when evidence changes', () => {
    const { sync, chat, now, thread, deletePurchase } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'YES');
    deletePurchase(8);
    sync();
    // The question rested on the deleted purchase, so it goes; the answer and its acknowledgement stay.
    expect(thread()).toEqual(['USER ANSWER: Yes', 'AGENT ANSWER: Thanks. I’ll remember Coffee Lab as a café.']);
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'cafe', proposal: null });
  });

  it('Forget this deletes what the person said and what OX proposed, with their messages', () => {
    const { sync, chat, now, thread, store } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'YES');
    sync();
    chat.answerName(now(), COFFEE, 'Coffee Lab Ledra');
    store.forget(now().bases[0]!);
    expect(sync().place).toBeNull();
    expect(thread()).toEqual([]);
    expect(now().understandingOf[COFFEE]).toBeUndefined();
    expect(store.records()).toMatchObject({ proposals: [], descriptions: [] });
  });

  it('Use the card name deletes only the name, and its exchange', () => {
    const { sync, chat, now, thread, store } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'YES');
    sync();
    chat.answerName(now(), COFFEE, 'Coffee Lab Ledra');
    store.useCardName(now().bases[0]!);
    expect(sync().place).toBeNull();
    // The name question and its exchange go with the name; the kind answer stays.
    expect(thread()).toEqual(['AGENT QUESTION: I think Coffee Lab is a café. Is it?', 'USER ANSWER: Yes', 'AGENT ANSWER: Thanks. I’ll remember Coffee Lab as a café.']);
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'cafe', knownAs: null });
    // And the name isn't asked again.
    expect(now().due).toEqual([]);
  });

  it('everything about a place goes once its purchases are gone', () => {
    const { sync, chat, now, store, deletePurchase } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'YES');
    for (let i = 1; i <= 8; i++) deletePurchase(i);
    expect(now().bases).toEqual([]);
    store.prune(now().bases);
    expect(store.records()).toEqual({ proposals: [], descriptions: [], hidden: [] });
  });
});

describe('PlaceProposalRunner', () => {
  const proposal: PlaceProposal = { kind: 'cafe', confidence: 'low', because: ['name'], knownAs: '' };

  function runner(available: boolean, propose: ProposePlace, options: RunnerOptions = {}) {
    const s = setup();
    // Start from no proposal at all, as personal memory does.
    s.store.forget(s.now().bases[0]!);
    s.store.prune(s.now().bases);
    for (const h of s.store.records().hidden) new ObservationRepository(s.sql, fixedClock(SAMPLE_EVALUATED_AT)).delete(h.observationId);
    const packs: PlaceEvidence[] = [];
    const r = new PlaceProposalRunner(s.store, s.now, () => available, (pack) => (packs.push(pack), propose(pack)), undefined, options);
    return { ...s, r, packs };
  }

  it('does nothing without the model (guardrail 12)', async () => {
    const { r, packs, store } = runner(false, async () => proposal);
    expect(await r.run()).toBe(0);
    expect(packs).toEqual([]);
    expect(store.records().proposals).toEqual([]);
  });

  it('asks once per evidence, stores a proposal tied to its evidence, and re-proposes after new evidence', async () => {
    const { r, packs, store, now, deletePurchase } = runner(true, async () => proposal);
    expect(await r.run()).toBe(1);
    expect(packs[0]!.text).toBe(
      'name: Coffee Lab\namounts: 4.20 EUR; 4.20 EUR; 4.20 EUR; 4.20 EUR; 4.20 EUR; 4.20 EUR; 4.20 EUR; 4.20 EUR\ntimes: Fri 08:00; Fri 08:00; Fri 08:00; Fri 08:00; Fri 08:00; Fri 08:00; Fri 08:00; Fri 08:00',
    );
    expect(store.records().proposals[0]).toMatchObject({ merchantId: COFFEE, proposal, evidence: [1, 2, 3, 4, 5, 6, 7, 8].map(txn) });
    expect(await r.run()).toBe(0);
    deletePurchase(1);
    expect(now().understandingOf[COFFEE]).toBeUndefined();
    expect(await r.run()).toBe(1);
    expect(store.records().proposals).toHaveLength(1);
    expect(packs).toHaveLength(2);
  });

  it('stores nothing when the model gives nothing, or the evidence changed meanwhile', async () => {
    const empty = runner(true, async () => null);
    expect(await empty.r.run()).toBe(0);
    let s: ReturnType<typeof runner> | null = null;
    let calls = 0;
    s = runner(true, async () => {
      if (calls++ === 0) s!.deletePurchase(2);
      return proposal;
    });
    // The first proposal was built from evidence that changed meanwhile, so it is dropped and the
    // place is asked about again over the evidence as it is now.
    expect(await s.r.run()).toBe(1);
    expect(s.packs).toHaveLength(2);
    expect(s.store.records().proposals[0]!.evidence).not.toContain(txn(2));
  });
});

describe('PlaceProposalRunner puts the person first', () => {
  const proposal: PlaceProposal = { kind: 'cafe', confidence: 'low', because: ['name'], knownAs: '' };
  function fresh(propose: ProposePlace, options: RunnerOptions = {}) {
    const s = setup();
    s.store.forget(s.now().bases[0]!);
    for (const h of s.store.records().hidden) new ObservationRepository(s.sql, fixedClock(SAMPLE_EVALUATED_AT)).delete(h.observationId);
    let calls = 0;
    const r = new PlaceProposalRunner(s.store, s.now, () => true, (pack) => (calls++, propose(pack)), undefined, options);
    return { ...s, r, calls: () => calls };
  }

  it('starts nothing while paused (the chat is open)', async () => {
    const { r, calls, store } = fresh(async () => proposal, { paused: () => true });
    expect(await r.run()).toBe(0);
    expect(calls()).toBe(0);
    expect(store.records().proposals).toEqual([]);
  });

  it('stops before the next place once paused', async () => {
    let open = false;
    const { r, calls } = fresh(
      async () => {
        open = true;
        return null;
      },
      { paused: () => open },
    );
    await r.run(5);
    expect(calls()).toBe(1);
  });

  it('a cancelled proposal is not stored, not counted, and asked again on the next run', async () => {
    let cancel = true;
    let asked = 0;
    const { r, calls, store } = fresh(async () => (cancel ? PROPOSAL_CANCELLED : proposal), { onAsked: () => asked++ });
    expect(await r.run()).toBe(0);
    expect(calls()).toBe(1);
    expect(asked).toBe(0);
    expect(store.records().proposals).toEqual([]);
    cancel = false;
    expect(await r.run(1)).toBe(1);
    expect(calls()).toBe(2);
    expect(asked).toBe(1);
  });
});

describe('Same place as… (merging places)', () => {
  const NOW = Date.parse('2026-11-02T12:00:00Z');
  const wallet = (merchant: string, at: number) => {
    const p = validateWalletPurchase({ merchant, amount: '€20.00', receivedAtMillis: at });
    if (p.kind !== 'purchase') throw new Error(p.reason);
    return p.value;
  };
  function places() {
    const sql = openLifeGraph(nodeSqlite());
    const clock = fixedClock(NOW);
    const recorder = new PurchaseRecorder(sql, clock);
    recorder.recordWallet('a-0', wallet('Coral Station', NOW - 3 * 86_400_000));
    recorder.recordWallet('b-0', wallet('Shell Strovolos', NOW - 2 * 86_400_000));
    const from = recorder.confirmPlace('CORAL STATION', 'Coral Station');
    const into = recorder.confirmPlace('SHELL STROVOLOS', 'Shell Strovolos');
    const store = new PlaceUnderstandingStore(sql, clock);
    const now = () => readPlaces(store, { entries: new IntelligenceRepository(sql).snapshot(), paidVisits: new Map(), landmarks: new Map() });
    const basis = (id: string) => now().bases.find((b) => b.merchantId === id)!;
    return { recorder, store, now, basis, from, into };
  }
  const fuel: PlaceProposal = { kind: 'fuel', confidence: 'medium', because: ['name'], knownAs: 'Shell' };

  it('moves the person’s answers to the kept place and drops proposals and dismissals', () => {
    const { recorder, store, now, basis, from, into } = places();
    store.recordProposal(basis(from), fuel);
    store.describe(from, { step: 'kind', kind: 'fuel' }, '');
    store.describe(from, { step: 'name', name: 'Shell' }, '');
    store.hide(basis(from), 'kind', 'NOT_SURE', '');
    recorder.mergePlace(from, into);
    expect(now().understandingOf[into]).toMatchObject({ kind: 'fuel', knownAs: 'Shell', proposal: null });
    expect(store.records().descriptions.every((d) => d.merchantId === into)).toBe(true);
    expect([...store.records().proposals, ...store.records().hidden].filter((r) => r.merchantId === from)).toEqual([]);
    // The merged evidence is proposed about afresh.
    expect(needsProposal(basis(into), now().records)).toBe(false);
  });

  it('keeps the kept place’s own answer over the merged one', () => {
    const { recorder, store, now, from, into } = places();
    store.describe(from, { step: 'kind', kind: 'fuel' }, '');
    store.describe(from, { step: 'name', name: 'Coral' }, '');
    store.describe(into, { step: 'kind', kind: 'supermarket' }, '');
    recorder.mergePlace(from, into);
    expect(now().understandingOf[into]).toMatchObject({ kind: 'supermarket', knownAs: 'Coral' });
    expect(store.records().descriptions).toHaveLength(2);
  });

  it('re-proposes for the merged place when nobody answered', () => {
    const { recorder, store, now, basis, from, into } = places();
    store.recordProposal(basis(from), fuel);
    store.recordProposal(basis(into), fuel);
    recorder.mergePlace(from, into);
    expect(now().understandingOf[into]).toBeUndefined();
    expect(needsProposal(basis(into), now().records)).toBe(true);
  });
});

describe('what the person types about a place (section 4.1)', () => {
  it("replaces an earlier 'something else' with the kind the person types, as a chip would", () => {
    const { sync, chat, now, thread, tick, store } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'other');
    tick();
    sync();
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'other' });
    expect(thread().slice(0, 3)).toEqual([
      'AGENT QUESTION: I think Coffee Lab is a café. Is it?',
      'USER ANSWER: No, it’s something else',
      'AGENT ANSWER: Thanks. I’ll remember Coffee Lab isn’t any of those.',
    ]);
    const typed = 'Coffee Lab is a Kids School';
    expect(chat.tell(now(), typed)).toEqual({ type: 'kind', merchantId: COFFEE, offer: null });
    sync();
    // One answer holds, the person's; the earlier one went with its reply and acknowledgement.
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'education', probably: false });
    expect(store.records().descriptions.filter((d) => d.step === 'kind').map((d) => d.kind)).toEqual(['education']);
    expect(thread()).toContain('AGENT QUESTION: I think Coffee Lab is a café. Is it?');
    expect(thread()).toContain(`USER ANSWER: ${typed}`);
    expect(thread()).toContain('AGENT ANSWER: Thanks. I’ll remember Coffee Lab as a place of education.');
    expect(thread().join('\n')).not.toMatch(/something else|any of those/);
  });

  it('answers the open kind question, and "it’s a …" is about the place asked about', () => {
    const { sync, chat, now, thread, messages } = setup();
    sync();
    const round = now().records.proposals[0]!.observationId;
    expect(chat.tell(now(), 'it’s a bakery')).toMatchObject({ type: 'kind', merchantId: COFFEE });
    expect(now().records.descriptions).toMatchObject([{ step: 'kind', kind: 'bakery', round }]);
    expect(thread()).toEqual([
      'AGENT QUESTION: I think Coffee Lab is a café. Is it?',
      'USER ANSWER: it’s a bakery',
      'AGENT ANSWER: Thanks. I’ll remember Coffee Lab as a bakery.',
    ]);
    // The acknowledgement rests on the answer, like a chip's (guardrail 8).
    expect(messages.messages().at(-1)!.merchantId).toBe(COFFEE);
    expect(now().due.some((q) => q.step === 'kind')).toBe(false);
  });

  it('reads "it’s a …" for the place OX just acknowledged, and for no place after anything else is said', () => {
    const { chat, now, store, messages } = setup();
    chat.answerKind(now(), COFFEE, 'other', '');
    expect(chat.tell(now(), 'it’s a kindergarten')).toMatchObject({ type: 'kind' });
    expect(store.records().descriptions.map((d) => d.kind)).toEqual(['education']);
    messages.append([{ role: 'AGENT', kind: 'NOTE', text: 'Something else was said.' }], { atEnd: true });
    expect(chat.tell(now(), 'it’s a bakery')).toBeNull();
    expect(store.records().descriptions.map((d) => d.kind)).toEqual(['education']);
  });

  it('says so and offers its list for a kind it has no word for, recording nothing', () => {
    const { sync, chat, now, thread, store, messages } = setup();
    sync();
    chat.answerKind(now(), COFFEE, 'other');
    sync();
    chat.answerName(now(), COFFEE, null);
    sync();
    const before = store.records();
    const told = chat.tell(now(), 'Coffee Lab is a trampoline park');
    expect(told).toMatchObject({ type: 'unlisted', merchantId: COFFEE });
    expect(thread().slice(-2)).toEqual([
      'USER QUESTION: Coffee Lab is a trampoline park',
      'AGENT ANSWER: I can only remember a place as one of the kinds on my list. Which one is Coffee Lab?',
    ]);
    expect(store.records()).toEqual(before);
    const line = messages.messages().at(-1)!;
    expect(told!.offer).toBe(line.id);
    expect(chat.offered(now(), COFFEE, line.id)).toEqual({
      about: 'place',
      merchantId: COFFEE,
      messageId: line.id,
      step: 'kind',
      cardName: 'Coffee Lab',
      asked: null,
      kinds: ['fuel', 'supermarket', 'pharmacy'],
      knownAs: '',
    });
    // A chip of that list records like any chip, with the exchange in the chat.
    chat.answerKind(now(), COFFEE, 'education', '');
    sync();
    expect(now().understandingOf[COFFEE]).toMatchObject({ kind: 'education' });
    expect(thread().slice(-2)).toEqual(['USER ANSWER: It’s a place of education', 'AGENT ANSWER: Thanks. I’ll remember Coffee Lab as a place of education.']);
    // Once the line is gone, so is the list.
    messages.remove([line.id]);
    expect(chat.offered(now(), COFFEE, line.id)).toBeNull();
  });

  it('keeps the open question as the one to answer when the place is already being asked about', () => {
    const { sync, chat, now } = setup();
    sync();
    expect(chat.tell(now(), 'Coffee Lab is a trampoline park')).toEqual({ type: 'unlisted', merchantId: COFFEE, offer: null });
    expect(sync().place).toMatchObject({ merchantId: COFFEE, step: 'kind', asked: 'cafe' });
  });

  it('Not sure to the list leaves everything as it is', () => {
    const { chat, now, thread, store } = setup();
    chat.answerKind(now(), COFFEE, 'other', '');
    const before = store.records();
    chat.leaveAsIs(now(), COFFEE);
    expect(store.records()).toEqual(before);
    expect(thread().slice(-2)).toEqual(['USER ANSWER: Not sure', 'AGENT ANSWER: All right. I’ll leave it as it is.']);
  });

  it('writes nothing for a question, an unknown place or unclear text', () => {
    const { sync, chat, now, thread, store } = setup();
    sync();
    const before = { thread: thread(), records: store.records() };
    for (const text of ['Is Coffee Lab a café?', 'How am I doing with Coffee Lab?', 'Zorbas is a bakery', 'Coffee Lab is not a café', 'Coffee Lab is a bit expensive', '   ', 'x'.repeat(501)]) {
      expect([text, chat.tell(now(), text)]).toEqual([text, null]);
    }
    expect({ thread: thread(), records: store.records() }).toEqual(before);
  });

  it('deleting the purchases deletes the typed answer and its messages (guardrail 8)', () => {
    const { sync, chat, now, thread, deletePurchase, store } = setup();
    sync();
    chat.tell(now(), 'Coffee Lab is a school');
    expect(thread().join('\n')).toMatch(/school[\s\S]*education/);
    for (let i = 1; i <= 8; i++) deletePurchase(i);
    store.prune(now().bases);
    sync();
    expect(store.records()).toEqual({ proposals: [], descriptions: [], hidden: [] });
    expect(thread()).toEqual([]);
  });
});

describe('egress (guardrail 4)', () => {
  it('descriptions and proposals never change a lead summary or what it is built from', () => {
    const { sync, chat, now, entries } = setup();
    const leadsNow = () => entries().map((e) => partnersFor(true, e, null).map((p) => matchLead(e, p, true)));
    const before = { entries: entries(), leads: leadsNow() };
    sync();
    chat.answerKind(now(), COFFEE, 'YES');
    sync();
    chat.answerName(now(), COFFEE, 'Coffee Lab Ledra');
    expect(entries()).toEqual(before.entries);
    expect(leadsNow()).toEqual(before.leads);
    const summaries = JSON.stringify(leadsNow());
    expect(summaries).toContain('I have previously purchased from Coffee Lab');
    expect(summaries).not.toMatch(/café|cafe|Ledra|you said/i);
  });
});
