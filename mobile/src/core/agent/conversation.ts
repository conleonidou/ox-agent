import { trimKotlin, type IntelligenceEntry } from '../model';
import type { Clock } from '../time';
import { answer, MAX_QUESTION, plan, proactive } from './composer';
import type { AgentMessage, AgentMessageDraft, AgentMessageKind } from './message';
import { factPlaces, factsFor, instructionsFor, validateAnswer, type OxModel } from './ox';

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
 * (domain:agent, AgentConversation). It works without a model; answers are then the composer's own
 * text. With Apple's on-device model, OX answers in its own words from the deterministic facts, and
 * each answer is validated before it is stored; anything rejected falls back to the composer.
 */
export class AgentConversation {
  constructor(
    private readonly store: ConversationStore,
    private readonly intelligence: IntelligenceSource,
    private readonly clock: Clock,
    private readonly sample: boolean,
    private readonly model: OxModel | null = null,
  ) {}

  /** Appends any nudge or digest that is due. Safe to call repeatedly. */
  refresh(): void {
    const drafts = proactive(this.intelligence.snapshot(), this.store.messages(), this.sample, this.clock.now());
    if (drafts.length > 0) this.store.append(drafts);
  }

  /** The deterministic answer, exactly as the Kotlin reference gives it. */
  ask(question: string): void {
    const text = this.question(question);
    const p = plan(text, this.intelligence.snapshot(), this.sample);
    this.store.append([p.kind === 'reply' ? p.draft : answer(p.entry, this.clock.now(), null)]);
  }

  /**
   * OX's answer. The question is stored at once; the model then answers from the facts of the place
   * asked about (or of every place, when none is named). Where the evidence is too weak, OX keeps the
   * composer's "not enough evidence" reply rather than let a model fill the gap (guardrail 7).
   */
  async askOx(question: string): Promise<void> {
    if (this.model === null) return this.ask(question);
    const text = this.question(question);
    const known = this.intelligence.snapshot();
    const p = plan(text, known, this.sample);
    const fallback = p.kind === 'reply' ? p.draft : answer(p.entry, this.clock.now(), null);
    if (p.kind === 'reply' && (p.draft.merchantId ?? null) !== null) {
      this.store.append([fallback]);
      return;
    }
    const given = p.kind === 'about' ? [p.entry] : factPlaces(known);
    const facts = factsFor(given, this.clock.now(), this.sample);
    let reply: string | null = null;
    try {
      reply = await this.model.respond(instructionsFor(facts), text);
    } catch {
      reply = null;
    }
    this.store.append([validateAnswer(reply, text, facts, given, known) ?? fallback]);
  }

  private question(question: string): string {
    const text = trimKotlin(question);
    if (text.length === 0 || text.length > MAX_QUESTION) throw new RangeError('Invalid question');
    this.store.append([{ role: 'USER', kind: 'QUESTION', text }]);
    return text;
  }
}
