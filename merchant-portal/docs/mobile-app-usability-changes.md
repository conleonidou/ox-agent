# What the OX iPhone app should change to raise usability for merchants and customers

| | |
|---|---|
| **Audience** | OX mobile app team (engineering, design), OX product owner |
| **Status** | Recommendation for decision. Nothing in this document is approved or scheduled. |
| **Date** | 25 November 2026 |
| **Sources** | `ox-agent` (read-only copy at `D:\AI\Courses\648\project\ox-agent`): `AGENTS.md`, `docs/lead-delivery-plan.md`, `docs/app-guide.md`, `mobile/`. Merchant portal: `README.md`, `docs/decisions.md`, `docs/protocols.md`, `docs/campaign-dsl.md`, `docs/ux-review/ux-review.md`. MAI648 course lectures (cited as "L02 p.31" = Lecture 02, page 31). |
| **Legal note** | Every GDPR statement below is an engineering reading, not legal advice. It must be confirmed by legal counsel under Cyprus and EU law before implementation. |

---

## 1. Summary: the five changes that matter most

The merchant portal is being redesigned (passkeys, automatic relay checks, task-based home, templates, counter redemption codes, automatic receipts and deletions, guided setup, honest campaign timing, phone-first layout, merchant vocabulary). That redesign needs no app changes, but it cannot close the loop between a merchant's offer and a customer's visit on its own. Today the app stores a subscription on the phone and sends nothing (`mobile/src/app/lead/[merchantId].tsx`: "Nothing is sent"). The five changes below would give both sides a working, honest and private loop.

1. **Build the delivery loop as one pilot slice (A-1 to A-4).** Add `ox-transport` with the `sealed.v1` envelope and relay client, `lead.v2` with a per-mailbox `replyKey`, `catalog.v2` receipt verification, and correct sealing of `deletion.v1`. The portal already implements its side of every one of these formats. One defect must be fixed first: `seal()` in `mobile/src/platform/sealer.ts` seals deletion requests with the HPKE `info` string `OX lead.v1` (`LeadSealer.swift` line 14), so the portal cannot open them.
2. **Add a reply inbox and an offer wallet with a "Show at counter" screen (A-5, B-1).** Customers need one place to find offers, and staff need a large, legible redemption code to type into the portal's new counter check. Redemption works offline and sends nothing from the phone.
3. **Make campaigns work, and faster (B-2, B-3).** The campaign evaluator (`mobile/src/core/campaigns/evaluator.ts`) is ported and tested but no screen calls it, and `catalog.v1` carries campaign IDs only. Bundle signed campaign definitions in the catalog, evaluate them on the phone, and allow signed catalog updates to be fetched separately from app releases (still signed with the pinned OX key, rollback-protected and data-only).
4. **Redesign subscribe, send and unsubscribe around honest states (C-1 to C-3).** Use one review screen for the exact text, recipient and purpose. Show a delivery timeline that never claims more than is proven (*Sent* is not *Received*). Confirm an unsubscribe and show the status of the deletion request. Stop withdrawing subscriptions silently when evidence ages: today `reconcileLeads` (`mobile/src/state/memory.ts`) withdraws them without telling the customer, and once delivery is live this would send deletion requests the customer never asked for.
5. **Build trust through explanation and restraint (C-4, C-5, D-1, D-3).** Add a "Why am I seeing this?" panel for every offer and Subscribe button, and a "What you've shared" ledger read from the existing egress audit. Notifications for offers stay local, need their own opt-in, are capped and hide their content on the lock screen. Every new screen meets WCAG 2.2 AA and Apple HIG accessibility.

Everything proposed keeps the OX privacy model. Merchants never receive identity, amounts, visit counts, purchase history or per-person matching. The few aggregate signals discussed are optional, threshold-protected, and need agreement from the OX owner and legal counsel (section 8).

---

## 2. Context and constraints

### 2.1 Where the app is today

| Area | State in `ox-agent` | Evidence |
|---|---|---|
| Subscribe | Local only. A `LOCAL_PREVIEW` receipt with an encrypted summary is stored on the phone. | `mobile/src/data/leads.ts` (`LeadConsentRepository`), `mobile/src/app/lead/[merchantId].tsx` |
| Who sees Subscribe | Partners in the signed, bundled catalog, for places with at least 4 purchases in 365 days and passing `checkEvidence`. | `mobile/src/core/leads/index.ts` (`matchLead`, `LEAD_MIN_PURCHASES_365D`), `mobile/src/data/partners.ts` |
| Wire formats | `lead.v1`, `deletion.v1`, canonical JSON and digests exist. No `replyKey`. | `mobile/src/core/leads/payload.ts` |
| Catalog | `catalog.v1`, Ed25519-verified against a pinned key, bundled with releases (D4). Campaign IDs only. | `mobile/src/core/leads/catalog.ts`, `mobile/src/platform/catalog.ts` |
| Sealing | HPKE to the partner key, with `info` fixed to `OX lead.v1` for every payload. No open, mailbox key or reply support. | `mobile/modules/ox-crypto/ios/LeadSealer.swift`, `mobile/modules/ox-crypto/index.ts` |
| Privacy Gate | `REVIEWED_SUMMARY_DELIVERY_V1`, `DELETION_REQUEST_V1`, `OFFER_ACTIVATION_V1`, `PRIVACY_SAFE_METRIC_V1` and `ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1` are defined. None is enabled. | `mobile/src/core/privacy/gate.ts`, `egress.ts` |
| Campaigns | DSL, decoder and evaluator are ported with golden parity. No caller in the app. | `mobile/src/core/campaigns/*` |
| Networking | None. `scripts/check_mobile.py` rejects `fetch`, `URLSession` and similar everywhere. | `AGENTS.md` guardrail 5 |
| Notifications | Local notifications only, plus a daily background refresh (`BGTaskScheduler`). | `mobile/modules/ox-notifications`, `mobile/app.json`, `mobile/src/core/agent/notifications.ts` |
| Backups | Memory is excluded from iCloud and computer backups. | `mobile/src/app/privacy.tsx` ("Backups") |

Upstream slices L-3 (relay), L-4 (transport), L-5 (pilot) and L-6 (reply mailbox and offers inbox) are not built (`docs/lead-delivery-plan.md` §6). Decision D7 (pilot merchant) is open.

### 2.2 What the portal already provides (built, as proposals P1 to P7)

From `merchant-portal/docs/protocols.md` and `docs/decisions.md`: the `sealed.v1` envelope (P1), deletion sealing with `info` `OX deletion.v1` (P2), `lead.v2` with `replyKey` (P3), `catalog.v2` with `receiptKey` and signed `receipt.v1` (P4), campaign definitions submitted to OX for bundling (P5), `reply.v1` with limits and content rules (P6), and the relay HTTP API (P7, local build). The portal accepts both `lead.v1` and `lead.v2`, but can reply only to `v2`.

### 2.3 Limits the merchant sees today because of the app

- A merchant cannot know whether an offer was delivered, read or used. The only signal is a redemption code typed in at the counter.
- Campaigns reach phones only through app releases, because the catalog is bundled (D4).
- Replies, signed receipts, deletion sealing and the relay exist only on the portal side.

### 2.4 Guardrails every change must respect (from `AGENTS.md`)

