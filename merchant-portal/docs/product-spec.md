# Product specification: OX Merchant Portal

Adapted from the [lead delivery plan](upstream/lead-delivery-plan.md) (sections 2–5 and 7–8) and the reviewed HTML prototype (`../merchant-portal-prototype/index.v3.html`, the design source of truth for layout, copy and interaction). Where this document and the prototype disagree, this document wins and the prototype is updated.

## 1. Purpose

Give partner merchants a way to:

1. receive leads that OX customers chose to send, and read them only on the merchant's own devices;
2. tell the customer the lead arrived (a signed receipt);
3. reply with an offer;
4. propose campaign rules that customers' phones evaluate locally;
5. honour deletion requests promptly;
6. manage their partner details, keys and team.

And to do all of this **without ever learning who the customer is or what they bought.**

## 2. Users and roles

| Role | Can | Cannot |
|---|---|---|
| **Owner** | Everything below, plus manage team, keys and the agreement | — |
| **Staff** | Read and acknowledge leads, reply, draft campaigns | Manage team, keys or agreement; submit campaigns |
| **Compliance** | Handle deletion requests, export the deletion log | Read lead summaries or replies |

A role change to Owner needs re-authentication (open question Q6 in [decisions](decisions.md)).

## 3. What the merchant may and may not see

The portal shows **only** these fields of a lead: the summary the customer approved, the pseudonymous `replyTo` mailbox ID, the campaign ID (or none), `createdAt`, and delivery metadata (when it was fetched and receipted).

It never shows, stores, derives or implies: names, email, phone, device IDs, amounts, purchase dates or counts, visit history, locations, or any link between two mailboxes. No customer profile, avatar, spend, "last visit" or CRM-style history exists anywhere in the product. The only history per mailbox is the merchant's own replies to it.

Counts on the dashboard are counts of the merchant's own inbox (new leads, open replies, deletion requests, campaigns), never of customers.

## 4. Screens and requirements

Numbered requirements (`FR-x`) are what the build is tested against.

### 4.1 Sign-in and partner setup

- **FR-1** Sign-in with email and a passkey (WebAuthn). Locally, a development sign-in is allowed behind a flag that is off by default.
- **FR-2** First-run setup in three steps: business details and trading names → create the lead key on this device → accept the partner agreement (all obligations ticked).
- **FR-3** Creating the key generates an X25519 lead key pair (and an Ed25519 receipt key pair, see [protocols](protocols.md) §6) **in the browser**. The private keys never leave the browser unencrypted. The user must save a recovery kit (encrypted export) before continuing.
- **FR-4** Finishing setup produces a **catalog entry request**: partner ID, display name, normalized merchant aliases, purpose, public keys. It is shown as "Submitted for catalog review"; it reaches phones only when OX signs a new catalog (decision D4).

### 4.2 Overview

- **FR-5** Count tiles: new leads, replies in relay window, open deletion requests (with the nearest due date), active campaigns.
- **FR-6** "Needs attention" list, the latest leads, relay fetch status, and a short "What this dashboard never shows" note.

### 4.3 Leads

- **FR-7** Fetch sealed leads from the relay; decrypt in the browser; verify each one (see [protocols](protocols.md) §3). A lead that fails to open or validate is shown as **rejected** with the reason, never silently dropped or partially shown.
- **FR-8** List with filters (status, campaign) and search by mailbox ID. Detail view shows the summary, mailbox ID, campaign, received time and the 4-step delivery timeline (Approved → Sent to relay → Fetched → Receipt signed).
- **FR-9** **Sign receipt** (single and bulk). Until signed, the customer's app keeps showing "Sent to relay". Auto-signing on fetch is a setting, off by default.
- **FR-10** Inbox lock: while locked, sealed fields (summary and campaign ID) are not visible, not filterable and not counted.
- **FR-11** Delete a lead locally.

### 4.4 Replies and offers

- **FR-12** Reply to a lead with an offer: title, body (max lengths), optional valid-until date. Links, emails and phone numbers are refused. A soft warning appears on wording that implies knowledge the merchant must not have ("your last visit", "you bought").
- **FR-13** Reply states are only what the merchant can know: **Sent · relay window open**, **Relay window ended**, **Withdrawn by you**, **Withdrawn: customer unsubscribed**. The portal never shows "delivered" or "read".
- **FR-14** Withdraw a reply while it is in the relay window.
- **FR-15** Replying requires the lead to carry a reply key (protocol proposal `lead.v2`, see [decisions](decisions.md) P3). For `lead.v1` leads the Reply action is disabled with an explanation.

### 4.5 Campaigns

- **FR-16** List with status (Draft, Submitted, In catalog, Pausing/Resuming with next catalog, Ended) and a one-line plain-language rule summary.
- **FR-17** Rule builder using only the blocks and limits of [campaign DSL v1](campaign-dsl.md); live plain-language preview; a test against clearly fictional profiles only; shows the exact JSON that would be submitted.
- **FR-18** The builder refuses rules that are too narrow to protect customers (portal minimum widths, [campaign DSL](campaign-dsl.md) §5) and explains why.
- **FR-19** Every campaign the portal emits must be accepted by the upstream decoder (`decodeCampaign`) unchanged.
- **FR-20** The UI states plainly that matching happens on customers' phones and the merchant never learns who matched.

### 4.6 Deletion requests

- **FR-21** Deletion requests arrive sealed through the relay (`deletion.v1`). Each names the lead by digest; the portal finds it, shows the due date (one month from receipt, placeholder, legal review required) and a checklist.
- **FR-22** **Confirm deleted** requires the inbox unlocked and an explicit tick that copies outside the portal are gone. It deletes the lead and all replies to that mailbox, withdraws replies still on the relay, and keeps only `{request ID, received, completed}` in the deletion log.
- **FR-23** A deletion request for an unknown digest is recorded and completed as "nothing held".

### 4.7 Settings

- **FR-24** Catalog entry (read-only, with "Request a change"), lead key fingerprint, devices holding the key, rotate key (new catalog entry), recovery kit, auto-receipt switch.
- **FR-25** Team: invite, change role, remove.
- **FR-26** Agreement and retention: the obligations accepted and when.

### 4.8 How privacy works

- **FR-27** A side panel explaining, in plain language, phone → relay → your devices, what the merchant sees and never sees, and their obligations.

## 5. Non-functional requirements

- **NFR-1 Privacy:** the portal server never holds a private key or plaintext lead; it stores ciphertext and metadata only. Verified by test.
- **NFR-2 Accessibility:** WCAG 2.2 AA. Keyboard-only use of every flow, screen-reader semantics, 200% zoom/reflow at 320 CSS px, reduced motion.
- **NFR-3 Browsers:** current Chrome, Edge, Firefox and Safari.
- **NFR-4 Responsive:** 320 px to wide desktop.
- **NFR-5 Themes:** light, dark and system.
- **NFR-6 No third-party requests** from the web app: no CDNs, fonts, analytics or telemetry. Strict CSP.
- **NFR-7 Parity:** the shared package reproduces the upstream canonical bytes, digests, catalog verification and every campaign decode case in the golden fixture.

## 6. Out of scope for this build

- Real OX relay hosting, App Attest, real customers or real merchants (D6, D7).
- Offer redemption (`OFFER_ACTIVATION_V1`, later upstream slice).
- Changes to the `ox-agent` repository. Anything the portal needs upstream is listed as a proposal in [decisions](decisions.md).
