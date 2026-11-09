import type { AgentMessage, AgentMessageDraft } from '../agent/message';
import type { KeyPlace, KeyPlaceAnswer, KeyPlacesResult, StoredKeyPlaceAnswer } from './landmarks';

/**
 * The key place question in the chat (docs/key-places-design.md, section 6.1). OX asks it as a
 * fixed message when a key place is due, and the person answers with one tap. The text is fixed and
 * no model is involved. Each message names its key place by topic, and each is tied to the
 * evidence behind it, so deleting that evidence deletes the message (guardrail 8).
 */

export const QUESTION_TOPIC = 'key-place-question:';
export const REPLY_TOPIC = 'key-place-reply:';
export const ACK_TOPIC = 'key-place-ack:';

export const questionText = (name: string) => `You often buy near ${name}. Do you spend time there?`;

const REPLY: Record<KeyPlaceAnswer, string> = { YES: 'Yes, I do', NO: 'No', NOT_NOW: 'Not now' };

export function ackText(answer: KeyPlaceAnswer, name: string): string {
  if (answer === 'YES') return `Thanks. I’ll remember ${name} as a place you spend time.`;
  if (answer === 'NO') return `Thanks. I won’t ask about ${name} again.`;
  return 'All right. I’ll ask another time.';
}

/** The round of asking: 'new', or the latest dismissal (Not now or Forget this) it follows. */
export function questionTopic(id: string, answers: readonly StoredKeyPlaceAnswer[]): string {
  const dismissals = answers.filter((a) => a.keyPlaceId === id && a.answer === 'NOT_NOW').map((a) => a.untilMillis ?? 0);
  return `${QUESTION_TOPIC}${id}:${dismissals.length === 0 ? 'new' : Math.max(...dismissals)}`;
}

const keyPlaceOf = (topic: string) => topic.slice(QUESTION_TOPIC.length, topic.lastIndexOf(':'));

/** The evidence behind a question: the places, their anchors and purchases, never an answer. */
function evidence(place: KeyPlace, answers: readonly StoredKeyPlaceAnswer[]): string[] {
  const own = new Set(answers.map((a) => a.observationId));
  return place.observationIds.filter((id) => !own.has(id));
}

export type KeyPlaceChatPlan = Readonly<{
  /** Questions now due and not yet in the chat. */
  append: readonly AgentMessageDraft[];
  /** Key place messages with nothing behind them any more. */
  remove: readonly string[];
}>;

/**
 * What the chat needs so it matches the key places now. A due key place gets one question per
 * round; a question whose key place is gone, and a reply or acknowledgement whose answer is gone,
 * are removed.
 */
export function planKeyPlaceChat(
  result: KeyPlacesResult,
  answers: readonly StoredKeyPlaceAnswer[],
  messages: readonly AgentMessage[],
): KeyPlaceChatPlan {
  const topics = new Set(messages.flatMap((m) => (m.topic === null ? [] : [m.topic])));
  const places = new Set(result.keyPlaces.map((k) => k.id));
  const liveAnswers = new Set(answers.map((a) => a.observationId));
  const append = result.keyPlaces.flatMap((place): AgentMessageDraft[] => {
    const topic = questionTopic(place.id, answers);
    const sources = evidence(place, answers);
    const merchantId = place.places[0]?.merchantId;
    if (!place.ask || topics.has(topic) || merchantId === undefined || sources.length === 0) return [];
    return [{ role: 'AGENT', kind: 'QUESTION', text: questionText(place.landmark.name), merchantId, evidence: sources, topic }];
  });
  const remove = messages.flatMap((m) => {
    const topic = m.topic ?? '';
    if (topic.startsWith(QUESTION_TOPIC)) return places.has(keyPlaceOf(topic)) ? [] : [m.id];
    if (topic.startsWith(REPLY_TOPIC)) return liveAnswers.has(topic.slice(REPLY_TOPIC.length)) ? [] : [m.id];
    if (topic.startsWith(ACK_TOPIC)) return liveAnswers.has(topic.slice(ACK_TOPIC.length)) ? [] : [m.id];
    return [];
  });
  return { append, remove };
}

/** The person's one-tap reply and OX's fixed acknowledgement, tied to the answer's observation. */
export function answerMessages(place: KeyPlace, answer: KeyPlaceAnswer, answerObservationId: string): AgentMessageDraft[] {
  const merchantId = place.places[0]?.merchantId;
  return [
    { role: 'USER', kind: 'ANSWER', text: REPLY[answer], topic: `${REPLY_TOPIC}${answerObservationId}` },
    {
      role: 'AGENT',
      kind: 'ANSWER',
      text: ackText(answer, place.landmark.name),
      topic: `${ACK_TOPIC}${answerObservationId}`,
      ...(merchantId === undefined ? {} : { merchantId, evidence: [answerObservationId] }),
    },
  ];
}

export type OpenQuestion = Readonly<{ about: 'key-place'; keyPlaceId: string; messageId: string; landmark: string }>;

/** Questions waiting for an answer, oldest first: due now, and of the current round. */
export function openQuestions(result: KeyPlacesResult, answers: readonly StoredKeyPlaceAnswer[], messages: readonly AgentMessage[]): OpenQuestion[] {
  const due = new Map(result.keyPlaces.filter((k) => k.ask).map((k) => [questionTopic(k.id, answers), k]));
  return messages.flatMap((m) => {
    const place = m.topic === null ? undefined : due.get(m.topic);
    return place === undefined ? [] : [{ about: 'key-place' as const, keyPlaceId: place.id, messageId: m.id, landmark: place.landmark.name }];
  });
}