- **G1:** local-first; no central behavioural profile.
- **G2 and G9:** deterministic campaign matching with a typed DSL; no server-supplied code.
- **G3:** models never authorise egress or redeem offers.
- **G4:** every egress passes the deny-by-default Privacy Gate with an audit row.
- **G5:** no hidden networking; each new use needs review. D1 allows only `ox-transport` after a gate `ALLOW`.
- **G8:** deletion propagates.
- **G10:** consent is bound to purpose and payload; a local preview never authorises delivery.
- **G11:** no over-the-air code updates.
- **G13:** credentials stay out of models.

Where a recommendation needs one of these to change, it says so and lists the change as an owner decision.

### 2.5 How to read each item

Each item lists: **Problem**, **Proposed change**, **App files and modules**, **Protocol and format impact** (with portal support), **Privacy and GDPR**, **Effort**, **Priority** and **HCI rationale**.

- **Effort** is for one experienced engineer: **S** up to 1 week, **M** 1 to 3 weeks, **L** more than 3 weeks. It excludes legal and owner review time.
- **Priority:** **Must** means the loop or a legal duty fails without it. **Should** means a large usability gain. **Could** means valuable but optional.

---

## 3. Group A: required to close the loop

### A-1. `ox-transport`, the `sealed.v1` envelope and the relay client (slice L-4)

- **Problem.** No byte can leave the phone, so the portal's inbox, receipts and replies have nothing to work with. Merchants see an empty inbox, and customers see "Subscribed" with no outcome.
- **Proposed change.** Implement `mobile/modules/ox-transport` exactly as approved in plan §5.4 and decision D1:
  - one Swift module, the only place `URLSession` is allowed;
  - certificate pinning to a single relay host;
  - called only from one JavaScript entry point, which takes a gate `ALLOW` with reason `EXACT_USER_CONSENT` (or `DELETION_OF_DELIVERED_DATA`), its audit row ID and the sealed bytes.

  It speaks the portal's relay API (P7): `POST /envelopes` to submit and `GET /mailboxes/{mbx}` to fetch receipts and replies. The `sealed.v1` envelope carries only `schema`, `kind`, `partnerId`, `mailbox`, `enc`, `ct` and `sentAt`.

  Persist each delivered lead in a new local table: digest, mailbox ID, campaign ID, `EXACT_DELIVERY` consent and state. The gate's deletion rule needs that receipt later (`gate.ts`, `deletionRequest`: `PRIOR_DELIVERY_REQUIRED`). Enable `REVIEWED_SUMMARY_DELIVERY_V1` and `DELETION_REQUEST_V1` only in pilot builds.
- **App files and modules.** New `mobile/modules/ox-transport/`; `mobile/src/platform/` (new `transport.ts`); `mobile/src/data/schema.ts` and `leads.ts` (delivered-lead table); `mobile/src/state/memory.ts` (gate construction with enabled protocols per build); `scripts/check_mobile.py` (allow-list `URLSession` only in `ox-transport`, plus a test that its only caller goes through the gate); `mobile/app.json` (App Transport Security stays strict).
- **Protocol and format impact.** Adopts P1 (`sealed.v1`) and P7 (relay API). **Portal support:** both are implemented, with a local relay stand-in. The real L-3 relay must match.
- **Privacy and GDPR.** This is the first app networking, already approved in D1. The relay sees ciphertext, partner ID and mailbox ID only, and keeps no IP logs beyond abuse counters (plan §5.2). The App Store privacy label changes from "Data Not Collected" (plan §7). The merchant becomes a controller of each lead, and OX is likely a processor for the relay. A DPA and privacy notice are required; counsel must confirm.
- **Effort.** L. **Priority.** Must.
- **HCI rationale.** Without delivery, the system cannot give the feedback that closes Norman's gulf of evaluation ("What's the current system state?", L02 p.31). The customer's action has invisible effects, which "lead to repeated execution of actions" (L02 p.56).

### A-2. `lead.v2` with a per-mailbox `replyKey`

- **Problem.** `lead.v1` has no key for replies (plan §5.7 says replies are "sealed to your mailbox key", but no key is sent). The portal therefore cannot answer a `v1` lead, and the merchant's main action, making an offer, is blocked.
- **Proposed change.** For each subscription, generate an X25519 key pair in `ox-crypto`. Keep the private key in the Keychain (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, as the existing summary key does). Put the public key in `lead.v2.replyKey`. The key sits inside the sealed, digested lead, so the relay cannot swap it. Add `openReply(enc, ct, mailboxKeyRef, partnerId)` to `ox-crypto`, using HPKE base mode with `info` `OX reply.v1` and the partner ID as AAD (protocols §7). Delete the key pair with the subscription.
- **App files and modules.** `mobile/modules/ox-crypto/ios/` (key generation, open), `mobile/modules/ox-crypto/index.ts`, `mobile/src/core/leads/payload.ts` (`LeadPayloadV2`, `isValidLeadPayloadV2`, golden fixtures), `mobile/src/platform/sealer.ts`.
- **Protocol and format impact.** Adopts P3. **Portal support:** it accepts `lead.v2` and replies only to `v2`. The Kotlin golden fixtures are frozen (guardrail 11), so `v2` needs new TypeScript-only fixtures, agreed with the owner.
- **Privacy and GDPR.** A new random key per mailbox cannot be linked across merchants. This matches the mailbox ID rule in `payload.ts` (`mailboxId`).
- **Effort.** M. **Priority.** Must.
- **HCI rationale.** It enables the conversation the customer asked for when subscribing, so the system matches the customer's mental model of "subscribe, then receive offers" (L02 p.52).

### A-3. `catalog.v2` receipt key and verified "Received by merchant"

- **Problem.** Plan §5.5 requires a signed receipt before the app may say *Received by merchant*. `catalog.v1` has only the X25519 `leadKey`, which cannot sign. Without a receipt, the app would either over-claim delivery or show *Sent* forever.
- **Proposed change.** Accept `catalog.v2`, which is `catalog.v1` plus a per-partner Ed25519 `receiptKey`. Keep `parseCatalog`'s exact-keys, reject-whole behaviour. Verify each `receipt.v1` fetched from the mailbox with the existing `OxCrypto.verifySignature`. Check `partnerId`, `leadDigest` and `replyTo` against the local delivered-lead row, and only then move the state to *Received by merchant*. Ignore unverifiable receipts, and record them in a diagnostic count without showing an error to the customer.
- **App files and modules.** `mobile/src/core/leads/catalog.ts` (v2 parser, golden tests), new `mobile/src/core/leads/receipt.ts`, `mobile/src/data/leads.ts` (state transitions), `mobile/src/platform/catalog.ts`.
- **Protocol and format impact.** Adopts P4. **Portal support:** it signs receipts in the browser. The redesign makes receipts automatic, which settles open question Q3 in favour of auto-signing on fetch.
- **Privacy and GDPR.** No new data leaves the phone. A receipt helps the customer exercise and evidence their rights (GDPR Art. 7 and Art. 15).
- **Effort.** M. **Priority.** Must.
- **HCI rationale.** Nielsen heuristic 1, visibility of system status (L12 p.27). The status must be true, which is Norman's feedback and causality (L02 p.53, p.56).

### A-4. Correct sealing of `deletion.v1`, and a deletion confirmation

