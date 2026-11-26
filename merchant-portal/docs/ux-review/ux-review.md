# OX Merchant Portal: Expert UX/HCI Review

**Scope:** merchant web portal (`apps/portal-web`), all journeys, from the merchant's point of view
**Date:** 25 November 2026
**Method:** heuristic evaluation, cognitive walkthrough, accessibility audit, writing audit. Fixes applied in place and verified.
**Status:** fixes applied in `apps/portal-web/src`; `npm run typecheck` passes; `npm run e2e -w @ox-portal/portal-web` passes 15 of 15 tests.

> Legal note. Every statement about GDPR roles (data controller, processor) and the one-month deadline for deletion requests is still draft wording. Legal counsel must confirm it under Cyprus and EU law before real use. Nothing in this review is legal advice.

---

## 1. Executive summary

The portal is well engineered. Focus management, keyboard support, live regions, reduced motion, reflow at 320 px, the strict CSP and the honest status model (no "delivered" or "read") are all of a high standard. The main barrier for the actual users (café owners and their staff, not technical people) was **language and mental model**, not layout.

Before this review, the interface described *how the system works* (relay, sealing, decrypting, ciphertext, lead keys, fingerprints, signed catalogs, `lead.v2`, `catalog.v2 entry (proposal P4)`, `X25519 for HPKE`, decision IDs). It did not describe *what the merchant needs to do and why*. This widens Norman's gulfs of execution and evaluation (L02 p.31). It also contradicts the product's own aim of "security without fear".

Top findings:

1. **Severity 4. Staff could not use the inbox.** The inbox passphrase is shared by the Owner "out of band" (privacy-and-security §2), but nothing told an invited staff member that they needed it or where to get it. Nothing told the Owner to hand it over either. Fixed with guidance in the unlock dialog, on the invitation page and in the invitation dialog.
2. **Severity 3. Engineering and requirement vocabulary throughout the UI.** It appeared in about 120 visible strings, including protocol names, requirement and decision IDs, and the developer phrases "this build" and "this local build". All of it was rewritten into one consistent, merchant-meaningful vocabulary (glossary in §8).
3. **Severity 3. No path for a forgotten passphrase.** A forgotten passphrase was a dead end. Fixed with an inline "Forgotten the passphrase?" explanation and a named recovery route ("Replace inbox key").
4. **Severity 3. Key rotation was framed as a technical operation** ("Rotate key", "This build keeps only one key"). It is now "Replace inbox key", with the reason to do it and the irreversible consequence stated first.
5. **Severity 2. The campaign builder explained "why" but not "how to fix".** Refusals for being too narrow now add a concrete, contrastive suggestion (XAI, L08 p.53). Example: "For example, try between 7 and 9 purchases, or 'at least 7'."
6. **Severity 2. Auto-lock gave no warning** (WCAG 2.2.1). The portal now warns one minute before locking. Any activity keeps it unlocked, so the security behaviour is unchanged.

**Findings by severity (Nielsen 0–4):**

| Severity | Count | Fixed | Recommendation only |
|---|---|---|---|
| 4 Catastrophe | 1 | 1 | 0 |
| 3 Major | 8 | 7 | 1 |
| 2 Minor | 26 | 22 | 4 |
| 1 Cosmetic | 13 | 12 | 1 |
| **Total** | **48** | **42** | **6** |

---

## 2. Method

| Method | What was done | Grounding |
|---|---|---|
| Heuristic evaluation | Two passes over every screen. The first was a novice/mental-model pass; the second checked against Nielsen's 10 heuristics, Norman's principles and Shneiderman's golden rules, adapted to a privacy-first B2B domain. | L12 p.24, 27–33 (method, two passes, adapting heuristics to the domain); L12 p.34–35 (severity 0–4 from frequency, impact and persistence) |
| Cognitive walkthrough | Six journeys (§3), asking at each step: is the next action clear, can the user link it to their goal, and do they understand the system's response? | L12 p.21–22 |
| Accessibility audit | WCAG 2.2 AA: keyboard, focus order and return, accessible names, live regions, contrast tokens, 320 px reflow, reduced motion, timing. Verified with the existing Playwright suite and new screenshots. | WCAG 2.2; product NFR-2 |
| Writing audit | Every visible string, heading, button, error, empty state, toast and aria-label in `src/`, checked for jargon, consistency (one term per concept), accuracy and tone. | Plain-language guidelines; L02 p.52–53 (guiding the right mental model) |
| Live walkthrough | The running portal (localhost:5173) driven with Playwright in Chrome. Screenshots before (`before-*.png`) and after (`after-*.png`) the fixes, at 1360 px and 360 px, in light and dark themes. | L12 p.11–14 (here, an expert simulation in a lab-like setting) |

Limitations: this is an expert (analytical) evaluation by a single evaluator. L12 p.37 notes that one evaluator finds only part of the problems, and p.42 that heuristic evaluation should be combined with user testing. §11 proposes that test. The first-time setup flow was walked through in code and in the e2e run, because the running workspace was already set up.

---

## 3. Journey-by-journey findings (cognitive walkthrough)

### J1. First-time Owner: sign in, set up, recovery file, first lead

