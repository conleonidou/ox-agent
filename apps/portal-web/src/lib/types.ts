import type { RuleJson } from '@ox-portal/shared';

/** Response shapes of the portal API (apps/portal-api/src/auth.ts and routes.ts). */

export type Role = 'OWNER' | 'STAFF' | 'COMPLIANCE';
export type User = { id: string; email: string; displayName: string; role: Role };
export type Me = { user: User; csrf: string; authenticatedAt: number };
export type AuthState = { needsSetup: boolean; devLogin: boolean };

export type CatalogStatus = 'DRAFT' | 'SUBMITTED' | 'IN_CATALOG' | 'CHANGE_REQUESTED';

export type Partner = {
  id: string;
  displayName: string;
  purpose: string;
  merchantAliases: string[];
  leadKey: string | null;
  receiptKey: string | null;
  hasKeys: boolean;
  keyCreatedAt: number | null;
  agreementAcceptedAt: number | null;
  catalogStatus: CatalogStatus;
  autoReceipt: boolean;
  relayConnected: boolean;
};

export type LeadStatus = 'SEALED' | 'OPEN' | 'REJECTED';
export type RejectReason = 'CANNOT_OPEN' | 'NOT_CANONICAL' | 'INVALID_PAYLOAD' | 'WRONG_PARTNER' | 'UNKNOWN_CAMPAIGN' | 'MAILBOX_MISMATCH' | 'DUPLICATE';

/** A stored lead: ciphertext plus what the browser reported after opening it. Never the summary. */
export type Lead = {
  id: string;
  mailbox: string;
  enc: string;
  ct: string;
  sentAt: string;
  fetchedAt: number;
  digest: string | null;
  status: LeadStatus;
  rejectReason: RejectReason | null;
  replyable: boolean;
  receiptSignedAt: number | null;
};

export type ReplyState = 'IN_WINDOW' | 'WINDOW_ENDED' | 'WITHDRAWN' | 'WITHDRAWN_UNSUBSCRIBED';
export type Reply = { replyId: string; leadId: string; mailbox: string; title: string; body: string; validUntil: string | null; sentAt: number; state: ReplyState };

export type DeletionStatus = 'SEALED' | 'OPEN' | 'COMPLETED' | 'REJECTED';
export type Deletion = {
  id: string;
  enc: string | null;
  ct: string | null;
  mailbox: string | null;
  leadDigest: string | null;
  receivedAt: number;
  dueAt: number;
  status: DeletionStatus;
  outcome: 'DELETED' | 'NOTHING_HELD' | null;
  completedAt: number | null;
  heldLeads: number;
  heldReplies: number;
};

export type CampaignStatus = 'DRAFT' | 'SUBMITTED' | 'IN_CATALOG' | 'PAUSING' | 'PAUSED' | 'RESUMING' | 'WITHDRAWN';
export type CampaignWire = { version: 1; id: string; merchantId: string; synthetic: false; validFrom: string; validUntil: string; rule: RuleJson };
export type Campaign = { id: string; campaign: CampaignWire; status: CampaignStatus; updatedAt: number; submittedAt: number | null };

export type Overview = { newLeads: number; repliesInWindow: number; openDeletions: number; nextDeletionDue: number | null; activeCampaigns: number };

export type Member = { id: string; email: string; displayName: string; role: Role; createdAt: number };
export type Invite = { email: string; role: Role; expiresAt: number };
export type Team = { members: Member[]; invites: Invite[] };

export type FetchResult = { leads: number; deletions: number; dropped: number };

export const ROLE_LABEL: Record<Role, string> = { OWNER: 'Owner', STAFF: 'Staff', COMPLIANCE: 'Compliance' };

/** Who may open what (product spec §2). The API enforces the same rules. */
export const can = {
  readLeads: (r: Role) => r === 'OWNER' || r === 'STAFF',
  handleDeletions: (r: Role) => r === 'OWNER' || r === 'COMPLIANCE',
  manage: (r: Role) => r === 'OWNER',
};