- **Problem.** `seal()` in `mobile/src/platform/sealer.ts` accepts `DeletionPayloadV1` but calls `OxCrypto.sealLead`, whose `info` is fixed to `OX lead.v1` (`LeadSealer.swift` line 14). The portal opens deletions with `OX deletion.v1` (P2), so every deletion request from the current code would be rejected as `CANNOT_OPEN`, and the merchant could never honour it. The customer also has no way to know a deletion was carried out.
- **Proposed change.**
  1. Pass the schema to native code and derive `info` from it (`OX lead.v1`, `OX lead.v2`, `OX deletion.v1`), with a golden test across the app and portal.
  2. Send the deletion through `DELETION_REQUEST_V1`. The gate needs no tap or fresh consent for it.
  3. Show the customer *Deletion requested* and then *Deletion confirmed by {merchant}* when a signed confirmation arrives. Propose `receipt.v1` with a `kind` of `lead` or `deletion`, or a separate `deletion-receipt.v1`, signed with the same `receiptKey`. The portal redesign item 6 ("automatic deletion handling") can produce it.
- **App files and modules.** `mobile/modules/ox-crypto/ios/LeadSealer.swift`, `OxCryptoModule.swift`, `mobile/src/platform/sealer.ts`, `mobile/src/data/leads.ts`, `mobile/src/app/lead/[merchantId].tsx`.
- **Protocol and format impact.** Adopts P2. The deletion confirmation is a **new proposal** (call it P8) that needs portal and owner agreement. **Portal support:** P2 is implemented. P8 is not yet.
- **Privacy and GDPR.** This directly supports the right to erasure (Art. 17) and the one-month response duty (Art. 12(3)). Counsel to confirm the deadline and evidence wording.
- **Effort.** S for the sealing fix, M with the confirmation. **Priority.** Must. Fix the sealing before any pilot.
- **HCI rationale.** Shneiderman's rule "design dialogs to yield closure". Error prevention and recovery (Nielsen heuristics 5 and 9, L12 p.27). A wrong `info` string is a silent failure the user can never diagnose (L02 p.82, error severity).

### A-5. Reply inbox in the app (slice L-6)

- **Problem.** Merchants can write offers in the portal (`reply.v1`), but the app has no mailbox, so offers never reach a customer.
- **Proposed change.** Fetch `GET /mailboxes/{mbx}` for the customer's active subscriptions **when the customer opens OX or a subscription**, as plan §5.7 requires (no background polling unless D-2 is approved). Then:
  - Open each reply with A-2.
  - **Validate it again on the phone:** canonical JSON, schema, `partnerId` equal to the subscription's partner, `inReplyTo` equal to a delivered lead's digest, title of 80 characters or fewer, body of 500 or fewer, no URLs, e-mail addresses or phone numbers. Protocols §7 says the phone should check again.
  - Render it as plain text only: no links, images or rich text.
  - Store the opened reply encrypted under the existing device key.
  - Honour withdrawals (`DELETE …/replies/{id}` means "withdrawn by {merchant}").
  - Delete expired offers locally a fixed time after `validUntil` (proposed: 30 days).
- **App files and modules.** New `mobile/src/core/offers/` (pure validation of `reply.v1`, golden tests), `mobile/src/data/` (offers repository and schema), `mobile/src/state/life-graph.tsx` (offers in the snapshot), screens in B-1.
- **Protocol and format impact.** Adopts P6 and the mailbox read in P7. **Portal support:** implemented. Open question Q2 (does the relay delete a reply once fetched?) must be settled. The app should assume it may fetch a reply more than once and de-duplicate by `replyId`.
- **Privacy and GDPR.** Fetching reveals to the relay that a mailbox is active, and when. That is acceptable under D3/D5 with no IP retention. Offers are direct marketing that the customer requested. Unsubscribing must also stop them (Art. 21(2)–(3) and ePrivacy Art. 13; counsel to confirm).
- **Effort.** L. **Priority.** Must.
- **HCI rationale.** It completes the user's goal in Norman's action cycle: the customer subscribed in order to receive offers (L02 p.27–28). The content rules are constraints that prevent misleading or unsafe content (L02 p.53).

---

## 4. Group B: merchant value (feedback, campaigns, results)

### B-1. Offer wallet and a "Show at counter" screen with the redemption code

- **Problem.** Portal redesign item 5 puts a redemption code inside each offer, and staff type it in at the counter to verify it and count its use. The current approved formats have no structured code field, so the code would sit inside the body text. The customer then has to find it in a paragraph and read it out at a busy counter, and staff may mistype it. Merchants get results only if this moment works.
- **Proposed change.**
  - **Offers list.** Add an "Offers" section on home and on each partner's place screen, listing valid offers first (merchant, title, "Valid until Sun 14 Dec"), then used and expired ones.
  - **Offer detail.** Show title, body, validity and a primary button, **Show at counter**.
  - **Counter screen.** A full-screen, high-contrast card with the merchant's display name from the signed catalog, the offer title, and the code in very large monospaced type grouped in short chunks (for example `7KQ4 · M2XP`). VoiceOver reads it character by character. The screen has no time limit, an optional brightness boost, and works fully offline.
  - **After the visit.** The customer can tap **Mark as used**, which is local only, to move the offer to "Used".
  - **Code field.** Propose `reply.v2` with an optional structured `code` field. Until it exists, extract the code deterministically from the body with the portal's documented pattern, never with a model (guardrail 3).
- **App files and modules.** New screens `mobile/src/app/offers.tsx` and `mobile/src/app/offer/[id].tsx`; `mobile/src/components/` (offer row, counter card); `mobile/src/app/index.tsx` (home section); `mobile/src/app/relationship/[merchantId].tsx` (partner card); `mobile/src/ui/` (reuse `Card`, `Badge` and `Button`).
- **Protocol and format impact.** It works with `reply.v1` and the portal's code-in-offer approach. `reply.v2.code` is a **new proposal** (P9): a format change in the portal composer and the app validator. **Portal support:** the counter check is being built now.
- **Privacy and GDPR.** Showing a code at the counter sends nothing from the phone. Staff learn only what they witness: this person holds this offer. If the offer came from a narrow campaign, showing it reveals that the customer matched that campaign, for example "welcome back" reveals a lapse. C-4 explains this to the customer before they use the offer, and minimum campaign widths (portal Q1) limit it.
- **Effort.** M. **Priority.** Must.
- **HCI rationale.**
  - Recognition rather than recall (L02 p.63; Nielsen heuristic 6).
  - Chunking a short code respects short-term memory limits of 7 ± 2 items (L04 p.14; L02 p.26).
  - Context of use: standing at a noisy counter, possibly shown to another person (L03 p.23).
  - WCAG 2.2: 2.2.1 Timing Adjustable (no auto-dismiss); 1.4.3 contrast; 1.4.4 Resize Text.

### B-2. Signed catalog and campaign updates fetched separately from app releases

- **Problem.** Under D4, catalog and campaign changes reach phones only with an app release, so the portal must say "goes live with the next OX update, expected …" (redesign item 8). Merchants cannot run a seasonal or two-week campaign, and a compromised merchant key cannot be revoked quickly (portal Q5).
- **Proposed change.** Keep the bundled catalog as the floor. In addition, fetch a signed catalog document through `ox-transport` on a fixed schedule (for example on app open, at most once a day). Rules for the downloaded catalog:
  - It is verified with the **same pinned key** and the same `verifyCatalog`. A failed verification falls back to the last good catalog.
  - **Rollback protection:** accept only an `issuedAt` newer than the current catalog's.
  - **Expiry:** add an `expiresAt`, after which partners are hidden rather than trusted.
  - **Data only:** the DSL is decoded by the existing `decodeCampaign`, and no code is accepted (guardrails 9 and 11).
  - **Same request for everyone:** the whole catalog, or at most a country-level shard, with no identifiers or cookies, so the request reveals nothing about the customer's shops.