| Step | Before | Problem | After |
|---|---|---|---|
| Sign in | "Use the passkey you created… There's no password." | Passkeys are a new paradigm for non-technical users (L09 p.43–44: 11% struggled with a new scheme). | It now says what a passkey *is*: "your fingerprint, face or device PIN". |
| Business details | "OX… adds you to the signed partner catalog, the list the app trusts." "Partner ID… Identifies you in the catalog and in every lead." | Catalog and signature vocabulary; no link to anything the merchant knows. | "OX checks these details before your business appears in the OX app." The field is now "Business ID", with an example in the error message. |
| Inbox key | "Create your lead key… private half never leaves your devices unencrypted." "No key on this device yet." | Cryptographic model exposed. Nothing said that the *team* will share the passphrase, or how. | Heading "Protect your inbox". The passphrase card says everyone who reads leads uses it, to share it in person and never by email, and that OX never sees it. Example passphrase given (L09 p.13, the trade-off between security and memorability). |
| Recovery | "Save your recovery kit. If you lose every device, the kit and your passphrase…" | Inaccurate model: the server holds the wrapped key, so devices are not the risk. | "Recovery file": what it is (a backup of the key, locked with your passphrase), when it matters, and where to keep it (for example, a USB stick in the office safe). |
| Agreement | "You become the data controller… OX runs the relay as your processor." Footer: "this local build doesn't create a binding agreement". | Legal jargon without explanation; developer disclaimer shown to the merchant. | GDPR roles explained in plain words, with the legal term in brackets. Disclaimer: "Draft wording, to be confirmed by legal counsel under Cyprus and EU law before launch." |
| Done | "Submitted for catalog review… destination for leads when a signed catalog… ships with an OX app release." | Gulf of evaluation: what happens next, and when? | "Sent to OX for approval", with the next steps (approval, then the next OX app update) and permission to explore meanwhile. |

### J2. Daily use: unlock, check, read, confirm receipt, reply with an offer

* **Inconsistent verbs for one action** (H4). The same fetch was "Fetch from relay", "Fetch and decrypt" and "Unlock and fetch". It is now "Check for new leads" (or "Check for new requests" for Compliance) and "Unlock and check" everywhere.
* **"Sign receipt"** suggested a legal or cryptographic signature. It is now **"Confirm receipt"**. The pill reads "New · confirm receipt" or "Receipt confirmed", and the result is stated in the customer's terms: "The customer's app now shows 'Received by Coffee Lab'".
* The delivery timeline said "Sent to relay", "Fetched and decrypted on a device with your key". It now says "Sent", "Received in your inbox · OX deleted its copy", "Receipt confirmed".
* **Reply disabled for older leads.** The reason read "Replies need a lead that carries the customer's reply key (lead.v2). This lead is lead.v1…". It is now plain and actionable: the lead came from an older OX app, and a new lead from an updated app can be answered (XAI: understandable to the average person, L08 p.12).
* Composing an offer: "Seal and send" became "Send offer". The 30-day availability and the "no read status" are explained as privacy for the customer, not as a system limitation (affect and trust, L05 p.27–29). The warning about wording that implies purchase knowledge now says *why* ("you don't know when or what they bought, and the customer may find it intrusive").
* Toasts after checking for leads used to report relay internals. They now say "Received 2 leads." or "Nothing new. You're up to date."

### J3. Campaign creation and privacy refusals

* "Campaign ID" became **"Campaign name"**, with guidance. A separate friendly display name needs a data-model change (R-3).
* Condition labels: "Relationship is…" became "How regular they are"; "OX noticed a missed expected visit of at least … significance" became "…missed a usual visit, with at least … importance".
* **Explaining refusals (XAI).** The block-level refusal already said *why* (Level 2 in the SAP model, L08 p.43–44). It did not answer the user question "When do I get a successful result?" (L08 p.35). The builder now appends a contrastive, actionable fix computed from the shared privacy minimums (L08 p.53). The decoder fallback no longer says "OX's campaign decoder rejected this rule (REASON)".
* The JSON panel ("Campaign data (v1) that will be submitted") was **open by default**, adding cognitive load (L02 p.26; L04 p.14). It is now collapsed as "Exact data sent to OX (for reviewers)". It still satisfies FR-17 and the e2e check.
* "Limits: Blocks used / Nesting depth" became "Rule size: Building blocks used / Groups inside groups".
* The end date was ambiguous ("stops at the start of this day (UTC)"). The hint now says the day before is the last full day and gives the Cyprus time.
* Statuses "In catalog", "Pausing with next catalog" and "Submitted for catalog review" became "Approved · active", "Pausing with next OX app update" and "Waiting for OX approval". "Withdraw submission" became "Cancel approval request".

### J4. Deletion requests with deadlines (Owner or Compliance)

* The page subtitle states the obligation in plain words (without undue delay, one month at the latest) and reassures that "the portal does most of it for you" (affect: anxiety and emotion regulation, L05 p.21–24).
* "Sealed. Unlock to match it to a lead" became "Unlock the inbox to check". "Matching…" became "Checking…".
* Rejected requests used to say only "Ask OX support". They now give the request number to quote.
* The confirmation checklist says "offers the customer hasn't collected" instead of "replies still in the relay window". The deadline caveat now reads "still to be confirmed by legal counsel".
* "Export compliance log" became "Download deletion log (CSV)".
* The "Confirm deleted" accessible name now includes the due date, so screen-reader users can tell rows apart (WCAG 2.4.6).

### J5. Team, roles and workplace use

