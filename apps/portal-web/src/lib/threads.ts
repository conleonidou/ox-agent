import type { Deletion, Lead, Reply } from './types';

/**
 * Customers as conversations (redesign item 3): each anonymous reply address is one thread, with
 * the customer's request(s), the offers sent to it, and its deletion state. Built from what the
 * portal already holds for this business only; nothing is joined across businesses.
 */

export type ThreadStatus = 'NEW' | 'SENT' | 'USED' | 'FORGETTING' | 'HIDDEN';

export type Thread = {
  mailbox: string;
  /** Newest first. */
  leads: Lead[];
  /** The lead whose id names the thread in the address bar. */
  key: Lead;
  replies: Reply[];
  deletion: Deletion | undefined;
  latestAt: number;
  status: ThreadStatus;
};

export function buildThreads(leads: readonly Lead[], replies: readonly Reply[] | null, deletions: readonly Deletion[] | null): Thread[] {
  const byMailbox = new Map<string, Lead[]>();
  for (const l of leads) byMailbox.set(l.mailbox, [...(byMailbox.get(l.mailbox) ?? []), l]);
  const threads: Thread[] = [];
  for (const [mailbox, list] of byMailbox) {
    const sorted = [...list].sort((a, b) => b.fetchedAt - a.fetchedAt);
    const visible = sorted.filter((l) => l.status !== 'REJECTED');
    const rs = (replies ?? []).filter((r) => r.mailbox === mailbox).sort((a, b) => a.sentAt - b.sentAt);
    const deletion = deletions?.find((d) => d.mailbox === mailbox && d.status !== 'COMPLETED');
    const status: ThreadStatus = deletion
      ? 'FORGETTING'
      : !visible.length
        ? 'HIDDEN'
        : rs.some((r) => r.redemption?.redeemedAt)
          ? 'USED'
          : rs.length
            ? 'SENT'
            : 'NEW';
    const latestAt = Math.max(sorted[0]!.fetchedAt, ...rs.map((r) => r.sentAt));
    threads.push({ mailbox, leads: sorted, key: visible[0] ?? sorted[0]!, replies: rs, deletion, latestAt, status });
  }
  return threads.sort((a, b) => b.latestAt - a.latestAt);
}

export const findThread = (threads: readonly Thread[], leadId: string) => threads.find((t) => t.leads.some((l) => l.id === leadId));

/** A customer who asked to hear from you and hasn't had an offer yet (and can get one). */
export const toWelcome = (t: Thread) => t.status === 'NEW' && t.leads.some((l) => l.status !== 'REJECTED' && (l.status === 'SEALED' || l.replyable));
