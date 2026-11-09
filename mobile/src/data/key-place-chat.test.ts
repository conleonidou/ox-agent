import { nodeSqlite } from '../../test/node-sqlite';
import { fixedClock } from '../core/time';
import { questionText } from '../core/visits';
import { KeyPlaceChat, LandmarkStore } from './landmarks';
import { AgentConversationRepository, HabitRecomputation, IntelligenceRepository, ObservationRepository } from './repositories';
import { loadCoffeeLabSample, SAMPLE_EVALUATED_AT, SAMPLE_LANDMARK, sampleKeyPlaces } from './sample';
import { openLifeGraph } from './schema';

const NAME = SAMPLE_LANDMARK.name;

/** The fictional sample: one key place, Ledra Hill University, near Coffee Lab. */
function setup() {
  const sql = openLifeGraph(nodeSqlite());
  loadCoffeeLabSample(sql);
  const clock = fixedClock(SAMPLE_EVALUATED_AT);
  let n = 0;
  const store = new LandmarkStore(sql, clock);
  const messages = new AgentConversationRepository(sql, clock, () => `m${n++}`);
  const chat = new KeyPlaceChat(store, messages);
  const result = () => sampleKeyPlaces(store, new IntelligenceRepository(sql).snapshot());
  const sync = () => {
    chat.sync(result());
    return chat.open(result());
  };
  const thread = () => messages.messages().map((m) => `${m.role} ${m.kind}: ${m.text}`);
  const deletePurchases = (...numbers: number[]) => {
    const observations = new ObservationRepository(sql, clock);
    numbers.forEach((i) => observations.delete(`sample:coffee-lab-weekly-v1:txn-00${i}`));
    new HabitRecomputation(sql, clock).recomputePending();
  };
  return { sql, store, messages, chat, result, sync, thread, deletePurchases };
}

describe('key place questions in the chat', () => {
  it('asks a due key place once, with fixed text, however often it is read', () => {
    const { sync, thread, messages, result } = setup();
    const open = sync();
    sync();
    expect(thread()).toEqual([`AGENT QUESTION: You often buy near ${NAME}. Do you spend time there?`]);
    expect(questionText(NAME)).toBe(`You often buy near ${NAME}. Do you spend time there?`);
    const [question] = messages.messages();
    expect(question!.topic).toBe(`key-place-question:${result().keyPlaces[0]!.id}:new`);
    expect(question!.merchantId).toBe('merchant-01');
    expect(open).toEqual([{ about: 'key-place', keyPlaceId: result().keyPlaces[0]!.id, messageId: question!.id, landmark: NAME }]);
  });

  it('records a one-tap answer with a fixed acknowledgement and closes the question', () => {
    for (const [answer, reply, ack] of [
      ['YES', 'Yes, I do', `Thanks. I’ll remember ${NAME} as a place you spend time.`],
      ['NO', 'No', `Thanks. I won’t ask about ${NAME} again.`],
      ['NOT_NOW', 'Not now', 'All right. I’ll ask another time.'],
    ] as const) {
      const { sync, chat, result, thread } = setup();
      sync();
      chat.answer(result().keyPlaces[0]!, answer);
      expect(sync()).toEqual([]);
      expect(thread().slice(1)).toEqual([`USER ANSWER: ${reply}`, `AGENT ANSWER: ${ack}`]);
    }
  });

  it('removes the reply and acknowledgement when the answer is forgotten, without asking again at once', () => {
    const { sync, chat, store, result, thread } = setup();
    sync();
    chat.answer(result().keyPlaces[0]!, 'YES');
    store.forget(result().keyPlaces[0]!);
    expect(sync()).toEqual([]);
    expect(thread()).toEqual([`AGENT QUESTION: ${questionText(NAME)}`]);
  });

  it('keeps a Not now exchange when the person later answers', () => {
    const { sync, chat, result, thread } = setup();
    sync();
    chat.answer(result().keyPlaces[0]!, 'NOT_NOW');
    chat.answer(result().keyPlaces[0]!, 'YES');
    sync();
    expect(thread().map((t) => t.split(':')[0])).toEqual(['AGENT QUESTION', 'USER ANSWER', 'AGENT ANSWER', 'USER ANSWER', 'AGENT ANSWER']);
    expect(result().keyPlaces[0]!.answer).toBe('YES');
  });

  it('removes every key place message when key places are deleted', () => {
    const { sync, chat, store, result, thread } = setup();
    sync();
    chat.answer(result().keyPlaces[0]!, 'NOT_NOW');
    store.deleteKeyPlaces();
    sync();
    // The sample's landmark is fixed, so its key place is asked again from a fresh start.
    expect(thread()).toEqual([`AGENT QUESTION: ${questionText(NAME)}`]);
  });

  it('removes the question with the purchases behind it, and when the key place no longer qualifies', () => {
    const { sync, thread, messages, deletePurchases } = setup();
    sync();
    const first = messages.messages()[0]!.id;
    deletePurchases(1);
    // The deleted purchase took the question with it; the key place still qualifies, so it is asked anew.
    expect(thread()).toEqual([]);
    expect(sync()).toHaveLength(1);
    expect(messages.messages()[0]!.id).not.toBe(first);
    deletePurchases(2, 3);
    expect(sync()).toEqual([]);
    expect(thread()).toEqual([]);
  });

  it('puts the question and each exchange at the end of the thread, the reply and acknowledgement at one time', () => {
    const { sql, sync, chat, result, messages } = setup();
    // A digest written later than the sample's fixed clock.
    new AgentConversationRepository(sql, fixedClock(SAMPLE_EVALUATED_AT + 60_000), () => 'digest').append([{ role: 'AGENT', kind: 'DIGEST', text: 'Weekly summary' }]);
    sync();
    chat.answer(result().keyPlaces[0]!, 'NOT_NOW');
    const thread = messages.messages();
    expect(thread.map((m) => m.kind)).toEqual(['DIGEST', 'QUESTION', 'ANSWER', 'ANSWER']);
    const [digest, question, reply, ack] = thread.map((m) => m.createdAtMillis);
    expect(question).toBe(digest! + 1);
    expect(reply).toBe(question! + 1);
    expect(ack).toBe(reply);
  });

  it('removes a stale question even without a deletion, when its key place is gone', () => {
    const { sql, messages, chat, store } = setup();
    const clock = fixedClock(SAMPLE_EVALUATED_AT);
    chat.sync(sampleKeyPlaces(store, new IntelligenceRepository(sql).snapshot()));
    expect(messages.messages()).toHaveLength(1);
    chat.sync({ keyPlaces: [], landmarkOf: {} });
    expect(messages.messages()).toEqual([]);
    expect(new AgentConversationRepository(sql, clock, () => 'x').messages()).toEqual([]);
  });
});
