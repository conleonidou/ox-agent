import { trimKotlin, type IntelligenceEntry } from '../model';
import type { Clock } from '../time';
import { answer, MAX_QUESTION, plan, proactive } from './composer';
import type { AgentMessage, AgentMessageDraft, AgentMessageKind } from './message';

/** The stored conversation (implemented by data/AgentConversationRepository). */
export interface ConversationStore {
  /** The whole thread, oldest first. */
  messages(): AgentMessage[];
  /** Appends atomically; drafts whose topic already exists are skipped. */
  append(drafts: readonly AgentMessageDraft[]): void;
  /** Agent messages of `kinds` created at or after `sinceMillis` never shown as a notification. */
  unnotified(kinds: readonly AgentMessageKind[], sinceMillis: number): AgentMessage[];
  /** Records that `id` was shown as a notification. */
  markNotified(id: string): void;
  /** The newest `limit` messages, oldest first. */
  recent(limit: number): AgentMessage[];
}

export interface IntelligenceSource {
  snapshot(): IntelligenceEntry[];
}

/**
 * The agent's conversation over one memory (personal or sample), ported from the Kotlin reference
 * (domain:agent, AgentConversation). It works without a model; answers are the composer's own text.
 */
export class AgentConversation {
  constructor(
    private readonly store: ConversationStore,
    private readonly intelligence: IntelligenceSource,
    private readonly clock: Clock,
    private readonly sample: boolean,
  ) {}

  /** Appends any nudge or digest that is due. Safe to call repeatedly. */
  refresh(): void {
    const drafts = proactive(this.intelligence.snapshot(), this.store.messages(), this.sample, this.clock.now());
    if (drafts.length > 0) this.store.append(drafts);
  }

  ask(question: string): void {
    const text = trimKotlin(question);
    if (text.length === 0 || text.length > MAX_QUESTION) throw new RangeError('Invalid question');
    this.store.append([{ role: 'USER', kind: 'QUESTION', text }]);
    const p = plan(text, this.intelligence.snapshot(), this.sample);
    this.store.append([p.kind === 'reply' ? p.draft : answer(p.entry, this.clock.now(), null)]);
  }
}
