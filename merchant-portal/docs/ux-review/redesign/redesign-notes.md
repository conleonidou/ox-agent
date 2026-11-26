# OX Merchant Portal: usability redesign (B10), front end

**Date:** 25 November 2026
**Scope:** `apps/portal-web` rebuilt on top of the finished server and core ([api-contract-v2](../../api-contract-v2.md), decisions B10, B11, Q18–Q21).
**Goal:** a System Usability Scale (SUS) score of 80–85 or more with non-technical café and shop owners and staff, mostly on a phone at the counter.
**Baseline:** git commit `a01462f` (the UI after the first UX review, [ux-review.md](../ux-review.md)).

> Legal note. Automatic deletion, redemption records and per-campaign statistics still need confirmation by legal counsel under Cyprus and EU law (GDPR), as recorded in B10. Nothing here is legal advice.

---

## 1. What changed, item by item

### Item 1. One sign-in

| Before | After |
|---|---|
| Passkey sign-in, then a separate "Unlock your inbox" with a team-wide passphrase that the Owner had to hand over in person. | **Passkey sign-in also unlocks the inbox.** The sign-in asks the passkey for its PRF output; the browser unwraps the person's own access key and opens the grant the Owner's browser sealed for them (contract §3.3 B). |
| Invited staff were blocked until someone told them the passphrase. | **First time:** right after sign-up the browser creates and wraps the person's access key (`PUT /api/me/access-key`). The Owner sees "Give Maria access" on Home and in Team, and grants with **one tap** (§3.3 D). Staff never need a password. |
| Re-unlock always asked for the passphrase. | Re-unlock after a lock or reload is one tap: **"Unlock with passkey"** (local WebAuthn `get()`, nothing posted, §3.3 C). |
| Passphrase was the only way. | The passphrase is now the **backup password**, behind **"Other ways to unlock"**, for browsers without PRF, development sign-in and recovery. "Lost access?" leads to restore from the backup file (Owner) or "ask your Owner". |
| Fixed 15-minute auto-lock. | **"Lock when I step away, after 5 / 15 / 30 / 60 minutes without use"** in Settings → Security and backup, a one-minute warning before locking (WCAG 2.2.1), a **Lock** button always in the top bar. |

Implementation details:
- `lib/passkey.ts` adds `extensions.prf.eval.first` (bytes) to sign-in and registration options, **takes the PRF output out of the response and deletes `clientExtensionResults.prf.results` before posting** (the e2e test asserts the posted body has no `results`).
- `lib/api.ts` `SECRET_FIELDS` now matches the API guard: adds `accessPrivateKey`, `prfOutput`, `keyring`, and refuses any `prf` object holding `results`.
- The vault (`state/vault.tsx`) uses `unlockKeyring` for the password path (so previous key versions open), `openGrant` for the passkey path, zeroes PRF outputs and access keys after use, and auto-renews `NEEDS_UPDATE` grants whenever an Owner unlocks. New people still need the Owner's explicit tap (contract recommendation).

### Item 2. Push, not pull

