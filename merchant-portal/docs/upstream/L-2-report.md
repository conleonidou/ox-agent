# L-2 implementation report: lead payload, deletion requests, signed catalog and sealing

Implemented on 1 November 2026 on `claude/l-2-lead-payload`, branched from `main` after the simplified UI (PR #24). It is slice L-2 of the approved [lead delivery plan](../lead-delivery-plan.md). **It adds no networking:** everything here prepares a delivery that only L-4 could send, after a Privacy Gate `ALLOW`, and the gate still enables no protocol in any build.

## Implemented

### `lead.v1` and `deletion.v1` payloads (`mobile/src/core/leads/payload.ts`)

**`lead.v1`** contains exactly what plan section 4 lists:
- partner ID;
- campaign ID, or null;
- the reviewed summary;
- a pseudonymous `replyTo` mailbox ID;
- `createdAt`, in whole seconds UTC.

It has no amounts, dates of purchases, counts, identity or device ID.

**`deletion.v1`** (plan 5.6) names the partner, the digest of the lead to delete and the same mailbox ID.

**Canonical JSON** is the RFC 8785 subset these payloads need:
- keys sorted by UTF-16 code units;
- no whitespace;
- standard string escaping;
- numbers refused, so no float formatting can differ between the phone and a partner.

**`payloadDigest`** is SHA-256 over those exact bytes. The gate and the consent receipt bind to it, and it is also what gets sealed.

**Mailbox IDs** are base64url over 16 to 48 fresh random bytes. A new one is made per subscription, so two partners cannot link one person's leads.

**`deliveryRequest` and `deletionRequest`** build the gate requests. A deletion request is not marked user-initiated, because deletion also propagates from removed evidence.

### Privacy Gate: `DELETION_REQUEST`

**Added in the same order to the Kotlin reference and TypeScript:**
- purpose `DATA_DELETION`;
- payload class `DELETION_REQUEST`;
- protocol `DELETION_REQUEST_V1` for `DATA_DELETION` → `MERCHANT` → `DELETION_REQUEST`;
- reasons `PRIOR_DELIVERY_REQUIRED` and `DELETION_OF_DELIVERED_DATA`.

**Rule:** a deletion request needs:
- a digest;
- the **`EXACT_DELIVERY` receipt of the lead it withdraws**, for the same destination class and campaign.

A local-preview receipt, or no receipt, gives `PRIOR_DELIVERY_REQUIRED`.

**No fresh consent or tap is needed, and a withdrawn receipt still counts.** Withdrawing, and deletion propagating from removed evidence, must always be able to reach a recipient that received data.

**Golden parity:**
- the Kotlin `GoldenFixtureExport` covers the new combination with every digest and consent variant;
- `privacy-gate.json` was regenerated, and the TypeScript gate reproduces every case;
- the Kotlin test "consent for one purpose does not change other decisions" now excludes deletion requests, which are bound to the delivery receipt by design.

**Frozen Kotlin reference:** changing it is an exception to its "security and build fixes only" status. The approved plan names parity for this payload class explicitly, and it keeps the reference complete until Android is archived.

### Signed partner catalog (`mobile/src/core/leads/catalog.ts`)

**Format `catalog.v1`.** Each partner has:
- an ID and a display name;
- normalized merchant aliases;
- a purpose;
- an X25519 lead key (raw 32 bytes, base64);
- its allowed campaign IDs.

It is data only (guardrail 9).

**Rejected whole** if:
- a field is unknown or missing;
- an alias is not normalized;
- a key is not exactly 32 bytes;
- an ID is duplicated;
- there are more than 200 partners.

**Signature:** the release bundles `{ catalog, signature }`, where the signature is Ed25519 over the canonical JSON. `verifyCatalog` checks it against the **OX public key pinned in the app** before reading the format.

**Without a key or catalog:**
- `CATALOG_PUBLIC_KEY` (`mobile/src/platform/catalog.ts`) is null until the owner creates the key;
- the bundled `partner-catalog.signed.json` is `null`;
- so personal memory has no partners, as before. The sample keeps its fictional partner.

**Matching:** `partnersFor` matches a verified catalog partner to a place only through the place's normalized name. Recognising a merchant still never makes it a partner.

**Owner tool `scripts/partner_catalog.mjs`:**
- `keygen` writes the private key **outside the repository** (it refuses a path inside it, and won't overwrite) and prints the public key to pin;
- `sign` signs a catalog file into the bundled JSON.

It makes no network calls.

### Sealing (`ox-crypto`)

**`LeadSealer.swift`** is plain CryptoKit:
- **Ed25519 verification** for the catalog;
- **HPKE** (RFC 9180, base mode, X25519 + HKDF-SHA256 + ChaCha20-Poly1305) to the partner's catalog key;
- the info string is `OX lead.v1`, and the partner ID is authenticated as associated data, so a lead sealed for one partner cannot pass as another's.

HPKE needs iOS 17 or later. On iOS 16 the module throws rather than sending anything unsealed.

**Exposed to JavaScript** as `verifySignature` and `sealLead`. `platform/sealer.ts` seals the exact canonical bytes that were digested.

## Tests

- **`payload.test.ts`:**
  - the exact canonical bytes and their SHA-256;
  - key order not affecting the digest;
  - schema rejections, including amounts, a bad partner ID or mailbox, and an over-long summary;
  - mailbox ID format, and base64 matching the platform;
  - **through the gate:** delivery only with a fresh approval of the exact payload (an edited summary gives `CONSENT_MISMATCH`), never in production; deletion 30 days later with a withdrawn receipt is allowed, without a receipt it isn't.
- **`catalog.test.ts`:**
  - accepts exactly what was signed;
  - rejects a catalog changed after signing, another signing key, no pinned key, no catalog, and extra envelope fields;
  - correctly signed but malformed catalogs are rejected whole: wrong schema, an unnormalized alias, a short key, a field such as `script`, a duplicate partner.
- **`partner-catalog-script.test.ts`:** the owner script's keygen and signature verify with the app's code (no shared code), and keygen refuses a path inside the repository.
- **`partners.test.ts`:** matching by alias; no personal partners without a verified catalog; only the fictional partner in the sample.
- **Kotlin `PrivacyGateTest`:** the deletion rule, plus the regenerated golden fixture.
- **`modules/ox-crypto/checks/lead-sealer-check.swift`** (run with `swiftc` on a Mac):
  - the partner opens exactly the lead;
  - another partner ID, another key and a changed ciphertext are all rejected;
  - the signature verifies, and a changed catalog or a malformed key does not.

## Validation

- `cd mobile && npm run check`: 21 suites and 111 tests pass.
- `python3 scripts/check_mobile.py`, `check_repository.py` and `check_architecture.py` pass.
- `./gradlew :domain:privacy:test` passes, including the golden drift check.
- The Swift sealer check passes.
- The app builds and runs on the iPhone 18 Pro simulator with the extended `ox-crypto`.
- **Formatting:** the project's `spotlessCheck` cannot start its formatter on this Mac (`ktfmt` fails to initialise for every file in the project, not only these), so the changed Kotlin files were formatted with ktfmt 0.58 (kotlinlang style) directly. CI runs `spotlessCheck` as usual.
- **Not verified:** sealing on a real iPhone, and a partner opening a lead with its own tooling (that belongs to L-3).

## Next

- **L-3:** the relay service, in its own repository.
- **L-4:** `ox-transport`, the delivery states, and the delivery review screen that turns a subscription into a fresh `EXACT_DELIVERY` approval.
- **Owner:**
  - ~~run `node scripts/partner_catalog.mjs keygen` and pin the printed key~~ done on 1 November 2026 (`CATALOG_PUBLIC_KEY` in `mobile/src/platform/catalog.ts`);
  - sign the first real partner's catalog entry once D7 is settled.
- **Archive:** the campaign evaluation port is the last that needs the Kotlin reference; after it, Android can be archived.
