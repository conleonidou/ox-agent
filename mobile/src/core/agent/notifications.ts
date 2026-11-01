import { trimKotlin } from '../model';
import type { Clock } from '../time';
import { MAX_QUESTION } from './composer';
import type { AgentConversation, ConversationStore } from './conversation';
import type { AgentMessage, AgentMessageKind } from './message';

/** Shows the conversation thread as a notification; `newest` is the message being announced. */
export interface MessagePoster {
  post(thread: readonly AgentMessage[], newest: AgentMessage): Promise<void>;
}

/** Messages included with each notification. */
export const NOTIFICATION_THREAD = 6;
const PROACTIVE: readonly AgentMessageKind[] = ['NUDGE', 'DIGEST', 'NOTE'];

/**
 * The agent's on-device notification channel, ported from the Kotlin reference (domain:agent,
 * AgentNotifications). Only messages created after the opt-in are shown, each once; replies typed
 * into a notification are asked like in-app questions. Nothing leaves the phone, so no Privacy Gate
 * protocol is involved.
 */
export class AgentNotifications {
  constructor(
    private readonly conversation: AgentConversation,
    private readonly store: ConversationStore,
    /** When the user turned agent notifications on, or null while they are off. */
    private readonly enabledSince: () => number | null,
    private readonly poster: MessagePoster,
    private readonly clock: Clock,
  ) {}

  /** Shows pending nudges, digest lines and notes. Stops at the first failure to retry later. */
  async postPending(): Promise<number> {
    const since = this.enabledSince();
    if (since === null) return 0;
    return this.postAll(this.store.unnotified(PROACTIVE, since));
  }

  /** Called right after the user turns notifications on: a short welcome, then anything due. */
  async welcome(): Promise<void> {
    const since = this.enabledSince();
    if (since === null) return;
    this.store.append([
      {
        role: 'AGENT',
        kind: 'NOTE',
        text:
          "I'll message you here when a routine changes, plus a weekly summary. " +
          'Reply to this notification to ask me about any merchant.',
        topic: `notifications-on:${since}`,
      },
    ]);
    await this.postPending();
  }

  /** A reply typed into a notification. Ignored while notifications are off. */
  async onReply(text: string): Promise<void> {
    if (this.enabledSince() === null) return;
    const question = trimKotlin(text);
    if (question.length === 0) return;
    const before = this.clock.now();
    await this.conversation.askOx(question.slice(0, MAX_QUESTION));
    await this.postAll(this.store.unnotified(['ANSWER'], before));
  }

  private async postAll(pending: readonly AgentMessage[]): Promise<number> {
    let posted = 0;
    for (const message of pending) {
      try {
        await this.poster.post(this.store.recent(NOTIFICATION_THREAD), message);
      } catch {
        break;
      }
      this.store.markNotified(message.id);
      posted++;
    }
    return posted;
  }
}