* **Severity 4 finding (F-02).** Invited Staff and Compliance members are blocked at "Unlock" with no idea that a shared passphrase exists. Fixed in three places: the invitation dialog ("They'll also need the inbox passphrase… Tell them in person or by phone, never in the same message as this link"), the invitation page, and the unlock dialog.
* Removing a member used to say "rotate the key too". It now names the action and its location.
* Role cards rewritten in the users' terms. Role-based adaptation follows L06 p.49 (role-based access control). The Overview fetch card is also role-aware ("Check for new requests" for Compliance).

### J6. Locked state, auto-lock, errors, lost passphrase, key replacement

* Unlock dialog: "Unlock this device / Lead key passphrase" became **"Unlock your inbox / Inbox passphrase"**, with a hint naming who knows it. A "Forgotten the passphrase?" disclosure explains that nobody can recover it and that the Owner can replace the key, and what that costs (H9, H10; L09 p.7–8 on the cost of password resets).
* Wrong passphrase: "That passphrase doesn't unlock your lead key." became "That passphrase doesn't match. Check for typing mistakes and try again." (constructive, not accusatory).
* **Auto-lock now warns a minute before locking** (WCAG 2.2.1 Timing Adjustable). The threshold is still 15 minutes of inactivity.
* Key replacement: "Rotate your lead key?" became "Replace your inbox key?". It explains *when* to do this (forgotten or leaked passphrase), and the irreversible consequence comes first, in plain words.
* API errors: the relay codes have merchant wording ("OX can't be reached right now. Nothing was lost…"). The generic fallback is now "Something went wrong. Try again, or contact OX support (reference: CODE)." instead of showing the code alone.

---

## 4. Findings table

Severity uses Nielsen's 0–4 scale (L12 p.34–35). Status is **Fixed** or **Rec.** (a recommendation that needs a product, back-end or OX decision).

