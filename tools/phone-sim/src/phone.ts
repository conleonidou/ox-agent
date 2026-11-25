import { generateX25519, open, randomBytes, seal, verify } from '@ox-portal/crypto';
import {
  atobBytes,
  btoaBytes,
  canonicalBytes,
  deletionPayload,
  isValidReceipt,
  isValidReply,
  leadPayload,
  leadPayloadV2,
  mailboxId,
  parseCanonical,
  parseEnvelope,
  payloadDigest,
  verifyCatalog,
  wireInstant,
  type CatalogPartner,
  type LeadPayload,
  type PartnerCatalog,
  type ReplyV1,
} from '@ox-portal/shared';

/**
 * Stands in for an OX iPhone (upstream L-4/L-6 behaviour) so the portal can be exercised end to end:
 * it verifies the signed catalog against the pinned OX key, keeps one mailbox per subscription,
 * seals leads and deletion requests, and checks receipts and replies. Fictional data only.
 */

export type Subscription = {
  partnerId: string;
  mailbox: string;
  /** The mailbox's reply key pair (base64), for lead.v2. */
  replyPublicKey: string;
  replyPrivateKey: string;
  leads: { digest: string; payload: LeadPayload }[];
};

export type PhoneState = { pinnedKey: string; signedCatalog: unknown; subscriptions: Subscription[] };

export type MailboxView = {
  receipts: { leadDigest: string; receivedAt: string; valid: boolean }[];
  replies: { reply: ReplyV1 | null; valid: boolean }[];
};

export class Phone {
  constructor(
    public state: PhoneState,
    private readonly relayUrl: string,
    private readonly now: () => number = Date.now,
  ) {}

  catalog(): PartnerCatalog {
    const r = verifyCatalog(this.state.signedCatalog, this.state.pinnedKey, verify);
    if (r.kind !== 'verified') throw new Error(`Catalog rejected: ${r.reason}`);
    return r.catalog;
  }

  partner(partnerId: string): CatalogPartner {
    const p = this.catalog().partners.find((x) => x.id === partnerId);
    if (!p) throw new Error(`${partnerId} is not in the verified catalog, so it is not a destination.`);
    return p;
  }

  /** Subscribing stays on the phone: a fresh mailbox and reply key, never reused across partners. */
  subscribe(partnerId: string): Subscription {
    this.partner(partnerId);
    const existing = this.state.subscriptions.find((s) => s.partnerId === partnerId);
    if (existing) return existing;
    const keys = generateX25519();
    const sub: Subscription = { partnerId, mailbox: mailboxId(randomBytes(16)), replyPublicKey: btoaBytes(keys.publicKey), replyPrivateKey: btoaBytes(keys.privateKey), leads: [] };
    this.state.subscriptions.push(sub);
    return sub;
  }

  async sendLead(partnerId: string, summary: string, opts: { campaignId?: string | null; version?: 'v1' | 'v2' } = {}): Promise<LeadPayload> {
    const partner = this.partner(partnerId);
    const sub = this.subscribe(partnerId);
    const campaignId = opts.campaignId ?? null;
    if (campaignId !== null && !partner.campaigns.includes(campaignId)) throw new Error(`${campaignId} is not one of ${partnerId}'s catalog campaigns.`);
    const fields = { partnerId, campaignId, summary, replyTo: sub.mailbox };
    const payload = opts.version === 'v1' ? leadPayload(fields, this.now()) : leadPayloadV2({ ...fields, replyKey: sub.replyPublicKey }, this.now());
    await this.post('lead', canonicalBytes(payload), partner, sub.mailbox);
    sub.leads.push({ digest: payloadDigest(payload), payload });
    return payload;
  }

  /** Unsubscribing: a sealed deletion request for every lead sent, then the mailbox is forgotten. */
  async unsubscribe(partnerId: string): Promise<number> {
    const sub = this.state.subscriptions.find((s) => s.partnerId === partnerId);
    if (!sub) return 0;
    const partner = this.partner(partnerId);
    for (const l of sub.leads) await this.post('deletion', canonicalBytes(deletionPayload(l.payload, this.now())), partner, sub.mailbox);
    this.state.subscriptions = this.state.subscriptions.filter((s) => s !== sub);
    return sub.leads.length;
  }

  /** Fetched only when the person opens the subscription (plan §5.7). */
  async checkMailbox(partnerId: string): Promise<MailboxView> {
    const sub = this.state.subscriptions.find((s) => s.partnerId === partnerId);
    if (!sub) throw new Error(`No subscription to ${partnerId}.`);
    const partner = this.partner(partnerId);
    const response = await fetch(`${this.relayUrl}/v1/mailboxes/${sub.mailbox}`);
    if (!response.ok) throw new Error(`Relay returned ${response.status}`);
    const box = (await response.json()) as { receipts: { receipt: unknown; signature: string }[]; replies: unknown[] };
    const receiptKey = 'receiptKey' in partner ? atobBytes(partner.receiptKey) : null;
    const receipts = box.receipts.map(({ receipt, signature }) => {
      const sig = atobBytes(signature);
      const valid =
        receiptKey !== null &&
        sig !== null &&
        isValidReceipt(receipt) &&
        receipt.partnerId === partnerId &&
        receipt.replyTo === sub.mailbox &&
        sub.leads.some((l) => l.digest === receipt.leadDigest) &&
        verify(canonicalBytes(receipt), sig, receiptKey);
      return { leadDigest: isValidReceipt(receipt) ? receipt.leadDigest : '', receivedAt: isValidReceipt(receipt) ? receipt.receivedAt : '', valid };
    });
    const replies = await Promise.all(
      box.replies.map(async (raw) => {
        const env = parseEnvelope(raw);
        if (env === null || env.kind !== 'reply' || env.partnerId !== partnerId || env.mailbox !== sub.mailbox) return { reply: null, valid: false };
        const pt = await open('reply', { enc: atobBytes(env.enc)!, ct: atobBytes(env.ct)! }, atobBytes(sub.replyPrivateKey)!, partnerId);
        const value = pt === null ? null : parseCanonical(pt);
        const valid = isValidReply(value) && value.replyTo === sub.mailbox && value.replyId === env.replyId && sub.leads.some((l) => l.digest === value.inReplyTo);
        return { reply: valid ? (value as ReplyV1) : null, valid };
      }),
    );
    return { receipts, replies };
  }

  private async post(kind: 'lead' | 'deletion', plaintext: Uint8Array, partner: CatalogPartner, mailbox: string) {
    const sealed = await seal(kind, plaintext, atobBytes(partner.leadKey)!, partner.id);
    const envelope = { schema: 'sealed.v1', kind, partnerId: partner.id, mailbox, enc: btoaBytes(sealed.enc), ct: btoaBytes(sealed.ct), sentAt: wireInstant(this.now()) };
    const response = await fetch(`${this.relayUrl}/v1/envelopes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) });
    if (response.status !== 202) throw new Error(`Relay refused the ${kind}: ${response.status} ${await response.text()}`);
  }
}
