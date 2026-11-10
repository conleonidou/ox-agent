import type { AgentMessage, AgentMessageDraft } from '../agent/message';
import { kindPhrase, type PlaceKind } from './kinds';
import { kindChoices, type DescribeStep, type DueQuestion, type PlaceBasis, type PlaceRecords, type StoredDescription } from './understanding';

/**
 * The place questions in the chat (docs/place-kinds-design.md, section 4), like the key place
 * question: fixed text, one-tap replies, no model in the asking. At most one place question is
 * open at a time, and none while a key place question is open. Each message names its question by
 * topic and rests on live evidence, so deleting the evidence deletes the message (guardrail 8).
 */

export const PLACE_QUESTION_TOPIC = 'place-question:';
export const PLACE_REPLY_TOPIC = 'place-reply:';
export const PLACE_ACK_TOPIC = 'place-ack:';

export const NAME_QUESTION = 'What’s it called on the sign?';

export const placeQuestionTopic = (step: DescribeStep, round: string) => `${PLACE_QUESTION_TOPIC}${step}:${round}`;

export function placeQuestionText(q: Pick<DueQuestion, 'step' | 'cardName' | 'asked'>): string {
  if (q.step === 'name') return NAME_QUESTION;
  return q.asked === null ? `What kind of place is ${q.cardName}?` : `I think ${q.cardName} is ${kindPhrase(q.asked)}. Is it?`;
}

/** A place question waiting for an answer, as the chat's replies need it. */
export type PlaceQuestion = Readonly<{
  about: 'place';
  merchantId: string;
  messageId: string;
  step: DescribeStep;
  cardName: string;
  /** The proposed kind (or, for the name step, the kind the person gave); null for `unsure`. */
  asked: PlaceKind | null;
  /** Three kinds for "No, it's…", never `asked` or 'other'. */
  kinds: readonly PlaceKind[];
  /** The name the model thought of, '' when none. Only ever a question. */
  knownAs: string;
}>;

/** One tap's reply. */
export type PlaceReply =
  | Readonly<{ type: 'yes'; kind: PlaceKind }>
  /** A chosen kind; `guessed` when it corrects OX's guess ("No, it's…"). */
  | Readonly<{ type: 'kind'; kind: PlaceKind; guessed: boolean }>
  | Readonly<{ type: 'not-sure' }>
  | Readonly<{ type: 'name'; name: string }>
  | Readonly<{ type: 'card-name' }>
  | Readonly<{ type: 'skip' }>;

/** The person's bubble, in their words. */
export function replyText(reply: PlaceReply, cardName: string): string {
  switch (reply.type) {
    case 'yes':
      return 'Yes';
    case 'kind':
      return `${reply.guessed ? 'No, it’s' : 'It’s'} ${reply.kind === 'other' ? 'something else' : kindPhrase(reply.kind)}`;
    case 'not-sure':
      return 'Not sure';
    case 'name':
      return `It’s called ${reply.name}`;
    case 'card-name':
      return `It’s called ${cardName}`;
    case 'skip':
      return 'Skip';
  }
}

/** OX's fixed acknowledgement. */
export function placeAckText(reply: PlaceReply, cardName: string): string {
  switch (reply.type) {
    case 'yes':
    case 'kind':
      return reply.kind === 'other' ? `Thanks. I’ll remember ${cardName} isn’t any of those.` : `Thanks. I’ll remember ${cardName} as ${kindPhrase(reply.kind)}.`;
    case 'not-sure':
      return 'All right. I’ll ask again once I know more about it.';
    case 'name':
      return `Thanks. I’ll call it ${reply.name}.`;
    case 'card-name':
      return `All right. I’ll keep calling it ${cardName}.`;
    case 'skip':
      return 'All right. I’ll keep the name on your card.';
  }
}

/**
 * The reply and the acknowledgement, tied to the answer's observation. `said` is the person's own
 * typed sentence, shown as their bubble in place of the chip's words.
 */
export function placeAnswerMessages(merchantId: string, cardName: string, reply: PlaceReply, answerObservationId: string, said: string | null = null): AgentMessageDraft[] {
  return [
    { role: 'USER', kind: 'ANSWER', text: said ?? replyText(reply, cardName), topic: `${PLACE_REPLY_TOPIC}${answerObservationId}` },
    {
      role: 'AGENT',
      kind: 'ANSWER',
      text: placeAckText(reply, cardName),
      topic: `${PLACE_ACK_TOPIC}${answerObservationId}`,
      merchantId,
      evidence: [answerObservationId],
    },
  ];
}