- The page asks `GET /api/updates?since=…` every **25 seconds** (and when the tab becomes visible). New customers and deletion requests **appear by themselves**; there is no "Check for new leads" button any more.
- A calm status line shows **"Up to date · checked 1 min ago"** (from the API's own relay check), or "OX can't be reached right now · the portal keeps trying" when `lastRelayCheck.ok` is false. A small **Check now** button stays for people who want to be sure.
- **Browser notifications** are optional: offered on Home ("Turn on") and in Settings → This device, asked for only after a tap, and they show **counts only** ("2 new customers asked to hear from you"), never names, campaigns or text.

### Item 3. Task-based Home and a new information architecture

Navigation went from **7 sections to 4**: **Home · Customers · Offers · Settings**, a **bottom tab bar on phones** (≤ 900 px) and a sidebar on desktop. Role-aware: Compliance sees Home and Settings only.

- **Home** is a to-do list, each item with its one action: "Your inbox is locked → Unlock", "3 new customers to welcome → Welcome", "Give Marios access → Give access", "Campaign ‘Win back…’ is ready to send to OX", "1 customer asked to be forgotten. Their details were deleted automatically" (calm notice with the reminder about copies outside the portal), "Waiting for OX approval… expected 15 December 2026". Below it, **Results**: "1 of 2 offers used at the counter", customers who asked to hear from you, active campaigns. A big **Check a code** action sits at the top.
- **Customers**: each anonymous reply address is **one conversation**: what they wrote → your offer(s) with status (Sent / Used / Withdrawn / No longer available) → deletion state. People are labelled "Customer 7K2Q" (derived from their reply address, nothing new revealed). The technical address is only under "Details for OX support".
- **Offers**: tabs **Results** (used vs sent, per offer, sent offers with Withdraw), **Campaigns** (campaigns live here) and **Templates**. "Check a code" is the page's primary action.
- **Settings**: Business · Team and access · Security and backup · Privacy tasks (Owner, Compliance) · Agreement and data · This device.
- **Old addresses redirect**: `/overview → /`, `/leads[/:id] → /customers[/:id]`, `/replies → /offers`, `/campaigns[/new|/:id/edit] → /offers/campaigns/…`, `/deletions → /settings/privacy`, `/settings/catalog → /settings/business`, `/settings/keys → /settings/security`.

### Item 4. Templates first

- **Offers** start from the 5 `OFFER_TEMPLATES`. The composer pre-selects the template the customer's campaign suggests, fills `{business}` and `{expiry}` (in words, e.g. "9 December 2026"), offers "Valid for 2 weeks / 1 month / 3 months", and puts editing behind **"Change the wording"**. The preview shows exactly what the customer sees.
- **Campaigns** start from the 6 `CAMPAIGN_TEMPLATES` ("Win back someone you haven't seen in a while"…) with plain radio choices from the template's questions, a duration, and a start choice. A plain-words summary replaces the rule. The **full rule builder** is kept unchanged (with its privacy refusals, contrastive "how to fix" hints, fictional-customer tester and "exact data sent to OX" panel) under **"Advanced: build your own rule"**.

### Item 5. Redemption codes

- Every offer **automatically carries a personal code** (`newRedemptionCode(codePrefix(name))`, e.g. `CL-7K2Q-9M3X`). If someone deletes `{code}` from the wording, the code line is added back at the end. The sealed text holds the code; the copy sent for storage has `{code}` instead (the e2e test checks both sides).
- **Check a code** (Home, sidebar, Offers): one large field (monospace, upper case, `autocapitalize=characters`, no autocorrect, `enterkeyhint=search`), tolerant of case, spaces and dashes, one big **Check** button reachable with the thumb. Results use **colour + icon + words**: Valid · not used yet (green), Already used (amber, with date and person), Expired, Withdrawn, Not recognised (red). Valid → **Mark as used** (focused automatically). Rate limiting shows "Too many wrong codes. Try again in N minutes."
- Results: "**1 of 2 offers used**" on Home and Offers, per offer title and per campaign. Never "delivered" or "read".

### Item 6. Automatic compliance

- **Receipts** and **deletion requests** are handled automatically on every unlock (both settings on by default, switchable in Settings → Privacy tasks, Owner only). Receipts are sent with `automatic: true`; deletions are opened, matched and completed with `automatic: true`; cached text for that customer is dropped.
- Home shows a **calm notice**: "1 customer asked to be forgotten. Their details were deleted automatically." plus "If anyone on your team copied their message or offer outside the portal (a note, a screenshot), delete that copy too."
- The **privacy log** (`GET /api/compliance/log`) is in Settings → Privacy tasks, in plain words ("Customer's details deleted · Automatically (in Eleni Georgiou's browser)"), with CSV download. Manual handling (the old confirmation checklist) remains for when automatic deletion is switched off.

### Item 7. Hidden crypto, guided setup, restore

- Setup is one guided flow: **Business name → Your inbox (created automatically) → Save your backup (password + download + confirm) → Agreement → You're all set**. The business ID and statement names are pre-filled from the name; the ID sits behind a disclosure.
- No "key pair", "encrypt", "relay", "fingerprint", "lead", "mailbox", "catalog" or "receipt key" in primary UI (an e2e assertion checks the setup page). Security codes and key versions live under **"Technical details (for OX support)"**.
- **Restore from backup file**: Settings → Security and backup, from "Lost access?" in the unlock sheet, and from setup ("Restore from a backup file instead"). It parses the file, opens it with the backup password in the browser, proves possession (`restoreProof`), handles `REAUTHENTICATE` (passkey re-sign-in) and `KEYS_DIFFER` (explicit confirmation).

### Item 8. Honest timing

- Campaigns show **"Goes live with the next OX update, expected 15 December 2026"** (from `nextOxUpdate` / `goesLive`), or **"Starts 10 January 2027"** for a later scheduled start, or "Goes live with the next OX update" when no date is known. The template form lets people pick **"As soon as possible"** or **"On a day I choose"** (→ `validFrom`). Pause/resume and setup copy use the same date.

### Item 9. Phone-first

- Designed at 360 px first: bottom tab bar (56 px tall targets), 44 px minimum for every button, input and chip below 900 px (and on coarse pointers), 16 px inputs (no zoom on iOS), bottom-sheet dialogs with the actions under the thumb, a full-width "Check a code" card, no horizontal scroll at **320 px** on all 17 routes (tested). Desktop adds the sidebar, side-by-side list and conversation, and wider grids.
- Light/dark/system themes (top bar and Settings → This device), `prefers-reduced-motion`, forced-colours rules, visible focus, focus moved to each new page's heading, live regions for toasts and results. New colour tokens `--ok`, `--warn`, `--info` are defined for both themes with AA contrast.

### Item 10. Merchant vocabulary

One term per concept; see the glossary in §3. "Lead" became **customer** / "customers who asked to hear from you" / "what they wrote"; "reply" became **offer**; "inbox passphrase" became **backup password**; "recovery file" became **backup file**; "deletion request" is also phrased as "asked to be forgotten"; "catalog" became **"the next OX update"** and **listing**.

### Also: keep previous keys

"Replace inbox key" now says **"Nothing becomes unreadable straight away"**: the current key is kept for 30 days after the update that delivers the new one (`rotateKeyring`, `previousWrapped`), access is renewed for everyone automatically, and a new backup file (with the previous key) must be saved. Settings lists "Older keys still in use … kept until …" with "Stop using it now" (re-authentication handled).

---

## 2. Information architecture (sitemap)

```
Sign in / Create the Owner account            /sign-in
Join your team                                /invite/:token
Set up your business (guided, Owner)          /setup
│
├─ Home                                       /
│    to-do list · results · Check a code · calm notices
├─ Customers                                  /customers
│    └─ Conversation                          /customers/:id   (what they wrote → offers → status)
│         └─ Send an offer (sheet)
├─ Offers                                     /offers           Results and sent offers
│    ├─ Check a code                          /offers/check
│    ├─ Campaigns                             /offers/campaigns
│    │    ├─ New campaign (templates)         /offers/campaigns/new[/:template]
│    │    ├─ Advanced rule builder            /offers/campaigns/custom
│    │    └─ Edit draft (builder)             /offers/campaigns/:id/edit
│    └─ Templates                             /offers/templates
└─ Settings                                   /settings
     ├─ Business                              /settings/business
     ├─ Team and access                       /settings/team
     ├─ Security and backup                   /settings/security   (lock time, passkey, backup, restore, replace key)
     ├─ Privacy tasks (Owner, Compliance)     /settings/privacy    (automatic handling, deletion requests, privacy log)
     ├─ Agreement and data                    /settings/agreement
     └─ This device                           /settings/device     (theme, notifications)
```

| Role | Tabs | Can do |
|---|---|---|
| Owner | Home, Customers, Offers, Settings | Everything, including Give access, campaigns to OX, privacy settings, restore and replace key |
| Staff | Home, Customers, Offers, Settings | Customers, offers, check and redeem codes, campaign drafts; no team management or privacy tasks |
| Compliance | Home, Settings | Deletion requests and privacy log; never customers' messages or offers |

---

## 3. Glossary (one term per concept; extends the UX review §8)

| Term in the UI | Meaning for the merchant | Replaces (not shown in primary UI) |
|---|---|---|
| **Customer** / "customers who asked to hear from you" | Someone who chose, in the OX app, to send you a short message | lead |
| **What they wrote** / **message** | The text the customer approved | lead summary, payload |
| **Customer 7K2Q** | A short label to tell customers apart; reveals nothing new | anonymous mailbox, `mbx_…` |
| **Conversation** | Everything for one customer: their message, your offers, their status | thread of a mailbox |
| **Offer** | What you send back; the customer collects it in OX within 30 days | reply, sealed reply |
| **Code** | The personal code inside each offer, checked at the counter | redemption code, HMAC |
| **Check a code / Mark as used** | See if a code is valid, then record it as used | redeem |
| **Sent / Used / Withdrawn / No longer available** | Everything you can honestly know about an offer | in window, redeemed, window ended |
| **Campaign** | Which regulars the OX app invites to hear from you, checked privately on their phone | DSL rule, catalog campaign |
| **The next OX update** | When approved changes reach customers' phones | signed catalog, app release |
| **Inbox, Lock, Unlock** | Whether customers' messages can be read on this device | vault, keys in memory, decrypt |
| **Passkey** | Face, fingerprint or screen lock, used to sign in and unlock | WebAuthn credential, PRF |
| **Give access / Waiting for access** | The Owner lets a team member's passkey unlock the inbox | grant, access key, seal |
| **Backup file / backup password** | Emergency copy of the inbox key and the password that opens it | recovery kit, inbox passphrase, wrapped keys |
| **Replace inbox key** | Start a new key, e.g. after someone leaves; old customers stay readable for a while | key rotation, key version |
| **Asked to be forgotten / deletion request** | A customer unsubscribed; their details must go | `deletion.v1` |
| **Done for you** | Receipts and deletions handled automatically | automatic actor |
| **Privacy log** | Dates and actions as proof, never content | compliance log, activity log |
| **Received by Coffee Lab** | What the customer's app shows once the message reached you | signed receipt |
| **Technical details (for OX support)** | Codes and versions for support calls | fingerprints, digests |

---

## 4. How the changes address HCI principles

References are to the MAI648 lectures in `D:\AI\Courses\648\lectures` (L = lecture, p = slide).

| Change | Principle | Source |
|---|---|---|
| Passkey unlocks the inbox; no shared passphrase | Usable security: security people can actually use; the cost and failure of passwords; security vs memorability trade-off | L09 p.4, p.7–8, p.13 |
| Backup password only as fallback; "Other ways to unlock" | Adaptable authentication: the best-fit method per user and context, with a fallback | L09 p.35 |
| "Give access" one tap; role-aware tabs | Role-based personas and adaptation by role | L03 p.33; L06 p.14 |
| Push updates, "Up to date · checked 1 min ago", counts-only notifications asked after a tap | Visibility of system status (H1); calm technology: information at the periphery, attention only when needed | L12 p.27; L10 p.21 |
| Home as a to-do list with one action per item | Bridging the gulfs of execution and evaluation (what to do next, what happened) | L02 p.31 |
| 4 places instead of 7, campaigns inside Offers | Reduce working-memory load; minimalist design (H8) | L04 p.15–18; L12 p.27 |
| Customers as conversations; "Customer 7K2Q" | Conceptual model that matches the user's mental model of a customer relationship, not the system model of mailboxes and envelopes | L02 p.41–52 |
| Templates first, builder under "Advanced" | Recognition rather than recall; constraints that prevent errors; flexibility for experts (H7) | L02 p.53, p.63; L12 p.27 |
| Codes, "Check a code", colour + icon + text results, "Mark as used" | Closing the loop (feedback); error prevention and recovery (H5, H9); not relying on colour alone (WCAG 1.4.1) | L02 p.82; L12 p.27 |
| "1 of 2 offers used", never "delivered/read" | Honest system status; trust through explainable, truthful outcomes | L08 p.27–33; L05 p.27–29 |
| Automatic receipts and deletions, calm notice | Automation of chores with transparency (log) and a human reminder where automation can't reach | L10 p.21; L08 p.27–33 |
| Guided setup with progress, crypto hidden, technical details on demand | Learnability; progressive disclosure; match with the real world (H2) | L02 p.75; L12 p.27 |
| "Goes live with the next OX update, expected 15 December 2026" | Visibility of status and realistic expectations; reducing anxiety about delays | L12 p.27; L05 p.21–24 |
| Phone-first, 44 px targets, bottom bar, bottom sheets | Context of use (standing at a counter, one hand, interruptions); target size (WCAG 2.5.8) | L03 p.16, p.25; L06 p.14 |
| Lock time choice + warning + Lock button | User control (H3), timing adjustable (WCAG 2.2.1), adaptive security by context | L12 p.27; L09 p.35 |
| Restore from backup, keep previous keys | Error recovery and reversibility, severity by recoverability | L02 p.82; L12 p.27 |

---

## 5. Screenshots

All in this folder, fictional data (Coffee Lab, Nicosia).

- **Before** (baseline `a01462f`): `before-desktop-01…07` (1360 px) and `before-phone-01…05` (360 px).
- **After**: `after-desktop-01…16` (1360 px) and `after-phone-01…13` (360 px, including dark theme).

---

## 6. Known limits and open issues

1. **Lock time is per device.** The brief asks for a business-set time limit; `PATCH /api/partner/settings` accepts only the two automatic-handling switches, so the choice is stored per browser (`localStorage`, convenience only). A business-wide value needs an API field (for example `lockAfterMinutes`, Owner only).
2. **Passkeys on a second device.** A passkey that has no wrapped access key (for example a second phone) can't unlock until the person signs in on the first device; adding a wrap needs the access private key, which is never kept. A "Use this passkey too" flow needs an extra step (unlock with the first passkey, then wrap for the second).
3. **Change backup password** (re-wrap only) is not in the UI; replacing the key covers the leaver case.
4. **Staff and deletions.** Staff can't list deletion requests, so a Staff browser looks for pending ones on every poll while unlocked (cheap, but one extra request every 25 s).
5. **Notifications** use the page's `Notification` API, so they appear only while a portal tab is open (no service worker, no push server). Email notifications remain a future option (Q18).
6. **Customer label** ("Customer 7K2Q") comes from the last characters of the reply address; two customers could share a label in rare cases. The full address is in "Details for OX support".
7. **Campaign names** are made from the ID (template title for template IDs). A separate display name still needs a data-model change (R-3).
8. **Vocabulary leftovers** (stopped by the deadline): "receipt" in the Privacy tasks switch and log labels, and "leads" in the agreement obligations text and three hints in the advanced builder.
9. Legal confirmations listed in B10 (automatic erasure, redemption records, per-campaign statistics, Q21) are still open.

---

## 7. Moderated usability test (5 tasks, SUS)

Following L12 p.45–57 (controlled tasks with think-aloud and questionnaires) and L03 p.16 (context of use).

- **Participants:** 5–8 per round: café or shop Owners (not technical, at least two aged 50+, L09 p.44) and counter Staff. Nicosia and Limassol small businesses.
- **Setting:** their own phone, standing, in the shop if possible; the moderator gives tasks on cards and doesn't help unless asked twice. Screen and audio recorded with consent. Fictional data only.
- **Warm-up (1 min):** "Sign in to the portal" (passkey already created).

| # | Task (read to the participant) | Success criteria | Measures |
|---|---|---|---|
| 1 | "A new customer has said hello. Read what they wrote and send them a thank-you offer that's valid for a month." | Offer sent with a code, in ≤ 3 min, without help | Time, errors, SEQ |
| 2 | "A customer is at your counter showing this code on their phone [card with code]. Check it and give them their offer." | Code checked and marked as used; participant says it's now used | Time (target ≤ 30 s), SEQ |
| 3 | "Your new barista, Marios, has just joined the portal. Make sure he can read customers' messages." | "Give access" tapped; participant explains Marios needs nothing else | Success, SEQ |
| 4 | "You'd like to invite regulars you haven't seen for about six weeks. Set that up so it starts as soon as possible. When will it start?" | Campaign from template sent; participant states "with the next OX update, around 15 December" | Success, correct date, SEQ |
| 5 | "Someone tells you a customer asked to be forgotten. What do you still need to do, and how can you show it was done?" | Participant finds the notice and the privacy log; mentions deleting copies outside the portal | Mental-model correctness, SEQ |

- **After the tasks:** the 10-item **SUS** (target average ≥ 80, stretch 85; the previous round's target was ≥ 68), plus two questions: "Can you see whether a customer read your offer?" (correct: no, only whether the code was used) and a 5-point trust/perceived-security item (L09 p.48).
- **Analysis:** task success and time per task, errors and assists, SEQ per task, SUS per participant and mean with range; issues rated 0–4 by severity, affinity-mapped, fixed, then re-tested (iterative, L12 p.7–9).
- **Release criteria:** ≥ 80 % unassisted success on tasks 1–3, everyone answers the "read" question correctly, SUS mean ≥ 80.

---

## 8. Verification

Run in `D:\AI\Courses\648\project\merchant-portal`:

- `npm run typecheck`: passes.
- `npm run check` (typecheck, Vitest, licences): **10 test files, 85 tests passed**; licence check 268 packages, all permissive.
- `npm run e2e -w @ox-portal/portal-web`: **17 tests** (was 15) in Chrome against the production build under the strict CSP. They cover: passkey sign-up with PRF (no `prf.results` posted), automatic inbox creation, backup file, agreement, the Owner's self-grant, a campaign from a template with go-live date and scheduled start, the advanced builder's privacy refusal, customers arriving by themselves, passkey unlock without a password, automatic receipts, an offer with a code (stored copy has `{code}`), checking and redeeming codes (valid, used, unknown, withdrawn, malformed), locking, keyboard-only use, 320 px reflow on 17 routes, 44 px tab targets, redirects, themes, Staff given access with one tap, Compliance with the backup password, automatic and manual deletion, the privacy log, manual receipts, the Owner promotion re-auth, restore from the backup file, replacing the inbox key with old customers still readable, the lock warning and the lock time choice, the dev-server proxy, and no console or CSP errors. Final run state: see [STATUS.md](STATUS.md).
- Screenshot scripts (not part of the suite): `apps/portal-web/shots/{before,after}.spec.ts` with `shots/shots.config.ts` (own ports 4031/4131, fictional data).
