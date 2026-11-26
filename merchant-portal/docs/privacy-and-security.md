# Privacy and security rules

Adapted from OX's permanent architecture guardrails ([AGENTS.md](upstream/AGENTS.md)) for the merchant side. These rules are normative for this project; changing one needs an explicit owner decision recorded in [decisions](decisions.md).

## 1. Guardrails, as they apply to the portal

| # | Upstream guardrail | What it means here |
|---|---|---|
| 1 | Local-first personal intelligence; no central behavioural-profile service | The portal must never build or approximate a customer profile. No per-customer history beyond the merchant's own replies to a mailbox. No joining of mailboxes. |
| 2 | Deterministic logic before generative AI | No AI in the portal's decisions: lead validation, campaign checks and deletion matching are fixed rules. |
| 3 | The model is not the security authority | Not applicable unless a model is added later; if it is, it may only draft text the user reviews. |
| 4 | Privacy Gate mandatory for egress | The phone's gate governs what is sent. The portal must enforce the matching receive-side checks (protocols §3) and never accept unsealed or non-canonical content. |
| 5 | No hidden networking | The web app talks only to the portal API. No CDNs, fonts, analytics, telemetry or error reporting services. Enforced by CSP and a dependency check. |
| 8 | Deletion must propagate | Confirming a deletion removes the lead, its replies, its relay replies and every cached plaintext; the log keeps only request ID and dates. |
| 9 | Campaign matching is local and deterministic | The portal produces DSL v1 data only, validated by the upstream decoder port. Never code or scripts. |
| 10 | Consent is purpose- and payload-bound | A lead allows exactly one reply thread for its purpose. The portal must not reuse a mailbox for unrelated marketing or after a deletion request. |
| 13 | Credentials outside models | Private keys stay in the browser's encrypted key store; relay tokens stay server-side; nothing secret in source, logs or tests. |

## 2. Key handling

- **Generation:** in the browser (WebCrypto random source, `@noble/curves`).
- **At rest:** wrapped with AES-256-GCM under a key derived from the inbox passphrase (PBKDF2-SHA256, 600,000 iterations; Argon2id preferred if a vetted WASM build is approved). The wrapped bundle is stored by the portal API so every team device can unlock; it is useless without the passphrase. Nothing secret is kept in browser storage.
- **Locking:** keys are unwrapped into memory only while unlocked, and checked against the published public keys; auto-lock after 15 minutes idle and on sign-out.
- **Per-person passkey unlock (B10):** each person has their own X25519 access key, wrapped in the browser under a key derived (HKDF-SHA256) from their passkey's WebAuthn PRF output. The Owner's unlocked browser seals the inbox keys to it with HPKE (a "grant"). The API stores only public keys, wrapped blobs and sealed grants; it never receives a PRF output, an access private key or an inbox private key, and refuses request bodies that carry PRF results. Revoking a grant stops future unlocks but can't erase keys a device already unlocked: after removing someone who may have kept a copy, use "Replace inbox key".
- **Shared passphrase (fallback):** still works for browsers without PRF, development sign-in and recovery. Everyone who uses it shares the same passphrase, given by the Owner out of band.
- **Recovery kit:** an encrypted export file the owner must save at setup. Losing it and every device means leads already sealed to the old key can't be opened.
- **Rotation:** creates new key pairs and a new catalog entry request. The old version is kept, still wrapped, and carried in grants and the passphrase bundle, so leads sealed to it during the overlap still open; it is retired (wrapped copy deleted) 30 days after the catalog with the new key ships, or earlier by the Owner.
- **Restore:** the recovery file can be restored into the API (Owner; a recent sign-in if keys exist) only with proof that the browser opened it: a signature with the receipt key and a secret sealed to the lead key.
- **Development keys** (the dev OX catalog key, test partner keys) live outside the repository and are never committed. `.gitignore` covers `*.pem`, `*.key`, `keys/`.

## 3. Server and relay

- Portal API stores ciphertext, digests, statuses, account and team data. It must reject any request body that contains a field named like a private key or plaintext summary (defence in depth, tested).
- Passkey (WebAuthn) sign-in; sessions in HttpOnly, Secure, SameSite=Strict cookies; CSRF protection on state-changing calls.
- Strict CSP: `default-src 'self'`, no inline scripts, `connect-src` limited to the portal API.
- Relay: deletes on fetch and after 30 days; no IP logging; per-IP rate limits held in memory only.
- The API fetches from the relay on its own (every 20 s by default) and stores ciphertext before acknowledging. `GET /api/updates` returns counts only; browser notifications show counts only.
- **Redemption codes:** the code is sent once with the offer and stored only as HMAC-SHA256 with a per-partner pepper (production: Azure Key Vault); the stored offer text has `{code}` in its place. Failed checks are limited per person and per business. A deletion request erases the link between codes and the customer's replies; anonymous counts remain. When a code is issued the browser may tell the API which campaign the lead named, for statistics (Q21).
- **Compliance log:** receipts, deletions, grants, key changes and setting changes, with actor `user`, `automatic` or `system`; IDs and times only, never content, mailbox IDs or digests.

## 4. GDPR and legal (Cyprus / EU)

From plan §7. **These are not legal advice. Verify with TechLink's legal counsel before any real use.**

- The merchant becomes a **data controller** for each lead; legal basis is the customer's consent (Art. 6(1)(a)), specific to each lead.
- OX operating the relay is likely a **processor**; a data processing agreement is needed.
- Erasure handling: deletion requests honoured "without undue delay", the portal uses a one-month placeholder (Art. 12(3), Art. 17). Counsel to confirm.
- "Regular customer" is derived from purchase behaviour; counsel to confirm whether it needs extra care.
- **Automatic erasure and receipts (B10 item 6):** on by default; deletion requests are applied by the first unlocked browser and logged as automatic. Counsel to confirm this meets Art. 12(3)/17 and accountability (Art. 5(2)), and how staff are reminded to delete copies made outside the portal.
- **Redemption records and statistics (B10 item 5):** counsel to confirm whether they are personal data (they link to a pseudonymous mailbox until a deletion request), the retention period, and the information customers need.
- The partner agreement must forbid re-identification, resale and cross-app tracking.

## 5. Dependency and licence policy

- Only permissive licences (MIT, BSD, Apache-2.0, ISC, public domain). **No GPL, LGPL or AGPL** (commercial distribution).
- Every dependency is pinned and listed in `DEPENDENCIES.md` with its licence; `npm audit` and a licence check run in the test script.