| ID | Location | Issue | Principle violated (citation) | Sev | Fix applied / recommendation | Status |
|---|---|---|---|---|---|---|
| F-01 | Global | Engineering and protocol vocabulary in about 120 strings (relay, seal, decrypt, ciphertext, lead key, fingerprint, signed catalog, envelope, schema, digest) | Nielsen H2 (match the real world); mental-model alignment (L02 p.52–53); plain language | 3 | One merchant vocabulary (§8), applied everywhere | Fixed |
| F-02 | Unlock dialog, Invite page, Invite dialog | Shared passphrase never explained to invitees or to the Owner; Staff blocked | H10 help; gulf of execution (L02 p.31); usable security (L09 p.4) | 4 | Guidance in all three places | Fixed |
| F-03 | Unlock dialog, Settings | No path for a forgotten passphrase | H9 recover from errors (L02 p.82–83); L09 p.7–8 | 3 | "Forgotten the passphrase?" disclosure with route and consequence | Fixed |
| F-04 | Leads, Overview | Three labels for one action (fetch) | H4 consistency; Shneiderman rule 1 | 2 | "Check for new leads" / "Unlock and check" | Fixed |
| F-05 | Leads, Settings | "Sign receipt" implies a legal or crypto act | H2; L02 p.56 (causality: invisible effect) | 2 | "Confirm receipt", effect stated in customer terms | Fixed |
| F-06 | Lead detail | Reply-disabled reason cites `lead.v2` and schema | H9; XAI transparency for the average person (L08 p.12) | 3 | Plain cause and next step | Fixed |
| F-07 | Leads (rejected) | Raw reason codes; "Rejected" with no next step | H9; XAI levels (L08 p.43–44) | 2 | Plain reasons, "Not shown", code under "Reference for OX support", "you can safely delete it" | Fixed |
| F-08 | Campaign builder | Refusal says why but not how to fix | XAI contrastive explanations (L08 p.53); "When do I get a successful result?" (L08 p.35) | 2 | Concrete suggested range appended | Fixed |
| F-09 | Campaign builder | Decoder message exposes "decoder" and an enum | H2, H9 | 2 | "The OX app wouldn't accept this rule…" plus support reference | Fixed |
| F-10 | Campaign builder | JSON open by default | H8 minimalist; working-memory limits (L02 p.26, L04 p.14) | 2 | Collapsed and relabelled for reviewers | Fixed |
| F-11 | Campaign builder, Ends | UTC end-of-day semantics unclear; off-by-one risk | H5 error prevention | 2 | Hint states the last full day and the Cyprus time | Fixed (see R-7) |
| F-12 | Campaign builder, Limits | "Blocks used / Nesting depth" | H2 | 1 | "Rule size / Building blocks / Groups inside groups" | Fixed |
| F-13 | Campaigns | "In catalog", "Pausing with next catalog", "Withdraw submission" | H2; H1 system status | 2 | "Approved · active", "Pausing with next OX app update", "Cancel approval request" | Fixed |
| F-14 | Campaigns | Campaigns identified only by a slug ID | Recognition rather than recall (L02 p.63) | 2 | Relabelled "Campaign name" with guidance; a display name needs the data model | Rec. R-3 |
| F-15 | Top bar | Avatar initials "E(" from names with punctuation | H8 aesthetic integrity | 1 | `initials()` uses letters and digits only | Fixed |
| F-16 | Replies | States phrased as "relay window" | H2 (FR-13 honesty kept) | 2 | "Sent · available to collect", "No longer available (30 days passed)" | Fixed |
| F-17 | Setup, Agreement tab | Controller/processor unexplained; "this local build" disclaimer | H2; organisational requirements (L03 p.22–23) | 2 | Plain explanation with the legal term in brackets; legal-review disclaimer | Fixed (legal to confirm) |
| F-18 | Setup, business | "Partner ID… catalog"; alias hint about matching | H2 | 1 | "Business ID", hint and error example | Fixed |
| F-19 | Setup, key | Passphrase step silent on team sharing and memorability | Security vs memorability (L09 p.13, p.23) | 3 | Sharing guidance and an example passphrase | Fixed |
| F-20 | Setup, recovery | Inaccurate model of what the kit protects against | Mental models (L02 p.44–45, p.52) | 2 | Accurate explanation; renamed "recovery file" | Fixed |
| F-21 | Setup, done | Next steps and timing unclear | H1; gulf of evaluation (L02 p.31) | 2 | "Sent to OX for approval", what happens next | Fixed |
| F-22 | Settings, key replacement | Jargon ("rotate", "this build keeps only one key"); consequence buried | H5; error severity by recoverability (L02 p.82) | 3 | "Replace inbox key", purpose first, irreversible effect first | Fixed |
| F-23 | Settings, listing | "Format: catalog.v2 entry (adds the receipt key, proposal P4)" | H2; requirement ID leak | 3 | Row removed | Fixed |
| F-24 | Settings, inbox security | "X25519 for HPKE" | H2 | 3 | "Identifies your inbox key. It should match the code in your business listing." | Fixed |
| F-25 | Settings (development only) | "decision D4" | H2 | 1 | Removed; plain development note | Fixed |
| F-26 | Deletions | "sealed request", "Sealed. Unlock to match…", relay terms | H2 | 2 | Plain wording | Fixed |
| F-27 | Deletions | Rejected request: "Ask OX support" with no reference | H9 | 2 | Includes the request number | Fixed |
| F-28 | Deletions, Settings | Deadline caveat phrased as "placeholder" | Plain language (meaning kept) | 1 | "Deadline still to be confirmed by legal counsel" | Fixed |
| F-29 | Deletions | "Confirm deleted" names not distinguishable by due date | WCAG 2.4.6 | 1 | Due date added to the accessible name | Fixed |
| F-30 | Overview | Raw request ID in the attention list; vague "View" and "Review" calls to action | H6 recognition; WCAG 2.4.4 | 1 | Plain sentence; specific calls to action ("Handle request", "View drafts", "View listing") | Fixed |
| F-31 | Overview | "Relay" card, "Ciphertext only", "sealed items" | H2; affect (security without fear, L05 p.27–29) | 2 | "New leads from OX", "Private", plain description | Fixed |
| F-32 | Overview (Compliance) | Fetch card spoke of leads to a role that can't read them | Role-based adaptation (L06 p.49) | 1 | Role-aware heading and button | Fixed |
| F-33 | Lead detail | Timeline steps in relay and decrypt terms | H2; H1 | 2 | "Sent · Received in your inbox · Receipt confirmed" | Fixed |
| F-34 | Lead detail | "Technical details" showed schema and digest | H8 | 2 | "Details for OX support": app version, business ID, reference | Fixed |
| F-35 | Compose offer | "Seal and send", relay note, "In-app redemption comes later" | H2; avoid exposing the roadmap | 2 | "Send offer"; privacy-framed availability note | Fixed |
| F-36 | Compose offer | "Keep it general." with no reason | XAI "why" (L08 p.46–47) | 1 | Reason added | Fixed |
| F-37 | Errors (api.ts) | Relay error codes; raw-code fallback; "PLAINTEXT_NOT_ACCEPTED" wording | H9 | 2 | Merchant wording plus support reference | Fixed |
| F-38 | Remove member dialog | "Rotate the key too" with no location | H10 | 2 | Names the action and where to find it | Fixed |
| F-39 | Toasts (lock, sign-out) | "Lead summaries stay encrypted", "lead key… locked" | H2 | 1 | Plain lock messages | Fixed |
| F-40 | Leads search | Placeholder and label disagreed | WCAG 3.3.2 | 1 | Placeholder matches the label and lock state | Fixed |
| F-41 | Auto-lock | Locks with no warning; a draft offer is lost silently | WCAG 2.2.1 Timing Adjustable; H1 | 2 | One-minute warning toast (activity keeps it unlocked) | Fixed (see R-5 for drafts) |
| F-42 | Sign-in, invite | Passkey not explained to non-technical users | New-paradigm difficulty (L09 p.43–44) | 2 | "your fingerprint, face or device PIN" | Fixed |
| F-43 | Leads list, lead detail | "Rejected" filter and pill read as an accusation | Affect, warm interpersonal stance (L05 p.10) | 1 | "Not shown" | Fixed |
| F-44 | Campaign builder | Relationship states (At risk, Lapsed, Dormant, Returned) not defined for the merchant | H10; global explanation (L08 p.43–44) | 2 | Definitions need OX's exact rules | Rec. R-4 |
| F-45 | Team | Role change applies instantly on select; demotions are not confirmed | H5; Shneiderman rule 6 (permit easy reversal) | 2 | Add confirmation and undo for demotions | Rec. R-6 |
| F-46 | Shared passphrase model | One passphrase for the whole team; no individual accountability; leavers force a key replacement | Workplace trust and accountability (L10 p.4); usable security (L09 p.23) | 3 | Per-person key wrapping (Q4) | Rec. R-1 |
| F-47 | Date inputs | Native date fields follow the browser locale (US format in an en-US browser), which is ambiguous for EU users | H2; error prevention | 1 | Show the chosen date in words next to the field | Rec. R-7 |
| F-48 | Recovery file | The file can be saved but there is no in-portal import or restore | H3 user control; H9 | 2 | Restore flow needs an API | Rec. R-2 |