export type PlaceChatPlan = Readonly<{
  append: readonly AgentMessageDraft[];
  remove: readonly string[];
  /** The question left open once the plan is applied, if it is already in the chat. */
  open: DueQuestion | null;
}>;

/**
 * What the chat needs so it matches the places now. The question already open stays open while it
 * may still be asked; otherwise the first due question is asked, unless a key place question is
 * open. A question nobody answered that may no longer be asked, and a reply or acknowledgement
 * whose answer is gone, are removed; an answered question stays as history with its answer.
 */
export function planPlaceChat(due: readonly DueQuestion[], keyPlaceOpen: boolean, records: PlaceRecords, messages: readonly AgentMessage[]): PlaceChatPlan {
  const topics = new Set(messages.flatMap((m) => (m.topic === null ? [] : [m.topic])));
  const already = due.find((q) => topics.has(placeQuestionTopic(q.step, q.round))) ?? null;
  const ask = already === null && !keyPlaceOpen ? (due[0] ?? null) : null;
  const open = already ?? ask;
  const answered = new Set([
    ...records.descriptions.map((d) => placeQuestionTopic(d.step, d.round)),
    ...records.hidden.map((h) => placeQuestionTopic(h.step, h.round)),
  ]);
  const answers = new Set([...records.descriptions.map((d) => d.observationId), ...records.hidden.map((h) => h.observationId)]);
  const keep = open === null ? '' : placeQuestionTopic(open.step, open.round);
  const remove = messages.flatMap((m) => {
    const topic = m.topic ?? '';
    if (topic.startsWith(PLACE_QUESTION_TOPIC)) return topic === keep || answered.has(topic) ? [] : [m.id];
    if (topic.startsWith(PLACE_REPLY_TOPIC)) return answers.has(topic.slice(PLACE_REPLY_TOPIC.length)) ? [] : [m.id];
    if (topic.startsWith(PLACE_ACK_TOPIC)) return answers.has(topic.slice(PLACE_ACK_TOPIC.length)) ? [] : [m.id];
    return [];
  });
  const append: AgentMessageDraft[] =
    ask === null
      ? []
      : [{ role: 'AGENT', kind: 'QUESTION', text: placeQuestionText(ask), merchantId: ask.merchantId, evidence: ask.evidence, topic: placeQuestionTopic(ask.step, ask.round) }];
  return { append, remove, open: already };
}

// What the person types about a place (section 4.1), read by readPlaceStatement.

/** OX's fixed line when the person says a place is a kind OX has no word for. */
export const unlistedKindText = (cardName: string) => `I can only remember a place as one of the kinds on my list. Which one is ${cardName}?`;
/** Not sure, to the list OX offered after such a sentence: nothing changes. */
export const LEFT_AS_IS = 'All right. I’ll leave it as it is.';

/**
 * The list OX offers under `unlistedKindText`, as the replies need it: a kind question without a
 * guess, on the message that offered it. It is not stored and asks nothing of the model.
 */
export function offeredKinds(basis: Pick<PlaceBasis, 'merchantId' | 'cardName'>, messageId: string, descriptions: readonly StoredDescription[]): PlaceQuestion {
  return { about: 'place', merchantId: basis.merchantId, messageId, step: 'kind', cardName: basis.cardName, asked: null, kinds: kindChoices(null, descriptions), knownAs: '' };
}

/**
 * The place "it's a …" is about when no question is open: the one OX's last line acknowledged an
 * answer about, and only while that line is still the last thing said. Otherwise none.
 */
export function lastAnsweredPlace(messages: readonly AgentMessage[]): string | null {
  const last = messages.at(-1);
  return last !== undefined && last.role === 'AGENT' && last.topic?.startsWith(PLACE_ACK_TOPIC) === true ? last.merchantId : null;
}

/** The open place question, as the replies need it; null when none is in the chat. */
export function openPlaceQuestion(due: readonly DueQuestion[], records: PlaceRecords, messages: readonly AgentMessage[]): PlaceQuestion | null {
  const byTopic = new Map(messages.flatMap((m) => (m.topic === null ? [] : [[m.topic, m] as const])));
  for (const q of due) {
    const message = byTopic.get(placeQuestionTopic(q.step, q.round));
    if (message === undefined) continue;
    return {
      about: 'place',
      merchantId: q.merchantId,
      messageId: message.id,
      step: q.step,
      cardName: q.cardName,
      asked: q.asked,
      kinds: kindChoices(q.asked, records.descriptions),
      knownAs: q.knownAs,
    };
  }
  return null;
}

