import { isBlank } from '../model';

/** Conversation message types, ported from the Kotlin reference (domain:agent, AgentMessage.kt). */

export const AGENT_ROLES = ['AGENT', 'USER'] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_MESSAGE_KINDS = ['NUDGE', 'DIGEST', 'ANSWER', 'QUESTION', 'NOTE'] as const;
export type AgentMessageKind = (typeof AGENT_MESSAGE_KINDS)[number];

/** A stored conversation message. Agent messages concern at most one merchant. */
export type AgentMessage = Readonly<{
  id: string;
  role: AgentRole;
  kind: AgentMessageKind;
  text: string;
  merchantId: string | null;
  topic: string | null;
  modelPhrased: boolean;
  createdAtMillis: number;
}>;

/**
 * A message to append. A merchant-bound message must carry the observation IDs it relies on, so
 * deleting that evidence deletes the message. `topic` makes proactive messages idempotent.
 */
export type AgentMessageDraft = Readonly<{
  role: AgentRole;
  kind: AgentMessageKind;
  text: string;
  merchantId?: string | null;
  evidence?: readonly string[];
  topic?: string | null;
  modelPhrased?: boolean;
}>;

export const MAX_MESSAGE_TEXT = 1000;

export function validateDraft(d: AgentMessageDraft): void {
  const merchantId = d.merchantId ?? null;
  const evidence = d.evidence ?? [];
  const topic = d.topic ?? null;
  const valid =
    AGENT_ROLES.includes(d.role) &&
    AGENT_MESSAGE_KINDS.includes(d.kind) &&
    !isBlank(d.text) &&
    d.text.length <= MAX_MESSAGE_TEXT &&
    (merchantId === null) === (evidence.length === 0) &&
    (d.role === 'AGENT' || (merchantId === null && !d.modelPhrased)) &&
    (topic === null || (!isBlank(topic) && topic.length <= 200));
  if (!valid) throw new RangeError('Invalid message draft');
}