**Positive findings to keep:** focus moves to the page heading on navigation and returns after dialogs; one persistent live region for toasts and announcements; toasts pause on hover and focus; native `<dialog>`; skip link; honest reply states (FR-13); the "fictional examples" tester (it acts as a what-if explainer, L08 p.54); privacy notes at points of need; and the reduced-motion and theme tokens.

---

## 5. Accessibility audit (WCAG 2.2 AA) summary

| Criterion | Result |
|---|---|
| 1.3.1 Info and relationships | Pass. Landmarks, labelled sections, table captions, fieldsets for checkbox groups. |
| 1.4.3 / 1.4.11 Contrast | Pass on token values (`--text-2` #55555C on white is about 7.4:1; dark-theme equivalents are AA). The red accent on white is #B8121E, about 6.7:1. |
| 1.4.10 Reflow | Pass at 320 px (e2e test across 11 routes; screenshots `after-14..16`). |
| 2.1.1 Keyboard / 2.4.3 Focus order / 2.4.7 Focus visible | Pass (e2e keyboard test). |
| 2.2.1 Timing adjustable | **Was a fail.** The 15-minute auto-lock gave no warning. Fixed with a one-minute warning (F-41). |
| 2.4.6 Headings and labels | Improved (F-29, F-30). |
| 2.5.8 Target size (minimum) | Pass. Desktop small buttons are 32 px, above the 24 px minimum; on mobile everything is 44 px. |
| 3.3.1 / 3.3.3 Error identification and suggestion | Improved. Errors now include suggestions (F-03, F-08, F-18). |
| 4.1.3 Status messages | Pass. Toasts and the announcer use `role="status"`. |

---

## 6. Changed files

All under `apps/portal-web/` (no other folders touched, no dependencies added, data and crypto logic unchanged):

* `src/app/Shell.tsx`: unlock dialog (labels, hint, forgotten-passphrase help), toasts, brand subtitle.
* `src/app/App.tsx`: "not set up yet" wording.
* `src/app/Privacy.tsx`: privacy explainer rewritten in merchant terms.
* `src/pages/SignIn.tsx`, `Invite.tsx`, `Setup.tsx`, `Overview.tsx`, `Leads.tsx`, `Replies.tsx`, `Campaigns.tsx`, `CampaignBuilder.tsx`, `Deletions.tsx`, `Settings.tsx`, `NotFound.tsx`: wording, labels, accessible names, role-aware text, collapsed JSON panel, search placeholder.
* `src/lib/api.ts`: merchant-facing error messages.
* `src/lib/campaign-form.ts`: condition labels, validation messages, **actionable fix suggestions for refused rules** (`narrowFix`).
* `src/lib/format.ts`: `initials()` bug (F-15).
* `src/lib/obligations.ts`: obligation wording (meaning kept; legal to confirm).
* `src/state/vault.tsx`: one-minute auto-lock warning; toast wording. Lock timing and key handling unchanged.
* `src/styles.css`: one small `.help-details` rule.
* `e2e/portal.spec.ts`: selectors and expected text updated to the new wording. No assertion was weakened.

Download file names changed: `ox-recovery-kit-…` became `ox-recovery-file-…`, and `catalog-entry-…` became `ox-listing-…`. File *contents and formats are unchanged*.

---

## 7. Before and after wording (selection)

| Where | Before | After |
|---|---|---|
| Fetch button | Fetch from relay / Fetch and decrypt / Unlock and fetch | Check for new leads / Unlock and check |
| Receipt action | Sign receipt / Sign all receipts | Confirm receipt / Confirm all receipts |
| Lead status | Receipt to sign / Receipt signed / Rejected | New · confirm receipt / Receipt confirmed / Not shown |
| Unlock dialog | Unlock this device · Lead key passphrase | Unlock your inbox · Inbox passphrase |
| Wrong passphrase | That passphrase doesn't unlock your lead key. | That passphrase doesn't match. Check for typing mistakes and try again. |
| Lock chip hint | Leads are decrypted only on devices that hold your lead key. | Lead messages can be read only in a browser where the inbox is unlocked with your passphrase. |
| Setup step | Create your lead key / Create key on this device | Protect your inbox / Create inbox key |
| Recovery | Save recovery kit | Save recovery file |
| Setup done | Submitted for catalog review | Sent to OX for approval |
| Agreement | You become the data controller… OX runs the relay as your processor. | Under EU data-protection law (GDPR), your business is responsible for the leads you receive (you are the "data controller"). OX delivers them for you from servers in the EU (as your "processor"). |
| Reply blocked | Replies need a lead that carries the customer's reply key (lead.v2). This lead is lead.v1… | You can't reply to this lead: it was sent from an older version of the OX app that doesn't accept replies… |
| Send offer | Seal and send | Send offer |
| Reply state | Sent · relay window open / Relay window ended | Sent · available to collect / No longer available (30 days passed) |
| Overview tile | Replies in relay window · Fetched when customers open OX | Offers available · Customers collect them in OX |
| Overview card | Relay · Ciphertext only | New leads from OX · Private |
| Lead timeline | Sent to relay · Fetched and decrypted on a device with your key | Sent · Received in your inbox · OX deleted its copy |
| Tech section | Technical details: Schema, Partner ID, Payload digest | Details for OX support: App version, Business ID, Reference |
| Campaign status | In catalog / Pausing with next catalog / Submitted for catalog review | Approved · active / Pausing with next OX app update / Waiting for OX approval |
| Campaign field | Campaign ID | Campaign name |
| Builder condition | Relationship is… / Missed an expected visit | How regular they are / Missed a usual visit |
| Refused rule | A purchase-count range must cover at least 3 values… | …same reason, plus "For example, try between 7 and 9 purchases, or 'at least 7'." |
| Decoder error | OX's campaign decoder rejected this rule (REASON), so phones would ignore it. | The OX app wouldn't accept this rule, so it can't be saved. Try a simpler rule, or contact OX support (reference: REASON). |
| JSON panel | Campaign data (v1) that will be submitted (open) | Exact data sent to OX (for reviewers) (collapsed) |
| Settings tabs | Catalog entry · Lead key & devices · Agreement & retention | Business listing · Inbox security · Agreement & data |
| Catalog tab | Format: catalog.v2 entry (adds the receipt key, proposal P4) | (removed) |
| Key hint | Matches the key in your catalog entry. X25519 for HPKE | Identifies your inbox key. It should match the code in your business listing. |
| Key replacement | Rotate key… · This build keeps only one key. | Replace inbox key… · Leads you already have will become unreadable. |
| Deletions | Export compliance log · Sealed. Unlock to match it to a lead | Download deletion log (CSV) · Unlock the inbox to check |
| Generic error | Something went wrong (CODE). Try again. | Something went wrong. Try again, or contact OX support (reference: CODE). |

---

## 8. Glossary of merchant terms (one term per concept)

| Term in the UI | Meaning for the merchant | Internal term it replaces (not shown) |
|---|---|---|
| **Lead** | A short message a customer approved in the OX app and chose to send you | lead, payload, envelope |
| **Anonymous mailbox** | The code a lead comes from; you can reply to it, but it never reveals who the customer is | reply-to mailbox, mailbox ID, `replyTo` |
| **Inbox** | Where leads arrive; locked until someone on your team unlocks it | vault |
| **Inbox passphrase** | The phrase your team uses to unlock the inbox; shared in person; nobody can recover it | lead key passphrase, wrapping passphrase |
| **Inbox key** | What opens leads; protected by the passphrase | lead key, X25519/HPKE key pair, private half |
| **Security code** | A short code that identifies your inbox key, for comparing | fingerprint |
| **Recovery file** | A backup of the inbox key, locked with the passphrase | recovery kit, wrapped keys |
| **Lock / unlock** | Hide or show lead text in this browser | seal, decrypt, wrap/unwrap |
| **Check for new leads** | Collect anything OX is holding for you | fetch from relay, lease/ack |
| **Confirm receipt** | Tell the customer's app the lead reached you ("Received by …") | sign receipt, `receipt.v1` |
| **Offer** | Your reply to a lead; the customer collects it within 30 days | reply, sealed reply, `reply.v1` |
| **Available / No longer available** | Whether the customer can still collect an offer | relay window open / ended |
| **Not shown** | A lead that couldn't be opened safely, so it isn't shown | rejected, NOT_CANONICAL, etc. |
| **Business listing** | How your business appears in the OX app | catalog entry, `catalog.v2` |
| **Approved / Waiting for OX approval** | OX's review status; changes reach phones with OX app updates | in signed catalog / submitted for catalog review |
| **Campaign** | A rule for which customers the OX app invites to hear from you, checked privately on their phones | campaign DSL v1 rule |
| **Deletion request** | A customer unsubscribed; delete what you hold, then confirm | `deletion.v1`, digest match |
| **Deletion log** | Request numbers and dates only, as proof you acted | compliance log |
| **Business ID** | A short permanent code for your business | partner ID, merchantId |

---

## 9. Remaining recommendations (need product, back-end or OX decisions)

| ID | Recommendation | Why | Owner |
|---|---|---|---|
| R-1 | **Per-person inbox access** (wrap the inbox key per team member, unlocked with their passkey), instead of one shared passphrase (Q4) | Removes the out-of-band passphrase handover (F-02, F-46); a leaver no longer forces key replacement; gives individual accountability (L10 p.4; L09 p.26–28) | Product and security |
| R-2 | **Restore from recovery file** flow in Settings | The file can be saved but not used in the portal (F-48) | Back-end |
| R-3 | **Friendly campaign display name** separate from the permanent ID | Recognition over recall (L02 p.63); a slug is a poor label | Product and catalog format |
| R-4 | **Define relationship states** ("Regular", "At risk", "Lapsed"…) in the builder with OX's exact rules, as a global explanation | Merchants can't predict who is invited (L08 p.43–44, global vs local) | OX product (needs the upstream definitions) |
| R-5 | Keep an **unsent offer draft** in memory across an auto-lock, or ask before locking while a dialog is open | Avoids silent loss of work (WCAG 2.2.6, AAA) | Product and security |
| R-6 | **Confirm and undo for role changes** that remove access | Shneiderman rule 6; H5 | Product |
| R-7 | Show **campaign dates in local words** ("Runs 2 Dec – 31 Dec") and consider a "last day" field in local time | Avoid locale and UTC off-by-one errors (F-11, F-47) | Product |
| R-8 | Key replacement should **keep the previous key** (privacy-and-security §2 already says so) so old leads remain readable | The current warning ("old leads become unreadable") is honest but harsh (L02 p.82) | Back-end |
| R-9 | Legal counsel to confirm the **controller/processor wording, the obligations and the one-month deadline** under Cyprus and EU law | Legal accuracy | TechLink legal counsel |

---

## 10. Proposed new features and major redesigns

None of these are implemented. Each respects the OX model: the merchant never sees names, amounts, visit counts or history; the customer approves everything shared; logic is local-first. Inputs came from the OX app sources (`ox-agent/AGENTS.md` guardrails G1–G14, `mobile/src/core/privacy/egress.ts`, `docs/lead-delivery-plan.md` §3–§7) and `merchant-portal/docs/decisions.md`.

| # | Proposal | Merchant problem | What the iPhone app would need | Privacy / GDPR impact | Effort | Priority | Backing |
|---|---|---|---|---|---|---|---|
| N-1 | **Counter redemption check.** A "Redeem offer" screen: staff enter or scan a short one-time code the customer shows; the portal confirms "valid, not yet used" and marks it used. | Today the counter can only eyeball the offer; it can't tell whether it was copied or reused. | Implement `OFFER_ACTIVATION_V1` (already named in `egress.ts`, user-initiated, campaign-bound): show a single-use token or QR code built from the reply ID. No new data leaves the phone except the token, at the customer's tap. | Low. The token reveals only "this offer was used", which the merchant witnesses at the counter anyway. Must not link back to a mailbox beyond the offer itself. DPIA note needed. | L | High | Closes the loop of the core journey (L03 p.14–16 task focus); trust (L08 p.12) |
| N-2 | **Per-person inbox access with passkeys** (see R-1). Each member unlocks with their own passkey; the Owner grants and revokes access. | Shared passphrase handover; leavers; no accountability. | None. | Positive: fewer people know a shared secret. | M | High | L09 p.23, p.26–28 (usable, adaptable authentication); L06 p.49 (role-based access) |
| N-3 | **Offer templates and seasonal library.** Saved, pre-checked titles and bodies (for example "A free pastry with your coffee"), with the wording checker applied ahead of time. | Writing an offer from scratch every time is slow, and risks wording that implies purchase knowledge. | None. Replies stay `reply.v1` (title ≤ 80, body ≤ 500, no links). | None. Templates hold merchant text only. | S | High | Efficiency and memorability (L02 p.75); recognition over recall (L02 p.63) |
| N-4 | **Guided campaign starter ("recipes").** Choose a goal ("Welcome back lapsed regulars", "Thank frequent regulars"); the builder pre-fills a privacy-safe rule; the merchant tunes it with sliders that cannot go below the privacy minimums. | The block builder is powerful but abstract for a café owner. | None. Output is the same DSL v1, evaluated on the phone. | None. Ranges are constrained by `PRIVACY_MINIMUMS` before submission. | M | High | Constraints that prevent errors (L02 p.53); adaptive UI for novices (L06 p.4–5, p.61); explicit mental model (L02 p.52) |
| N-5 | **Daily "to-do" digest in the portal** (calm technology): one prioritised list (confirm 3 leads, 1 deletion due Friday), shown on sign-in. No e-mail with content. | Owners visit irregularly; deadlines can slip. | None. | None, provided any optional e-mail says only "You have items waiting" with no counts per customer and no content. | S | Medium | Calm technology (L10 p.21); H1 system status |
| N-6 | **Deletion deadline reminders and escalation**: optional nudges at 14, 7 and 2 days to Owner and Compliance; overdue items pinned at the top for every role that can act. | Legal risk if a deletion is missed. | None. | Positive: helps meet the erasure deadline (Art. 12(3), Art. 17; counsel to confirm). | S | High | Error prevention (H5); workplace awareness (L10 p.13–14) |
| N-7 | **Multi-branch businesses**: one listing with several statement names (already up to 32 aliases), plus per-branch staff access. Leads stay business-wide. | Chains with two or three cafés need staff scoped to a branch. | None for aliases. Per-branch *targeting* is **not** proposed, because the DSL has no location operator and visits stay local (`visits-design.md`). | Must not imply which branch a customer visits; leads stay unscoped. | M | Medium | Organisational requirements (L03 p.22–23); role-based adaptation (L06 p.49) |
| N-8 | **Privacy-safe aggregate insight, inbox-only.** Trends of the merchant's *own* inbox (leads received per week, offers sent, campaigns that produced leads), never customer counts or match rates. | Merchants want to know whether OX is worth it. | None. Campaign-linked metrics from phones are **forbidden** (the gate denies `PRIVACY_SAFE_METRIC_V1` carrying a campaign ID), so nothing new is requested from phones. | None beyond what the portal already holds; thresholds (for example, hide weeks with fewer than 5 leads) to avoid singling out a person. | S | Medium | Satisfaction and value (L02 p.75); explainability of outcomes (L08 p.37) |
| N-9 | **Customer-visible "verified business" consistency**: the portal shows exactly how the business card looks in the OX app (name, purpose, approval state) as a live preview. | Merchants can't see what customers see. | None. The signed catalog is already the verification mechanism. | None. | S | Medium | Gulf of evaluation (L02 p.31); WYSIWYG mental model (L02 p.52) |
| N-10 | **In-portal help centre and first-run tour** (three short screens: what a lead is, why you never see names, what to do daily), dismissible and re-openable. | First-time learnability; privacy model is novel. | None. | None. | S | Medium | Learnability (L02 p.75); persona-based onboarding (L03 p.30–33) |
| N-11 | **Mobile-first "counter mode"**: a simplified phone layout for staff (check, confirm, redeem) with large targets and auto-lock tuned to shift use. | Staff work standing at the counter, on phones. | None (or N-1 for redemption). | Same lock rules; shorter idle lock on shared devices. | M | Medium | Context of use (L03 p.16); Fitts-type target sizing (WCAG 2.5.8); adaptive security by context (L09 p.35) |

**Explicitly not proposed (forbidden by the OX guardrails):** customer profiles or CRM history; who matched or how many; per-customer visit or spend data; customer-initiated chat threads (each lead is one consented send, G10); push or scheduled delivery to phones (G5, no push); AI-written targeting or AI redemption (G2, G3); location-based targeting.

---

## 11. Suggested usability test with real merchants

Following L12 p.44–50 (controlled tasks combined with think-aloud and questionnaires) and L03 p.14–16 (iterate with real users).

* **Participants:** 5–8 per round (the 5-user rule of thumb), across 3 role personas: café Owner (not technical), counter Staff, and a Compliance person or accountant. Recruit from Nicosia and Limassol small businesses; include at least 2 people aged 50+ (L09 p.43–44 reported higher mental demand among older adults).
* **Setting:** first round in the lab (moderated, think-aloud, screen recording); second round in the field (in-shop, real device, interruptions) to surface behaviour the lab misses (L12 p.11–14).
* **Tasks:**
  1. Create the account, set up the business, protect the inbox and save the recovery file.
  2. A new lead has arrived: read it, confirm receipt and send an offer valid for two weeks.
  3. Explain in your own words what the customer sees after you confirm, and whether you can tell they read your offer. (Checks the mental model.)
  4. Create a campaign for "regulars who haven't been back for a month". Fix the rule if the portal refuses it.
  5. A customer unsubscribed. Handle the request and say when it is due.
  6. Invite a staff member who will read leads. What else must you give them?
  7. You forgot the passphrase. What can you do?
  8. (Staff) Unlock the inbox after it locked itself and continue.
* **Metrics:** task success (binary plus partial), time on task, errors and assists, SEQ after each task, **SUS** at the end (target ≥ 68 average, ≥ 75 for good; compare with the L09 p.48 result of 74.8), and a short trust and perceived-security scale (L09 p.35). Also count terminology mismatches heard during think-aloud (L12 p.48–50).
* **Success criteria for this release:** ≥ 80% unassisted success on tasks 1, 2, 5 and 6; every participant answers task 3 correctly (nobody believes they can see "read"); no participant shares the passphrase by e-mail in task 6.
* **Analysis:** affinity mapping of issues, rated with the same 0–4 severity scale; fix, then re-test (iterative, L12 p.9).

---

## 12. Screenshots

All in this folder. `before-*` was captured before the fixes and `after-*` after them, from the running portal with fictional data:
`01-sign-in`, `02-overview-locked`, `03-unlock-dialog`, `04-leads`, `05-lead-detail`, `06-compose-offer`, `07-overview-unlocked`, `08-replies`, `09-campaigns`, `10-campaign-builder-blocked`, `11-deletions`, `12-settings-{catalog,keys,team,agreement}`, `13-privacy-drawer`, `14-mobile-overview`, `15-mobile-leads`, `16-mobile-deletions-dark`.
(The "after" set includes a simulated customer unsubscribe, so it shows deletion requests.)

---

## 13. Verification

Run in `D:\AI\Courses\648\project\merchant-portal`:

* `npm run typecheck`: **passed** (no errors).
* `npm run e2e -w @ox-portal/portal-web`: **15 passed** (Chrome), including the onboarding, offers, locking, keyboard-only, 320 px reflow and themes, Compliance deletion, Staff permissions, auto-lock, and "no console errors or CSP violations" tests.

No changes outside `apps/portal-web/src` and `apps/portal-web/e2e/portal.spec.ts`. No dependencies added. Nothing was committed, pushed, published or uploaded.

### References

* Course lectures MAI648: L02 HCI, L03 HCD, L04 Cognition, L05 Affect, L06 AUI, L08 XAI, L09 Adaptive Security & Biometrics, L10 Workplace, L12 Evaluation (page = slide number), as cited inline.
* Nielsen, J. (1994). *10 Usability Heuristics for User Interface Design*; severity ratings 0–4.
* Norman, D. (2013). *The Design of Everyday Things* (gulfs, mental models, constraints).
* Shneiderman, B. et al. *Designing the User Interface*: Eight Golden Rules.
* W3C (2023). *Web Content Accessibility Guidelines (WCAG) 2.2*.
* Plain-language guidance (for example, the EU *How to write clearly* guide; plainlanguage.gov).
