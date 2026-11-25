# Decisions and open questions

## 1. Inherited from OX (owner decisions, 1 November 2026)

From the [lead delivery plan](upstream/lead-delivery-plan.md) §8. The portal follows them as written.

| ID | Decision | Effect on the portal |
|---|---|---|
| D1 | Networking only through `ox-transport` after a gate ALLOW | Phone side; the phone simulator mirrors it |
| D2 | Pseudonymous mailbox only for the pilot; no contact details | No contact fields anywhere in the portal |
| D3 | OX runs an EU-hosted store-and-forward relay, separate codebase | This build's relay is a **local stand-in**, not the real L-3 |
| D4 | Catalog bundled with app releases and signed | Catalog and campaign changes show "with next catalog", never instant |
| D5 | Relay deletes leads 30 days unread, and on fetch | Inbox fetch is destructive; portal must store ciphertext before acknowledging the fetch |
| D6 | Rate limits only, no App Attest, for the pilot | Phone calls to the relay are unauthenticated |
| D7 | Pilot merchant still open | All data is fictional (Coffee Lab, Nicosia) |

## 2. Decisions for this build (owner, 11 November 2026)

| ID | Decision |
|---|---|
| B1 | Build a full-stack app with real cryptography, not a mock. |
| B2 | TypeScript throughout, to share formats and the decoder with OX's core. |
| B3 | Its own local git repository at `D:\AI\Courses\648\project\merchant-portal`; nothing pushed; `ox-agent` untouched. |
| B5 | Web front end in React (Vite, React Router) rather than Angular (owner, 12 November 2026). |
| B6 | The passphrase-wrapped private keys are stored by the portal API so any team device can unlock; plaintext keys exist only in browser memory. |
| B7 | Every dependency is pinned to an exact version at least two weeks old when added (supply-chain caution); Vitest is held at 4.0.18 because npm 11.4 fails to install 4.1.x. |
| B9 | **Pending owner confirmation:** `lightningcss` (MPL-2.0), pulled in by Vite 8, is allowed as a build-only exception; it is not shipped in the app. React is 19.2.9 (not 19.1.10) because react-router 8.5.1 requires ≥ 19.2.7. |
| B8 | The relay leases fetched envelopes and deletes them on acknowledgement, so a portal crash can't lose a lead (refines D5). |
| B4 | Design source: the reviewed prototype `../merchant-portal-prototype/index.v3.html` (after the ux-designer round, 11 November 2026, MD5 `17ccee64…`). |

## 3. Proposals this build implements that need upstream agreement

The portal can't work end to end without these, but they change OX's protocol. They are built here as **proposals** and must be agreed before use with real phones.

| ID | Proposal | Why | Spec |
|---|---|---|---|
| P1 | `sealed.v1` transport envelope | L-4 transport format not defined | [protocols](protocols.md) §3.1 |
| P2 | Seal `deletion.v1` with `info` `OX deletion.v1` | Upstream doesn't say how deletions are sealed | §3.2 |
| P3 | `lead.v2` adds `replyKey` | Replies must be sealed to the customer, but `lead.v1` has no key | §2.1 |
| P4 | `catalog.v2` adds `receiptKey`; `receipt.v1` format | Receipts must be signed, but the catalog has only an X25519 (non-signing) key | §5, §6 |
| P5 | Campaign definitions submitted to OX and bundled with the catalog | Catalog lists campaign IDs only | [campaign DSL](campaign-dsl.md) §6 |
| P6 | `reply.v1` format, limits and content rules | Upstream slice L-6 not designed | §7 |
| P7 | Relay HTTP API | Upstream L-3 not built | §8 |

## 4. Open questions for the owner

| ID | Question | Current assumption |
|---|---|---|
| Q1 | Should minimum rule widths be enforced in the phone decoder or catalog review, with what thresholds? | Portal-only checks: 3 purchases, 7 days |
| Q2 | Does the relay delete a reply once the phone fetches it? Could a "fetched" state ever be shown? | No fetched state; replies live 30 days |
| Q3 | Receipts: auto-sign on fetch, or only on review? | Setting, off by default |
| Q4 | Key loss and multi-device policy; recovery kit design | Encrypted recovery file, passphrase-wrapped keys |
| Q5 | Faster revocation than the app-release catalog (e.g. a compromised key)? | None; documented limitation |
| Q6 | Confirmation or re-authentication for role changes, especially to Owner? | Re-authentication required |
| Q7 | Can merchants withdraw a submitted campaign? | Yes, until it is in a signed catalog |
| Q8 | Several allowed purposes per partner? (catalog has one) | One purpose |
| Q9 | Who reviews campaigns before they enter the catalog? | OX owner, manually |
| Q10 | Legal: controller/processor roles, deletion deadline, partner agreement wording | Placeholders; **legal counsel under Cyprus/EU law must confirm** |
| Q11 | Can the Compliance role confirm a deletion without being able to read lead summaries? Confirming currently needs the lead key unlocked. | Compliance can confirm by digest without decrypting; needs a design for unlocking the deletion-only part |
| Q12 | Can sealing a reply be cancelled partway, or is it atomic once started? | Cancel means nothing is sent |
| Q13 | "Deleted on every device with your key": how is that guaranteed for offline devices? | Deletion list synced on next unlock; devices that never return are a documented limitation |
| Q15 | Key rotation: keep the previous wrapped key so leads sealed to it can still be opened during the 30-day overlap? | Not yet: the API keeps one key; the portal warns before rotating |
| Q16 | How should a deletion request the browser can't open (rejected) be closed? | No way yet; it stays open |
| Q17 | Endpoints for catalog change requests and a device list | "Request a change" downloads a file to send to OX; only this browser is listed |
| Q14 | Keep the contact-detail demo lead while contact sharing is not in the pilot (D2)? | Removed from the real build (D2) |
