import type { RuleJson } from '@ox-portal/shared';
import type { Grant, WrappedAccessKey } from '@ox-portal/portal-core';

/** Response shapes of the portal API (apps/portal-api/src and docs/api-contract-v2.md). */

export type Role = 'OWNER' | 'STAFF' | 'COMPLIANCE';
export type User = { id: string; email: string; displayName: string; role: Role };
export type Me = { user: User; csrf: string; authenticatedAt: number };
export type AuthState = { needsSetup: boolean; devLogin: boolean };

export type CatalogStatus = 'DRAFT' | 'SUBMITTED' | 'IN_CATALOG' | 'CHANGE_REQUESTED';
export type NextOxUpdate = { date: string; source: 'CONFIG' | 'DEV_OVERRIDE' } | null;
export type RelayCheck = { at: number; ok: boolean; error: string | null } | null;

export type Partner = {
  id: string;
  displayName: string;
  purpose: string;
  merchantAliases: string[];
  leadKey: string | null;
  receiptKey: string | null;
  hasKeys: boolean;
  keyCreatedAt: number | null;
  keyVersion: number;
  previousKeyVersions: { version: number; replacedAt: number; retireAfter: number | null }[];
  agreementAcceptedAt: number | null;
  catalogStatus: CatalogStatus;
  /** Deprecated alias of autoConfirmReceipts. */
  autoReceipt: boolean;
  autoConfirmReceipts: boolean;
  autoApplyDeletions: boolean;
  relayConnected: boolean;
};

export type LeadStatus = 'SEALED' | 'OPEN' | 'REJECTED';
export type RejectReason = 'CANNOT_OPEN' | 'NOT_CANONICAL' | 'INVALID_PAYLOAD' | 'WRONG_PARTNER' | 'UNKNOWN_CAMPAIGN' | 'MAILBOX_MISMATCH' | 'DUPLICATE';

/** A stored lead (a customer's request): ciphertext plus what a browser reported after opening it. */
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
export type Reply = {
  replyId: string;
  leadId: string;
  mailbox: string;
  title: string;
  /** The offer text as stored by the API: the code is replaced by "{code}". */
  body: string;
  validUntil: string | null;
  sentAt: number;
  state: ReplyState;
  redemption: { expiresAt: number; redeemedAt: number | null } | null;
};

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
  completedBy?: 'user' | 'automatic' | null;
  heldLeads: number;
  heldReplies: number;
};

export type CampaignStatus = 'DRAFT' | 'SUBMITTED' | 'IN_CATALOG' | 'PAUSING' | 'PAUSED' | 'RESUMING' | 'WITHDRAWN';
export type CampaignWire = { version: 1; id: string; merchantId: string; synthetic: false; validFrom: string; validUntil: string; rule: RuleJson };
export type GoesLive = { expected: string | null; reason: 'NEXT_OX_UPDATE' | 'SCHEDULED_START' | null };
export type Campaign = { id: string; campaign: CampaignWire; status: CampaignStatus; updatedAt: number; submittedAt: number | null; goesLive?: GoesLive };

export type Overview = {
  newLeads: number;
  repliesInWindow: number;
  openDeletions: number;
  nextDeletionDue: number | null;
  activeCampaigns: number;
  nextOxUpdate?: NextOxUpdate;
  lastRelayCheck?: RelayCheck;
};

export type Updates = { newLeads: number | null; newDeletionRequests: number | null; latest: number | null; now: number; lastRelayCheck: RelayCheck };

export type Member = { id: string; email: string; displayName: string; role: Role; createdAt: number };
export type Invite = { email: string; role: Role; expiresAt: number };
export type Team = { members: Member[]; invites: Invite[] };

export type AccessStatus = 'NO_ACCESS_KEY' | 'WAITING' | 'GRANTED' | 'NEEDS_UPDATE';
export type AccessWrap = { credentialId: string; prfSalt: string; wrapped: WrappedAccessKey; createdAt: number };
export type AccessKeyView = { publicKey: string; createdAt: number; wraps: AccessWrap[] } | null;
export type MyGrant = { grant: Grant | null; grantedAt: number | null; status: AccessStatus; currentKeyVersion: number | null };
export type TeamAccessMember = {
  userId: string;
  email: string;
  displayName: string;
  role: Role;
  accessKey: { publicKey: string; createdAt: number } | null;
  grant: { grantedAt: number; grantedBy: string; keyVersions: number[]; accessKeyMatches: boolean } | null;
  status: AccessStatus;
};
export type TeamAccess = { currentKeyVersion: number | null; requiredKeyVersions: number[]; members: TeamAccessMember[] };

export type CodeStatus = 'VALID' | 'ALREADY_USED' | 'EXPIRED' | 'WITHDRAWN' | 'UNKNOWN' | 'REDEEMED';
export type CodeResult = { status: CodeStatus; offer: { title: string; issuedAt: number; expiresAt: number } | null; redeemedAt: number | null; redeemedBy: string | null; repeat?: boolean };

export type OfferStats = {
  offers: { title: string; issued: number; redeemed: number; open: number; lastIssuedAt: number }[];
  campaigns: { campaignId: string | null; issued: number; redeemed: number }[];
  totals: { issued: number; redeemed: number };
};

export type ComplianceEntry = { id: number; at: number; actor: 'user' | 'automatic' | 'system'; userId: string | null; userName: string | null; action: string; subject: string | null };

export type FetchResult = { leads: number; deletions: number; dropped: number };

export const ROLE_LABEL: Record<Role, string> = { OWNER: 'Owner', STAFF: 'Staff', COMPLIANCE: 'Compliance' };

/** Who may open what (product spec §2, contract roles). The API enforces the same rules. */
export const can = {
  readLeads: (r: Role) => r === 'OWNER' || r === 'STAFF',
  checkCodes: (r: Role) => r === 'OWNER' || r === 'STAFF',
  handleDeletions: (r: Role) => r === 'OWNER' || r === 'COMPLIANCE',
  manage: (r: Role) => r === 'OWNER',
};
