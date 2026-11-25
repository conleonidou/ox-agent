import type { SealedEnvelope } from '@ox-portal/shared';

/** The portal's calls to the relay (docs/protocols.md §8). The partner token never reaches the browser. */
export type RelayClient = {
  fetchInbox(): Promise<{ id: string; envelope: unknown }[]>;
  ack(ids: string[]): Promise<void>;
  postReceipt(mailbox: string, body: unknown): Promise<void>;
  postReply(mailbox: string, envelope: SealedEnvelope): Promise<void>;
  withdrawReply(mailbox: string, replyId: string): Promise<boolean>;
};

export class RelayError extends Error {}

export function httpRelayClient(baseUrl: string, token: () => string | null, fetchImpl: typeof fetch = fetch): RelayClient {
  async function call(method: string, path: string, body?: unknown): Promise<unknown> {
    const t = token();
    if (t === null) throw new RelayError('The portal is not registered with the relay yet.');
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${t}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new RelayError(`Relay ${method} ${path} failed with ${response.status}`);
    return response.json();
  }
  return {
    async fetchInbox() {
      return ((await call('GET', '/v1/inbox')) as { items: { id: string; envelope: unknown }[] }).items;
    },
    async ack(ids) {
      if (ids.length > 0) await call('POST', '/v1/inbox/ack', { ids });
    },
    async postReceipt(mailbox, body) {
      await call('POST', `/v1/mailboxes/${encodeURIComponent(mailbox)}/receipts`, body);
    },
    async postReply(mailbox, envelope) {
      await call('POST', `/v1/mailboxes/${encodeURIComponent(mailbox)}/replies`, envelope);
    },
    async withdrawReply(mailbox, replyId) {
      return ((await call('DELETE', `/v1/mailboxes/${encodeURIComponent(mailbox)}/replies/${encodeURIComponent(replyId)}`)) as { withdrawn: boolean }).withdrawn;
    },
  };
}
