# Plan: merchant subscriptions and real lead delivery

Status: **approved by the owner on 1 November 2026** (section 8), except for the pilot merchant (D7). L-1 and L-2 are implemented ([L-1 report](reports/L-1-report.md), [L-2 report](reports/L-2-report.md)); L-3 and L-4, the relay and real delivery, are not. Written on 1 November 2026, at the owner's request ("Plan real delivery").

Adding networking is an architecture change under guardrails 4, 5, 9, 10 and 13 in [`AGENTS.md`](../AGENTS.md). This document is the review those guardrails require. Nothing here may be built until this plan is merged; L-5 also waits for D7.

## 1. What the owner asked for

- **Subscribe button:** merchant cards the agent identified as habits get a **Subscribe** button.
- **Personal leads:** a subscribed user's personal lead is **actually delivered** to that merchant, so the merchant can make the user an offer.

## 2. What already exists

- **Privacy Gate** (`mobile/src/core/privacy`, with golden parity to Kotlin), which already defines the delivery protocol:
  - **`REVIEWED_SUMMARY_DELIVERY_V1`** covers purpose `MERCHANT_DELIVERY`, destination `MERCHANT` and payload `REVIEWED_SUMMARY`.
  - **It requires** a user action, a SHA-256 digest of the exact payload, and an `EXACT_DELIVERY` consent bound to purpose, destination, payload class, digest and campaign, at most **15 minutes** old and not revoked.
  - **A `LOCAL_PREVIEW` receipt** is denied for delivery (`LOCAL_PREVIEW_CONSENT_NOT_DELIVERY`).
  - **Disabled:** the protocol is not enabled in any build (`PROTOCOL_NOT_ENABLED`).
- **Restricted payloads** (Life Graph history, merchant relationship history, timelines, raw signals, embeddings) are local-only, whatever the consent.
- **Android lead preview** (PR-009):
  - matching uses only observation-backed, reliable relationships (`LocalEvidence`);
  - you review and can edit the exact summary;
  - the receipt is bound to recipient, purpose and summary hash, encrypted at rest, and can be withdrawn;
  - nothing is sent. Not yet ported to iOS ("lead preview with `ox-crypto`" in the [iOS plan](ios-architecture-plan.md)).
- **Architecture review of 29 October 2026, P2:** a connected pilot needs:
  - a reviewed partner contract;
  - the general gate;
  - fresh, delivery-specific consent;
  - a minimal payload protocol;
  - an acknowledgement from the server;
  - and must never replay local-preview consent.

## 3. What "subscribe" means

Guardrail 10 forbids treating one opt-in as permission for future deliveries, and the gate enforces that with the 15-minute exact consent. So **subscribing cannot mean "send my data automatically from now on".** The proposal separates two things:

| | Subscription | Lead delivery |
|---|---|---|
| **What it is** | "I'm interested in offers from Coffee Lab." | One reviewed summary sent to Coffee Lab. |
| **Where it lives** | Only on the phone. | Leaves the phone through the gate. |
| **Consent** | `LOCAL_PREVIEW` receipt. | A fresh `EXACT_DELIVERY` approval of that exact text. |
| **What it allows** | The agent may *prompt* you when a lead is ready to send ("Coffee Lab is a regular of yours. Review and send?"). | Exactly one send. |
| **Undo** | Unsubscribe: the local receipt and summary are deleted, and the merchant is asked to delete what it holds (section 5.6). | Cannot be unsent; deletion is requested. |

The Subscribe button appears only on relationships that pass `LocalEvidence` (confidence at least 0.8, consistent provenance, not synthetic in personal memory), and only for merchants in the partner catalog. Recognising a merchant does not make it a partner.

## 4. What a lead contains (payload)

Payload class `REVIEWED_SUMMARY`, schema `lead.v1`. It is minimal, and you see and can edit it before sending:

```json
{
  "schema": "lead.v1",
  "partnerId": "coffee-lab-nicosia",
  "campaignId": null,
  "summary": "I'm a regular customer and would welcome offers.",
  "replyTo": "mbx_7Q…",
  "createdAt": "2026-11-01T10:00:00Z"
}
```

- **Summary:** a deterministic relationship statement (regular, lapsed, returned), as in PR-009. It has **no amounts, dates, counts, purchase lists or locations**; those classes stay restricted.
- **`replyTo`:** a random **pseudonymous mailbox** ID created for this subscription only. It never repeats across merchants, so merchants cannot link one user's leads.
- **No identity by default:** no name, email, phone or device ID. Sharing contact details is a separate, explicit choice (decision D2).
- **Digest binding:** the digest the gate checks is computed over this exact canonical JSON.

## 5. Proposed architecture

```
iPhone                                                  OX relay (EU)              Merchant
┌──────────────────────────────────────────┐
│ core: LeadComposer → review screen       │
│      → EXACT_DELIVERY consent (≤15 min)  │
│      → Privacy Gate (REVIEWED_SUMMARY_   │
│        DELIVERY_V1) → egress audit       │
│ ox-crypto: seal to merchant's public key │
│ ox-transport (only networking module) ───┼─ HTTPS ─▶ store-and-forward ─▶ merchant inbox
│                                          │◀──────── signed receipt ◀───── merchant ack
│ mailbox poll (only when you open it) ◀───┼───────── replies/offers (sealed to you)
└──────────────────────────────────────────┘
```

### 5.1 End-to-end encryption

- **Sealed on the phone:** each lead is encrypted with the merchant's public key (CryptoKit HPKE) in a new `ox-crypto` Swift module.
- **The relay** sees only the ciphertext, the partner ID and the mailbox ID; it cannot read leads.
- **Merchant keys** come from the signed partner catalog (5.3), never from the relay.