- **App files and modules.** `mobile/src/platform/catalog.ts` (layered catalog source), `mobile/src/core/leads/catalog.ts` (`expiresAt`, monotonic check), `mobile/modules/ox-transport` (one new endpoint), `scripts/check_mobile.py` (endpoint allow-list).
- **Protocol and format impact.** It changes decision D4 and is a new networking use under guardrail 5, so it **needs an owner decision and its own review**. It adds `expiresAt` to the catalog and a relay or static endpoint. **Portal support:** the portal's honest-timing copy (item 8) would change to "live within a day of OX approval".
- **Privacy and GDPR.** The same request for every user means the downloaded data is not personal data about the customer. IP addresses are seen at the transport layer, so apply the relay's no-IP-logging rule. Counsel to confirm.
- **Effort.** M. **Priority.** Should. It is the largest merchant usability gain after the loop itself.
- **HCI rationale.** Efficiency (L02 p.75 and p.78) and matching the merchant's real-world timescale (Nielsen heuristic 2). It also allows an iterative, measured campaign practice (L03 p.14–15; L12 p.9).

### B-3. Wire local campaign evaluation into the app (campaign-aware prompts)

- **Problem.** `evaluateCampaign` exists, is golden-tested, and is never called from a screen or state module. The catalog carries campaign IDs but not definitions (portal P5). As a result, a merchant's campaign cannot change anything a customer sees, and leads always carry `campaignId: null`.
- **Proposed change.** Distribute campaign definitions (DSL v1 JSON) inside the signed catalog (P5). In the daily check (`dailyCheck` in `mobile/src/state/memory.ts`), evaluate each partner's active campaigns against that place's entry. Keep results on the phone. For an `ELIGIBLE` result, the agent may prompt once:

  > "Coffee Lab has a welcome-back offer for its regulars. Review and send your interest?"

  The prompt opens C-1 with `campaignId` set. Treat `UNRESOLVED` results as "do not prompt" (guardrail 7), and never show a campaign's rule to the merchant's side. Limit prompts to one per partner per campaign.
