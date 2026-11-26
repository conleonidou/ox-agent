# Architecture

Adapted from the [lead delivery plan](upstream/lead-delivery-plan.md) §5. Upstream designs the phone side and names the relay as a separate service (D3); this project builds the **merchant side**, a **local relay stand-in**, and a **phone simulator** so the whole path can run on one PC.

## 1. Components

```
phone-sim (CLI)           relay (local)                 portal-api               portal-web (browser)
┌──────────────┐          ┌──────────────────┐          ┌────────────────┐       ┌────────────────────────┐
│ builds lead  │  HTTPS*  │ store & forward  │  fetch   │ auth, roles    │  API  │ UI (React)             │
│ seals (HPKE) ├─────────▶│ ciphertext only  │◀─────────┤ ciphertext +   │◀─────▶│ private keys (IndexedDB│
│ verifies     │◀─────────┤ mailboxes,       │─────────▶│ metadata store │       │  encrypted)            │
│ receipts,    │ receipts │ receipts,        │ replies  │ (SQLite)       │       │ decrypt, sign receipts,│
│ opens replies│ replies  │ replies, TTL     │          │ no keys        │       │ seal replies           │
└──────────────┘          └──────────────────┘          └────────────────┘       └────────────────────────┘
                                   ▲                                                           
         catalog-tool ─ signs catalog.v1/v2 with the OX dev key; phone-sim pins its public key
```
\* Plain HTTP on localhost for the local build.

| Package | Role | Upstream equivalent |
|---|---|---|
| `packages/shared` | Pure TypeScript: payload formats, canonical JSON, digest, base64, catalog parse/verify, campaign types and decoder, receipt and reply formats. No I/O. | Ported from `mobile/src/core/leads` and `campaigns` |
| `packages/crypto` | HPKE seal/open and Ed25519 sign/verify wrappers, passphrase wrapping, used by web, phone-sim and tests | `ox-crypto` / `LeadSealer.swift` |
| `packages/portal-core` | What the merchant's browser does with its keys: create and wrap keys, open and validate leads and deletion requests, sign receipts, seal replies. The web app and the end-to-end tests run this same code | New |
| `apps/portal-web` | The merchant UI | New (design from the prototype) |
| `apps/portal-api` | Accounts, roles, sessions, ciphertext and metadata storage, relay client | New |
| `apps/relay` | Local store-and-forward relay | Upstream L-3 (separate repo, not built yet) |
| `tools/phone-sim` | Acts as an OX phone: creates mailboxes, seals and sends leads and deletion requests, verifies receipts, opens replies | Upstream L-4 / L-6 behaviour |
| `tools/catalog-tool` | Dev OX catalog key, signs catalogs | `scripts/partner_catalog.mjs` |

## 2. Trust boundaries

1. **Browser (trusted for plaintext).** Only place private keys and decrypted leads exist, and only in memory while the inbox is unlocked. Nothing secret is written to browser storage. Locks after 15 minutes idle and on sign-out.
2. **Portal API (not trusted with content).** Stores ciphertext, encapsulated keys, digests, statuses and account data, plus the **passphrase-wrapped** private keys the browser made (AES-256-GCM, PBKDF2-SHA256 600,000 iterations, with previous key versions during the overlap), each person's **passkey-wrapped access key** and their **sealed grant** (B10), so any team device can unlock with a passkey or the inbox passphrase. Never receives a private key, passphrase, passkey PRF output or plaintext summary; request bodies with such fields are refused. Sealed replies arrive already sealed from the browser. The merchant's own offer text is stored in plain form (it is the merchant's content), with any redemption code replaced by `{code}`; codes are kept only as a peppered HMAC. It fetches from the relay on its own every `RELAY_POLL_SECONDS`.
3. **Relay (not trusted with content or identity).** Sees partner ID, mailbox ID, ciphertext, timestamps. Deletes leads when fetched or after 30 days (D5). Keeps no IPs beyond rate limiting.
4. **Phone-sim (stands in for a trusted OX phone).** Holds the customer's mailbox key; pins the OX catalog key.

## 3. Main flows

1. **Onboarding:** browser generates keys → API stores public keys + catalog entry request → catalog-tool signs a dev catalog including the partner → phone-sim loads and verifies it. With a PRF-capable passkey the Owner's browser also makes an access key and grants itself the inbox keys.
1. **Unlock (B10):** passkey sign-in returns the PRF output → browser unwraps the person's access key → opens their grant → inbox keys in memory. Fallback: passphrase. An Owner's unlocked browser grants access to waiting members.
2. **Lead:** phone-sim builds `lead.v2` (or `v1`), seals to the partner's lead key → relay → API fetches → browser decrypts and validates → (receipt).
3. **Receipt:** browser signs `receipt.v1` with the receipt key → API → relay → phone-sim fetches by mailbox and verifies against the catalog's receipt key.
4. **Reply:** browser seals `reply.v1` to the lead's `replyKey` → API → relay mailbox (30-day window) → phone-sim opens it.
5. **Deletion:** phone-sim seals `deletion.v1` → relay → API → browser opens, matches the lead digest → user confirms, or the browser applies it automatically on unlock (B10, logged as automatic) → API deletes, withdraws relay replies and erases redemption-code links.
6. **Updates (B10):** API polls the relay in the background → browser polls `GET /api/updates` (counts) → browser notification.
7. **Redemption (B10):** browser puts a code in the sealed offer and registers it with the reply → staff type it at the counter → API checks the HMAC → redeemed.

## 4. Tech stack

All TypeScript (strict), Node 22, npm workspaces, matching OX's core language.

| Layer | Choice | Licence | Note |
|---|---|---|---|
| Web | React + React Router, built with Vite | MIT | Owner decision B5 (12 November 2026), TypeScript |
| API and relay | Fastify | MIT | |
| Storage | SQLite via Node's built-in `node:sqlite`, behind a repository interface | Public domain | Swappable for SQL Server / Azure SQL later |
| HPKE | `@hpke/core` + `@hpke/dhkem-x25519` + `@hpke/chacha20poly1305` | MIT | RFC 9180 suite matching CryptoKit's `Curve25519_SHA256_ChachaPoly` |
| Ed25519 / X25519 primitives | `@noble/curves`, `@noble/hashes` | MIT | Audited, no native code |
| Tests | Vitest (shared/api/relay), Playwright (web) | MIT / Apache-2.0 | |

No GPL/AGPL dependencies. Exact versions are pinned and each new dependency is listed with its licence in `DEPENDENCIES.md` when added.

Hosting later: Azure (App Service or Container Apps for API/relay, Static Web Apps for the web app, Azure SQL, EU region). Not part of this build.