### 5.2 Relay: store and forward, not a profile service

Guardrail 1 forbids a central behavioral-profile service. The relay therefore:
- keeps ciphertext only until the merchant fetches it, at most N days (decision D5);
- has no user accounts and no linkable device identifier;
- logs nothing beyond rate-limit counters, with no IP addresses kept beyond what abuse protection needs.

It is a **separate service and codebase** (decision D3). The app never calls merchant endpoints directly, so merchants never see your IP address.

### 5.3 Partner catalog

- **Contents:** partner ID, display name, merchant resolver aliases, public key and the campaign purposes allowed. Data only, never code (guardrail 9).
- **Signed** with an OX key pinned in the app.
- **For the pilot,** bundled with app releases; downloads come later if ever (decision D4). A catalog entry is the only way a merchant becomes a delivery destination.

### 5.4 `ox-transport`: the only networking code

- **Single caller:** one Swift module, the only place `URLSession` may appear. It is called only from JavaScript with:
  - a gate decision `ALLOW`, with reason `EXACT_USER_CONSENT`;
  - the matching audit row ID;
  - the sealed payload.
- **Host:** only the pinned relay host over TLS with certificate pinning. App Transport Security keeps arbitrary loads off.
- **CI:**
  - `check_mobile.py` keeps rejecting `fetch`, `XMLHttpRequest`, `WebSocket` and `URLSession` everywhere else;
  - it allows `URLSession` only in `modules/ox-transport`;
  - a test checks that its only JavaScript caller goes through the gate.
- **Credentials** (guardrail 13): no API keys in the app or model. If the relay needs proof that requests come from the genuine app, use App Attest in native code (decision D6).

### 5.5 Delivery states (never claim more than is true)

`Ready to review → Approved → Sent to relay → Received by merchant`.

- **Received by merchant** requires a receipt signed by the merchant's key.
- **Failures:** each one is shown, and sending again needs fresh consent if the 15 minutes have passed. There is no background retry with old consent.

### 5.6 Withdrawal and deletion (guardrail 8)

- **Unsubscribing:**
  - deletes the local subscription, the summary ciphertext and the mailbox keys;
  - sends a sealed deletion request, a new payload class `DELETION_REQUEST`, through the gate.
- **Deleting the evidence** behind a subscription (purchases) removes the subscription, as agent messages already work.
- **Under the GDPR,** deletion requests must be honoured by contract (section 7).

### 5.7 Replies and offers

- **Fetching:** merchant replies are sealed to your mailbox key and fetched only when you open the subscription. Polling would be background networking.
- **Display:** they appear in the merchant card and the chat.
- **Redeeming** an offer is `OFFER_ACTIVATION_V1`, a separate protocol and a later slice.

## 6. Delivery slices (each its own PR, after approval)

| Slice | Content | Networking |
|---|---|---|
| **L-1** | Subscribe button, lead review and local subscription, porting PR-009 with `ox-crypto` (Keychain key, AES-GCM). Agent prompts when a lead is ready. | None |
| **L-2** | `lead.v1` schema, canonical JSON and digest; `DELETION_REQUEST` payload class in the gate, with golden parity against Kotlin; signed partner catalog format and verification; HPKE sealing. | None |
| **L-3** | Relay service (separate repository), with retention, rate limits, merchant inbox and signed receipts. Threat model and privacy review. | Server only |
| **L-4** | `ox-transport` module, CI allow-list, certificate pinning, delivery states; gate protocol enabled only in pilot builds. | **First app networking** |
| **L-5** | Pilot with one real merchant under a signed agreement; on-device verification. | Pilot |
| **L-6** | Reply mailbox and offers inbox. | Pilot |

L-1 and L-2 can start after this plan is approved even if the server decisions take longer; they do not change the privacy boundary.

## 7. Legal and platform points (not engineering decisions)

- **GDPR (Cyprus/EU):**
  - the merchant becomes a data controller for each lead;
  - the legal basis is consent (Art. 6(1)(a)), specific for each lead;
  - OX operating the relay is likely a processor;
  - this needs a data processing agreement, a privacy notice, and erasure handling.
- **Behavioral data:** "regular customer" is derived from purchases; check with counsel whether that needs extra care.
- **App Store:**
  - the privacy nutrition label changes from "Data Not Collected";
  - App Tracking Transparency does not apply if leads are not used for cross-app tracking, which the merchant agreement must forbid.
- **Merchant obligations:** no re-identification, no resale, deletion on request. These belong in the partner agreement.

## 8. Owner decisions (1 November 2026)

The owner accepted the recommendations:

- **D1. Networking is approved,** but only as designed here: one `ox-transport` module, called after a gate `ALLOW` with its audit row. Nothing else may use the network.
- **D2. Identity:** (a) pseudonymous mailbox only for the pilot. Attaching a contact detail is not part of the pilot.
- **D3. Relay:** (a) OX operates an EU-hosted, store-and-forward relay.
- **D4. Catalog:** (a) bundled with app releases and signed.
- **D5. Retention:** sealed leads are deleted from the relay after 30 days unread, and as soon as the merchant has fetched them.
- **D6. App Attest:** no recommendation was given. The pilot starts with rate limits only, because App Attest adds a device credential and a call to Apple; revisit before a wider rollout.
- **D7. Pilot merchant: still open.** It needs a named merchant and a signed agreement (section 7) before L-5.

## 9. What does not change

- The Life Graph, its history and every derived relationship stay on the phone.
- Matching and eligibility stay local and deterministic.
- No model decides whether to send or what to conclude. A model may at most reword the summary you then review (RN-7), and its output is validated.
- The deny-by-default gate decides every send; local preview consent never authorizes delivery.