- **App files and modules.** `mobile/src/core/campaigns/` (no rule changes), `mobile/src/core/leads/catalog.ts` (campaign definitions in `catalog.v2`), `mobile/src/state/memory.ts`, `mobile/src/core/agent/` (a new agent message kind for campaign prompts).
- **Protocol and format impact.** Adopts P5. Open question Q1 (minimum rule widths) should be enforced in **OX catalog review and the phone decoder**, not only in the portal, because the portal checks are "not a security boundary" (`campaign-dsl.md` §5). **Portal support:** it submits campaign JSON, and `catalog-tool` can bundle it in a development catalog.
- **Privacy and GDPR.** Matching stays local and deterministic (guardrails 2 and 9). The merchant learns about a match only if the customer sends a lead naming the campaign, and narrow rules could make that a fact about the customer, hence the minimum widths. Local evaluation of purchase-derived states may count as profiling (Art. 4(4)), though not as a decision with legal or similarly significant effect (Art. 22). Counsel to confirm, and the privacy notice must describe it (L08 p.38).
- **Effort.** M. **Priority.** Must, because without it campaigns have no effect.
- **HCI rationale.** Direct guidance, the "next best" step offered at the right moment (L06 p.62), with the user keeping control (Shneiderman's "support internal locus of control").

### B-4. Optional "offer used" signal sent by the customer (`OFFER_ACTIVATION_V1`)

- **Problem.** Merchants want to know whether offers work. The counter code (portal item 5) already counts uses that staff type in, but missed entries undercount.
- **Proposed change.** On the offer screen, after **Show at counter**, offer an explicit choice: **Tell {merchant} I used it**. One tap sends a sealed, minimal activation token through `OFFER_ACTIVATION_V1` and the relay. The gate already requires `userInitiated` and a campaign ID (`gate.ts`). Proposed token: `{schema:"activation.v1", partnerId, replyId, code, createdAt}`. Never send it automatically, never on a timer, and never in a batch.
- **App files and modules.** `mobile/src/core/offers/` (token builder), `mobile/src/core/privacy/` (extend the protocol mapping), `mobile/src/data/` (audit), offer screen.
- **Protocol and format impact.** The gate requires `campaignId` for `OFFER_ACTIVATION_V1`, but most replies answer a lead without a campaign. Either let replies carry a campaign ID, or adjust the gate rule to bind to a `replyId` instead. This changes the gate's golden behaviour and **needs an owner decision**. The token format is a **new proposal** (P10). **Portal support:** none yet. It would mark the code as used.
- **Privacy and GDPR.** It reveals only what the counter already witnessed. It must not carry the mailbox key, timestamps finer than a day, or anything that links to other mailboxes. A DPIA note is needed. This adds little beyond the counter code, so it is optional.
- **Effort.** M. **Priority.** Could.
- **HCI rationale.** It gives the customer control and closure (Shneiderman), and avoids hidden data flows that would damage trust (L08 p.12–13, transparency and privacy agency).

### B-5. Fixed, one-tap customer responses to an offer

- **Problem.** The merchant cannot tell a disinterested customer from an unreached one. Customers have no polite way to say "not for me" other than unsubscribing.
- **Proposed change.** Under each offer, show two fixed responses: **Thanks** and **No more offers like this**. Each is a pre-written, reviewed payload sent only on tap, through a reviewed-summary style protocol with exact consent shown inline ("Sends 'No more offers like this' to Coffee Lab"). The second also lets the customer unsubscribe in the same step. There is no free text: customer-initiated chat stays out of scope, as the portal UX review §10 records.
- **App files and modules.** Offer screen; `mobile/src/core/leads/payload.ts` (new response schema); gate mapping.
- **Protocol and format impact.** A **new payload class and protocol** (P11) that needs gate review, plus portal display ("Customer said: No more offers like this"). **Portal support:** none yet.
- **Privacy and GDPR.** Each response is its own consented send (guardrail 10). "No more offers like this" is an objection to direct marketing (Art. 21(3)), which the merchant must honour. Counsel to confirm.
- **Effort.** M. **Priority.** Could. Run it after the pilot shows demand.
- **HCI rationale.** User control and freedom (Nielsen heuristic 3), and a fixed menu based on recognition (L02 p.63).

### B-6. Verified partner identity, shown the same way everywhere

- **Problem.** The customer cannot tell a real partner from a look-alike shop name, and the merchant cannot tell how they appear in OX (portal UX review N-9).
- **Proposed change.** Wherever a partner appears (subscribe sheet, offers, counter screen), show the catalog `displayName` and `purpose` with a small "OX partner" badge. Tapping it explains: "Listed in OX's signed partner list. OX checked this business; it can't see your purchases." Never show a merchant-supplied logo or link. Use the same layout the portal previews (portal N-9).
- **App files and modules.** `mobile/src/ui/badge.tsx`, `mobile/src/app/lead/[merchantId].tsx`, offer screens.
- **Protocol and format impact.** None. It uses existing catalog fields. **Portal support:** a preview is proposed (N-9).
- **Privacy and GDPR.** None.
- **Effort.** S. **Priority.** Should.
- **HCI rationale.** Consistency and standards (Nielsen heuristic 4), and credible explanations (L08 p.53). Usable security means making the security property visible (L09 p.4).

---

## 5. Group C: customer experience

### C-1. One review-and-send flow for subscribing

- **Problem.** The current sheet (`lead/[merchantId].tsx`) records a local opt-in and says "Nothing is sent". Plan §3 then asks for a second review when a lead is ready to send. Once delivery exists, a customer who wants offers now would review the same text twice, minutes apart. The summary is also free text of up to 1,000 characters: the footnote says "No amounts, dates, purchase counts or identity", but nothing stops a customer typing a phone number or e-mail address, which decision D2 excludes from the pilot.
- **Proposed change.** One sheet with four parts, each on its own card:
  1. **To:** the verified partner (B-6) and the purpose.
  2. **What you'll share:** the exact text, editable.
  3. **What's never shared:** name, contact details, amounts, dates, visit counts, places.
  4. **What happens next:** "Coffee Lab can reply with offers for up to 30 days. You can stop at any time."

  The primary button is **Send to Coffee Lab**. One tap creates both the local subscription receipt and a fresh `EXACT_DELIVERY` consent bound to the exact `lead.v2` digest, then sends at once. A secondary **Save for later** keeps today's local-only behaviour. Add a deterministic check that blocks e-mail addresses, phone numbers and URLs in the summary and explains why (the same rule set the portal applies to replies). Keep the suggested wording short and true. The current "I have previously purchased from …" is good.
- **App files and modules.** `mobile/src/app/lead/[merchantId].tsx`, `mobile/src/core/leads/index.ts` (contact-detail check), `mobile/src/data/leads.ts`.
- **Protocol and format impact.** None beyond A-1 and A-2. Creating both receipts from one explicit tap **needs owner confirmation** that it satisfies guardrail 10. It is not silent: the exact payload is on screen when the customer taps.
- **Privacy and GDPR.** Consent is specific, informed and unambiguous for this one lead (Art. 4(11), Art. 6(1)(a), Art. 7). The contact-detail check enforces D2 by design (Art. 25).
- **Effort.** M. **Priority.** Must.
- **HCI rationale.** Fewer steps for the same goal (efficiency, L02 p.78). Constraints that prevent errors (L02 p.53; Nielsen heuristic 5). A clear statement of what is and is not shared aligns the customer's mental model with the system (L02 p.52).

### C-2. A delivery timeline that never over-claims

- **Problem.** The only states today are *Subscribed* and *Not subscribed*. Plan §5.5 defines *Ready to review → Approved → Sent to relay → Received by merchant* and forbids background retries with old consent.
- **Proposed change.** Show a compact timeline on the partner card and offer screens:
  - *Sent* (to OX's relay).
  - *Received by Coffee Lab* (verified receipt, A-3).
  - *Offer received* (A-5).

  Each step has a plain timestamp ("Today 10:04"). If sending fails: "Not sent. Your text is saved; sending again asks you to confirm." If more than 15 minutes have passed, **Send again** re-shows the exact text for a one-tap confirmation. Never show *Read*, *Seen* or *Delivered to phone*, because the system cannot know them (portal Q2).
- **App files and modules.** `mobile/src/app/relationship/[merchantId].tsx`, `mobile/src/components/place-row.tsx` (status line), new `mobile/src/components/delivery-timeline.tsx`.
- **Protocol and format impact.** None beyond A-1 and A-3.
- **Privacy and GDPR.** It supports transparency (Art. 12).
- **Effort.** S. **Priority.** Must.
- **HCI rationale.**
  - Visibility of system status (Nielsen heuristic 1; L11 p.43).
  - Feedback after each meaningful action (L02 p.53).
  - Recoverable errors (Nielsen heuristic 9).
  - Honesty matches the transparency principle (L08 p.12).

### C-3. Unsubscribe and deletion that the customer controls and can see

- **Problem.** Three issues:
  1. **No confirmation.** **Unsubscribe** acts immediately (`lead/[merchantId].tsx`: `haptic.remove(); unsubscribe(current.id)`). Once delivery exists, it will send an irreversible deletion request.
  2. **Silent withdrawal.** `reconcileLeads` withdraws every subscription whose merchant no longer matches (`withdrawUnmatched` in `mobile/src/data/leads.ts`). That covers both the customer deleting purchases, which must propagate (guardrail 8), and evidence simply ageing: under 4 purchases in 365 days, or confidence dropping. In the second case the customer is not told. After delivery it would send deletion requests the customer never chose, and it would remove exactly the lapsed regulars that "welcome back" campaigns target.
  3. **No visible effect.** The customer cannot see that deletion happened.
- **Proposed change.**
  - **Confirmation.** One confirmation sheet: "Stop offers from Coffee Lab? We'll ask Coffee Lab to delete what you sent. Offers you already have will be removed from this iPhone." Buttons: **Stop offers** (destructive style) and **Cancel**. Keep it to one step, so withdrawing is as easy as subscribing (Art. 7(3)).
  - **Status.** Then show *Deletion requested* and, once confirmed (A-4), *Coffee Lab confirmed deletion on 3 Dec*.
  - **Separate the two automatic cases:**
    - **Evidence removed by the customer:** withdraw and send the deletion request (guardrail 8), and tell the customer in the agent thread ("You removed Coffee Lab's purchases, so OX asked Coffee Lab to delete your earlier message").
    - **Evidence aged out:** keep the subscription. Hide the Subscribe button for *new* subscriptions, but let existing offers continue until the customer stops them. Optionally, ask once: "Keep offers from Coffee Lab?"

  This split is a policy change and **needs an owner decision**.
- **App files and modules.** `mobile/src/app/lead/[merchantId].tsx`, `mobile/src/data/leads.ts` (`withdrawUnmatched` reason codes), `mobile/src/state/memory.ts` (`reconcileLeads`), `mobile/src/core/agent/` (explanatory message).
- **Protocol and format impact.** None beyond A-4.
- **Privacy and GDPR.** Withdrawal of consent (Art. 7(3)), erasure (Art. 17) and objection to direct marketing (Art. 21(3)). Silent automatic deletion requests are not a privacy harm, but they undermine data accuracy and the customer's choice. Counsel to confirm the approach for aged-out evidence.
- **Effort.** M. **Priority.** Must.
- **HCI rationale.** User control and freedom, and error prevention for destructive actions (Nielsen heuristics 3 and 5). Shneiderman's "permit easy reversal of actions" and "support internal locus of control". It also avoids invisible system effects (L02 p.56).

### C-4. "Why am I seeing this?" for every Subscribe button and offer

- **Problem.** The reason string `matchLead` produces is generic ("Your local purchase history includes this merchant. Nothing is shared by matching."). Offers will arrive with no explanation of why this shop is writing, or what the shop knows. Customers may assume tracking, and that undermines trust in a privacy-first product.
- **Proposed change.** Add a **Why am I seeing this?** disclosure, using the existing `Disclosure` component, generated deterministically at three levels (SAP's minimum, simple and expert levels, L08 p.43):
  - **Minimum (always visible):** "Because you're a regular at Coffee Lab and it's an OX partner."
  - **Simple:** "OX saw 4 or more purchases there in the past year, on this iPhone. Coffee Lab doesn't know this. It only knows what you chose to send."
  - **Contrastive:** "Why not other shops? Only OX partners can make offers."
  - **For campaign offers:** "This offer is for customers who haven't visited for a while. Showing it at the counter tells staff that."
  - **Link:** "What Coffee Lab knows about you", which opens the exact text the customer sent (from the delivered-lead record).

  Do not involve the language model in deciding what to say. The model may at most rephrase validated facts (guardrail 12).
- **App files and modules.** `mobile/src/core/leads/index.ts` (structured reasons instead of one string), offer screens, `mobile/src/app/relationship/[merchantId].tsx`.
- **Protocol and format impact.** None.
- **Privacy and GDPR.** It supports the duty to inform (Art. 13, Art. 15(1)(h)) and gives meaningful information about the logic involved in automated processing (L08 p.38).
- **Effort.** S. **Priority.** Should.
- **HCI rationale.**
  - Explanations should be contrastive, selective and credible (L08 p.53).
  - Allow for questions (L08 p.41).
  - Help users build correct mental models and trust (L08 p.46–47).
  - Link annotation: say what is behind an item (L06 p.63).

### C-5. "What you've shared": a ledger read from the egress audit

- **Problem.** Every gate decision is already audited (`SqlEgressAuditLog`, used in `mobile/src/data/leads.ts`), but the customer cannot see it. The Privacy screen (`mobile/src/app/privacy.tsx`, "Partner offers") describes the policy, not what actually happened.
- **Proposed change.** Add a **What you've shared** list under Privacy. Each row names the recipient, what was sent ("Your message to Coffee Lab", "Deletion request", "Used-offer note"), when, and the current status. Tapping a row shows the exact text, while it is still held locally. Add an **Export** button that produces a local file the customer can keep. Never upload it.
- **App files and modules.** `mobile/src/app/privacy.tsx`, new `mobile/src/app/shared.tsx`, `mobile/src/data/repositories.ts` (audit query).
- **Protocol and format impact.** None.
- **Privacy and GDPR.** It supports the right of access and accountability (Art. 15, Art. 5(2)) and gives the customer evidence if a merchant disputes a deletion.
- **Effort.** M. **Priority.** Should.
- **HCI rationale.** Decision processes must be reviewable (IBM, L08 p.41–42). Transparency and agency over one's data (L08 p.12–13).

### C-6. A safe path when the customer changes iPhone

- **Problem.** OX memory is excluded from backups (`privacy.tsx`, "Backups"). On a new iPhone, mailbox keys, delivered-lead records and offers are gone. The customer can no longer read replies or send a deletion request, and the merchant keeps sending into a dead mailbox until the 30-day relay retention expires.
- **Proposed change.** Before the problem occurs: in Settings, explain "Offers and subscriptions stay on this iPhone. On a new iPhone, subscribe again." Offer **Stop all offers**, which sends deletion requests for every subscription, as a one-tap step before switching phones. Longer term, the owner could choose between:
  - an encrypted, customer-held export of mailbox keys and delivered-lead records (a file the customer stores, protected with a passphrase or passkey); or
  - syncing *only* mailbox keys through iCloud Keychain.

  Either option is an owner decision under guardrail 1.
- **App files and modules.** `mobile/src/app/privacy.tsx`, `mobile/src/data/leads.ts`, `mobile/modules/ox-crypto`.
- **Protocol and format impact.** None for the short-term step.
- **Privacy and GDPR.** It reduces the risk of orphaned data at merchants (storage limitation, Art. 5(1)(e)).
- **Effort.** S for the short-term step, M or L for export. **Priority.** Should.
- **HCI rationale.** Error prevention for a predictable, high-severity situation (L02 p.82; L12 p.35, severity 3).

### C-7. A complete fictional walkthrough in the sample memory

- **Problem.** The fictional Coffee Lab sample (`mobile/src/data/partners.ts`, `SAMPLE_PARTNERS`) stops at Subscribe. New users and usability-test participants cannot see a lead's outcome without a real merchant (D7 is open).
- **Proposed change.** In the sample memory, simulate the whole loop on the phone, with no networking:
  - *Sent* and then *Received by Coffee Lab (sample)*;
  - a fictional offer with a code and **Show at counter**;
  - *Mark as used*;
  - unsubscribe with *Deletion confirmed (sample)*.

  Every simulated step is labelled "Sample". This lets the team run the usability study in section 7 before L-5.
- **App files and modules.** `mobile/src/data/sample.ts`, `mobile/src/data/partners.ts`, offer screens.
- **Protocol and format impact.** None. Sample data never leaves the phone (the gate's `SAMPLE_BOUNDARY` and the `demo` flag).
- **Privacy and GDPR.** None.
- **Effort.** S. **Priority.** Could. Should, if the pilot merchant is delayed.
- **HCI rationale.** Learnability (L02 p.75–77). Prototyping and evaluation with users before release (L03 p.42–43; L12 p.44–48).

### C-8. Small consistency fixes found while reviewing

- `place-row.tsx` decides `subscribed` by merchant only, but the place screen checks merchant and recipient (`relationship/[merchantId].tsx`). Align them, so a place with two partners cannot show the wrong state.
- The Privacy screen's "Partner offers" card says "Nothing is sent". Update it with the delivery release so it describes the live behaviour (C-5).
- Do not show the word "lead" to customers anywhere. Use "your message to Coffee Lab". Merchants keep "lead" only if the portal's vocabulary item 10 does (D-4).
- **Effort.** S. **Priority.** Should.
- **HCI rationale.** Consistency and standards (Nielsen heuristic 4); match with the real world (Nielsen heuristic 2).

---

## 6. Group D: platform, notifications and accessibility

### D-1. Notification policy for offers

- **Problem.** Offers are marketing. Done badly, they destroy trust and breach App Store rules. Today the app's only notifications are agent messages, under one opt-in ("Notifications from OX"; welcome text in `mobile/src/core/agent/notifications.ts`).
- **Proposed change.**
  1. **Local notifications only.** No remote push service, because push would add a device token, which is a persistent identifier, and a server that knows when to wake which phone (guardrail 5).
  2. **A separate opt-in:** "Offers from partners", off by default, asked the first time an offer arrives rather than at setup. It is a separate category, so iOS settings can turn it off independently.
  3. **Content hidden on the lock screen by default.** Show "New offer from a partner" and leave out the merchant's name, because the name alone reveals a shopping relationship.
  4. **Limits.** At most one offer notification per partner per 7 days. Quiet hours follow iOS Focus. Use the `passive` or `active` interruption level, never `timeSensitive`.
  5. **Expiry reminder.** At most one per offer ("Your Coffee Lab offer ends tomorrow"), computed on the phone from `validUntil`, with an off switch.
  6. **Muting.** Add a per-partner "Mute offers" control without unsubscribing.
- **App files and modules.** `mobile/modules/ox-notifications/ios/OxNotificationsModule.swift` (category, interruption level, hidden preview), `mobile/src/platform/notifications.ts`, `mobile/src/core/agent/notifications.ts` (new message kind with caps), `mobile/src/app/privacy.tsx` (switches).
- **Protocol and format impact.** None.
- **Privacy and GDPR.** Direct marketing needs specific consent. App Store Review Guideline 4.5.4 requires explicit opt-in and an opt-out for promotional notifications. Counsel to confirm the ePrivacy treatment of local notifications.
- **Effort.** M. **Priority.** Should.
- **HCI rationale.**
  - Calm technology: capture attention only when necessary (L10 p.21).
  - Persuasive technology must respect the user's state and must not manipulate (L05 p.27–28).
  - No fake urgency.
  - Apple HIG, Notifications.

### D-2. When the app checks the mailbox

- **Problem.** Plan §5.7 allows fetching replies only when the customer opens a subscription. Merchants' offers may then sit unseen for weeks, which hurts both sides.
- **Proposed change.**
  - **Default:** fetch every active mailbox when the customer opens OX (one request per mailbox, all at once).
  - **Option for the owner:** also fetch during the existing daily background refresh (`com.personalagent.oxagent.daily` in `app.json`). This is background networking, so it needs an owner decision and review under guardrail 5.
  - **Mitigation:** fetch all mailboxes together at a randomised time inside the iOS window, so timing does not reveal which shop matters.
- **App files and modules.** `mobile/src/state/memory.ts` (`dailyCheck`, `handleNativeWork`), `mobile/modules/ox-transport`.
- **Protocol and format impact.** None.
- **Privacy and GDPR.** It reveals to the relay that mailboxes are active. No IP retention (D3/D5). Counsel to confirm.
- **Effort.** S. **Priority.** Should for the on-open fetch; Could for the background fetch.
- **HCI rationale.** Timely feedback (Nielsen heuristic 1) balanced with calm technology (L10 p.21).

### D-3. Accessibility of every new screen

- **Problem.** The existing UI already respects Dynamic Type (`place-row.tsx`, "the row grows with the text size") and 44-point targets (`ui/button.tsx`). New flows, especially the counter screen, add new risks.
- **Proposed change.** For every new screen:
  - **Dynamic Type** up to the accessibility sizes, with no truncation of codes, merchant names or validity dates.
  - **VoiceOver:**
    - every status is announced when it changes (WCAG 4.1.3);
    - codes are read character by character;
    - timeline steps are announced as a list with their states.
  - **Contrast:** AA in light and dark themes (WCAG 1.4.3, 1.4.11), and state never shown by colour alone (WCAG 1.4.1).
  - **Targets:** at least 44 × 44 points (HIG; WCAG 2.5.8 minimum 24 × 24).
  - **Time limits:** none on the counter screen (WCAG 2.2.1).
  - **Motion:** Reduce Motion respected through the existing `mobile/src/ui/motion.tsx`.
  - **Redemption:** never require a QR scan only; the code must also be readable and typeable.
  - **Authentication:** none of the new flows may require a cognitive test (WCAG 3.3.8).
- **App files and modules.** All new screens; `mobile/src/ui/`.
- **Protocol and format impact.** None.
- **Privacy and GDPR.** None. It also supports the European Accessibility Act, which applies from June 2025 to some consumer services. Counsel to confirm whether OX is in scope.
- **Effort.** S per screen, built in rather than added later. **Priority.** Must.
- **HCI rationale.** Inclusivity (L08 p.12, fairness and accessibility), WCAG 2.2 AA, and the Apple HIG Accessibility guidance.

### D-4. One vocabulary across app, portal and counter

- **Problem.** Customer, staff and merchant must use the same words at the counter: *offer*, *code*, *subscribe*, *stop offers*. The portal is adopting merchant vocabulary (redesign item 10). The app currently uses "Subscribe", "Partner offers" and "Offers from …".
- **Proposed change.** Agree a shared glossary with the portal (its UX review §8). In the app, use "offer", "code", "Show at counter", "Stop offers" and "your message to {shop}". Never show customers "lead", "mailbox", "receipt", "digest" or "sealed".
- **App files and modules.** Strings across `mobile/src/app/` and `mobile/src/components/`.
- **Protocol and format impact.** None.
- **Privacy and GDPR.** Plain language is required for consent and information (Art. 7(2), Art. 12(1)).
- **Effort.** S. **Priority.** Should.
- **HCI rationale.** Match between the system and the real world, and consistency (Nielsen heuristics 2 and 4; L02 p.52).

### D-5. Greek and English for the Cyprus pilot

- **Problem.** No localisation framework is present in `mobile/src` (no `i18n` or `expo-localization`). Many Cypriot customers and counter staff will expect Greek, and the code at the counter must be readable in both languages.
- **Proposed change.** Externalise strings and add Greek, starting with the subscribe, offer and counter screens and the privacy texts. Use a Latin-only, unambiguous alphabet for codes (no `0/O` or `1/I/l`), so codes read the same in either language.
- **App files and modules.** `mobile/src/` strings; `mobile/app.json` (supported locales).
- **Protocol and format impact.** None. Ask the portal to use the same code alphabet.
- **Privacy and GDPR.** Information must be intelligible to the data subject (Art. 12(1)).
- **Effort.** M. **Priority.** Could; Should if the pilot merchant serves mainly Greek speakers.
- **HCI rationale.** Context of use and user characteristics (L03 p.23). Cultural background affects processing (L04 p.45).

### D-6. Usability evaluation without analytics

- **Problem.** Guardrail 5 forbids analytics and telemetry, so the team cannot measure funnels in production.
- **Proposed change.** Use the sample walkthrough (C-7) and TestFlight builds for moderated tests:
  - 5 to 8 customers per round, plus counter staff from the pilot merchant;
  - think-aloud and task success;
  - SEQ after each task and SUS at the end;
  - a short trust questionnaire.

  Run a cognitive walkthrough of C-1, C-3 and B-1 before coding (L12 p.21–22). The portal's test plan (UX review §11) can be joined, so the counter moment is tested with both sides at once.
- **App files and modules.** None.
- **Protocol and format impact.** None.
- **Privacy and GDPR.** Recordings need participant consent and must use fictional data.
- **Effort.** S per round. **Priority.** Should.
- **HCI rationale.** Iterative, user-centred design (L03 p.14–16; L12 p.9). Experimental and exploratory evaluation (L12 p.44–50).

---

## 7. Suggested sequencing

| Phase | Content | Depends on | Unblocks |
|---|---|---|---|
| **0. Decisions (2 weeks)** | Owner decisions in section 9 (Q-A to Q-H); counsel review of section 8; agree P1–P7, plus new P8–P11 as needed | none | everything |
| **1. Correctness (1 week)** | A-4 sealing fix; C-8 consistency fixes; C-3 confirmation sheet; D-4 glossary | none | safe pilot |
| **2. Loop, pilot build only (6–8 weeks)** | A-1 transport and relay client; A-2 `lead.v2`; A-3 receipts; A-4 deletion status; C-1 single review-and-send; C-2 timeline; C-3 aged-out policy; D-3 accessibility built in | phase 0, L-3 relay | first real lead (L-5) |
| **3. Offers (4–6 weeks)** | A-5 inbox; B-1 wallet and counter screen; C-4 explanations; D-1 notifications; D-2 on-open fetch; C-7 sample walkthrough | phase 2, D7 pilot merchant | first redeemed offer |
| **Evaluation round 1** | D-6 with customers and counter staff of the pilot merchant | phase 3 | iteration |
| **4. Campaigns (4–6 weeks)** | B-3 local evaluation and prompts (P5, Q1 minimum widths in OX review and decoder); B-6 verified partner badge; C-5 ledger | phase 3 | campaign-tagged leads |
| **5. Speed (3–4 weeks)** | B-2 signed catalog fetch with rollback protection and expiry; faster revocation | owner change to D4 | campaigns live within a day |
| **6. Options** | B-4 used signal; B-5 fixed responses; C-6 export; D-2 background fetch; D-5 Greek | evidence from evaluation | |

The pilot can run after phase 3. Phases 4 and 5 are where merchants feel the largest speed-up.

---

## 8. What stays ruled out, and why

| Idea | Why it stays out | Guardrail or rule |
|---|---|---|
| Showing merchants who matched a campaign, how many matched, or match rates | It reveals behavioural profiles. `ANONYMOUS_CAMPAIGN_ELIGIBILITY_V1` exists in the gate but should stay disabled for merchant use. | G1, G4; portal UX review §10 |
| Campaign-linked metrics sent from phones | The gate denies `PRIVACY_SAFE_METRIC_V1` with a campaign ID (`gate.ts`: "Campaign-linked metrics could re-identify eligibility") | G4 |
| Read receipts, "seen" or "opened" signals | They are behavioural signals the customer did not choose to send, and would over-claim (C-2) | G10; honesty |
| Identity, contact details, amounts, visit counts, purchase history or places in any payload | Restricted payloads are local-only; D2 excludes contact details from the pilot | G1, G4, D2 |
| Remote push notifications | Device tokens are persistent identifiers, and the server would learn timing | G5 |
| Campaign rules or offer logic delivered as code, or over-the-air JavaScript updates | Campaigns are data in a typed DSL; code updates are forbidden | G9, G11 |
| A model deciding eligibility, wording what is sent without review, or redeeming offers | Deterministic logic first; models are not the security authority | G2, G3, G12 |
| Location- or branch-based targeting | The DSL has no location operator, and visits stay local (`docs/visits-design.md`) | G1, G9 |
| Free-text customer chat with merchants | Each send is its own consented payload; fixed responses (B-5) are the most allowed | G10; portal UX review §10 |
| Automatic re-sending of leads | Consent expires after 15 minutes and must be fresh for each send | G10; plan §5.5 |

**Aggregates that could be allowed later, only with OX owner and legal agreement.** Counts computed by the merchant from codes typed at the counter (portal item 5) already give per-offer results without phone data. If more is ever wanted, for example "how many customers saw this campaign", it would need all of the following:

- a new gate protocol;
- a threshold of at least k = 10 per reported cell, with small cells suppressed;
- coarse time buckets (a week);
- added noise (differential privacy);
- no linkage to mailboxes;
- a DPIA.

This document does not recommend it for the pilot.

---

## 9. Open questions for the OX owner

| ID | Question | Recommendation |
|---|---|---|
| Q-A | Agree portal proposals P1–P7 as the app's wire formats? | Yes, with the A-4 `info` fix and new TypeScript-only golden fixtures |
| Q-B | May one explicit tap on **Send** create both the local subscription and the exact-delivery consent (C-1)? | Yes; the exact payload is on screen, so the consent is not silent |
| Q-C | When evidence ages out, keep the subscription instead of withdrawing it and sending a deletion request (C-3)? | Keep it; withdraw only when the customer removes evidence or stops offers |
| Q-D | Change D4: allow signed catalog and campaign updates to be fetched separately from releases (B-2)? | Yes, with rollback protection, expiry, the same request for everyone, and the same pinned key |
| Q-E | Background mailbox fetch in the daily refresh (D-2)? | Not for the pilot; review after evaluation round 1 |
| Q-F | Structured `code` in `reply.v2` (P9), a deletion confirmation (P8), an activation token (P10), fixed responses (P11)? | P8 and P9 now; P10 and P11 after the pilot |
| Q-G | `OFFER_ACTIVATION_V1` requires a campaign ID; bind it to a `replyId` instead? | Decide together with Q-F (P10) |
| Q-H | Customer-held export or iCloud Keychain sync of mailbox keys (C-6)? | Start with "Stop all offers" before a phone change; decide on export after the pilot |
| Q-I | Minimum campaign rule widths (portal Q1): enforce them in OX catalog review and the phone decoder? | Yes; the portal's checks are not a security boundary |
| Q-J | Localise to Greek before the pilot (D-5)? | Depends on the pilot merchant (D7) |

---

## 10. Legal and compliance note

All GDPR, ePrivacy, accessibility-law and App Store statements in this document are engineering readings for planning purposes. They must be confirmed by legal counsel under Cyprus and EU law before implementation, in particular:

- the controller and processor roles of the merchant and OX;
- the legal basis for each send (Art. 6(1)(a));
- whether local campaign evaluation is profiling under Art. 4(4), and the information required under Art. 13–15;
- erasure and objection deadlines (Art. 12(3), 17, 21);
- the treatment of offers as direct marketing under the ePrivacy Directive;
- the App Store privacy label and Guideline 4.5.4;
- whether the European Accessibility Act applies;
- the DPIA for any optional signal (B-4, B-5) or aggregate.

Nothing in this document is a commitment or a binding statement by any party.

---

## 11. References

**Course lectures (MAI648, University of Cyprus, 2026; page = slide number).**

| Lecture | Pages cited | Topic |
|---|---|---|
| L02 HCI | p.26, p.27–28, p.31, p.52, p.53, p.56, p.63, p.75–78, p.82 | Memory, Norman's action cycle and gulfs, ideal models, constraints, feedback and causality, recognition over recall, Nielsen's usability attributes, errors |
| L03 HCD | p.14–16, p.23, p.42–43 | User-centred design, context of use, prototyping |
| L04 Cognition | p.14, p.45 | Short-term memory (7 ± 2), cultural differences |
| L05 Affect | p.27–28 | Persuasive technology; hot and cold cognition |
| L06 AUI | p.62, p.63 | Direct guidance, link annotation |
| L08 XAI | p.12–13, p.38, p.41–43, p.46–47, p.53 | Responsible AI principles, GDPR Art. 13/15/22, IBM and SAP explainability guidance, contrastive and selective explanations |
| L09 Adaptive Security | p.4 | Usable security |
| L10 Workplace | p.21 | Calm technology |
| L11 Voice UI | p.43 | Visibility of system status; say what the system cannot do |
| L12 Evaluation | p.9, p.21–22, p.27, p.35, p.44–50 | Iterative design, cognitive walkthrough, Nielsen's heuristics, severity, usability testing |

**Standard sources.**
- Nielsen, J. (1994, updated 2020). *10 Usability Heuristics for User Interface Design*. Nielsen Norman Group.
- Norman, D. (2013). *The Design of Everyday Things*, revised edition. Basic Books.
- Shneiderman, B., Plaisant, C., et al. (2016). *Designing the User Interface*, 6th edition: the Eight Golden Rules.
- W3C (2023). *Web Content Accessibility Guidelines (WCAG) 2.2*. Applied to native screens as the accessibility benchmark.
- Apple. *Human Interface Guidelines*: Accessibility, Notifications, Privacy. *App Store Review Guidelines* §4.5.4 and §5.1.
- Regulation (EU) 2016/679 (GDPR); Directive 2002/58/EC (ePrivacy); Directive (EU) 2019/882 (European Accessibility Act).
- Sweeney, L. (2002). k-anonymity: a model for protecting privacy. *Int. J. Uncertainty, Fuzziness and Knowledge-Based Systems* 10(5).
- Dwork, C. (2006). Differential privacy. *ICALP 2006*.

**Project sources.** `ox-agent` at the reviewed copy: `AGENTS.md`, `docs/lead-delivery-plan.md`, `docs/app-guide.md`, `docs/reports/L-1-report.md` and `L-2-report.md`, and the `mobile/` files cited inline. Merchant portal: `README.md`, `docs/decisions.md`, `docs/protocols.md`, `docs/campaign-dsl.md`, `docs/ux-review/ux-review.md`.
