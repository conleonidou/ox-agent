# PR-010 implementation report

Implemented on 29 October 2026 on `claude/pr-010-privacy-gate`, branched from `main` at `58604b8` (after PR #2 merged). This slice adds the general typed Privacy Gate and a payload-free egress audit. It adds no networking: there is no `INTERNET` permission, no HTTP client, no transport and no remote protocol enabled in production.

## Implemented

- **Domain contract (`domain:privacy`, pure JVM).** Adds `EgressPurpose`, `DestinationClass`, `PayloadClass`, `EgressProtocol`, `EgressReason`, `ConsentScope`, `EgressConsent`, `EgressRequest`, the sealed `EgressDecision` (`Allow` / `AskUser` / `Deny`) and the `PrivacyGate` interface. Reason codes are a typed enum persisted by name; nothing in the policy is stringly typed.
- **`DeterministicPrivacyGate`.** Evaluates the policy matrix in a fixed order (see `domain/privacy/README.md` at tag `android-mvp-final`). Restricted payloads are checked first, so no protocol, consent, user action or campaign match can approve them for a remote destination.
- **Untrusted proposals.** `evaluateProposal` maps string proposals to enums by exact name and denies anything unknown (`UNKNOWN_PURPOSE` / `UNKNOWN_DESTINATION` / `UNKNOWN_PAYLOAD`). A proposal cannot set `userInitiated` or attach consent.
- **Audit.** `EgressAuditLog` (domain) and `RoomEgressAuditLog` (`data:campaigns`) write to the existing `egress_audit` table, so the Room schema stays at v3. `AuditedPrivacyGate` records every decision and returns `Deny(AUDIT_UNAVAILABLE)` if the write fails.
- **Lead preview integration.** `RoomLeadConsentRepository` now gets its local-preview decision from the audited gate inside the consent transaction. `LeadPrivacyGate.permitsDelivery()`, which always returned false, is removed: its only caller was a test. Delivery is now answered by the general gate, and a stored receipt projects to `ConsentScope.LOCAL_PREVIEW`, which the gate never accepts for delivery. Hash binding, encryption, edit scrubbing, withdrawal and integrity checks are unchanged.
- **CI checks.**
  - `checkArchitecture`: limits `domain:privacy` main sources to an import allowlist, and rejects `EgressProtocol` references in production sources outside `domain:privacy`.
  - `checkRepository`: also rejects fully qualified networking references, Ktor/gRPC/Volley/Apache HTTP/`android.net.http`/GMS analytics packages, networking/analytics artifacts in Gradle files and the version catalog, and non-test references to `android.permission.INTERNET`. Each new rule was mutation-tested against a probe file.

## Policy decisions

| Payload | `LOCAL_ONLY` (purpose `LOCAL_PREVIEW`) | Campaign service / merchant | Analytics | Model provider |
| --- | --- | --- | --- | --- |
| Raw notification, raw location history, Life Graph history, merchant relationship history, personal timeline, personal embeddings | Allow | **Deny** (`RESTRICTED_PAYLOAD_LOCAL_ONLY`) | **Deny** | **Deny** |
| Anonymous campaign result | Allow | Production: Deny (`PROTOCOL_NOT_ENABLED`). Protocol enabled: Allow for `CAMPAIGN_ELIGIBILITY` → campaign service with a campaign ID | Deny | Deny |
| Offer activation token | Allow | Production: Deny. Protocol enabled: Allow for `OFFER_ACTIVATION` with a campaign ID **and** a user action | Deny | Deny |
| Reviewed summary | Allow | Production: Deny. Protocol enabled: `MERCHANT_DELIVERY` → merchant asks the user when no consent is attached; allowed only with fresh, matching `EXACT_DELIVERY` consent | Deny | Deny |
| Privacy-safe metric | Allow | Deny | Production: Deny. Protocol enabled: Allow only without a campaign ID | Deny |

Rules that apply across the table:

- A local destination with any purpose other than `LOCAL_PREVIEW` is denied.
- Any purpose/destination/payload combination not in the table is denied (`UNSUPPORTED_COMBINATION`).
- In production, **AskUser never occurs** and only local preview is allowed.

Consent rules for reviewed-summary delivery:

- **Exact binding:** consent must match the request's purpose, destination, payload class, SHA-256 payload digest and campaign ID.
- **Freshness:** consent expires after at most 15 minutes. The constructor rejects a longer window. Stale or future-dated consent produces `AskUser(CONSENT_STALE)`.
- **Scope:** local-preview receipts are denied (`LOCAL_PREVIEW_CONSENT_NOT_DELIVERY`), and so are revoked receipts.
- **Isolation:** consent attached to a non-delivery request never changes its decision. This is tested across the full matrix.

## Audit contract

- **Columns written:** time, purpose, destination class, payload class, decision (`ALLOW` / `ASK_USER` / `DENY`), reason code and campaign ID.
- **Never written:** payload digests, consent receipt IDs, summaries or any other payload body. Leaving out digests and receipt IDs means an audit row cannot be joined back to a reviewed summary.
- **Duplicates:** each `record` call appends exactly one row with a fresh ID. The table rejects reused IDs, so an earlier decision is never overwritten. Through `AuditedPrivacyGate`, an ID collision becomes `AUDIT_UNAVAILABLE`.
- **Lead lifecycle rows:**
  - An opt-in records `LOCAL_PREVIEW / LOCAL_ONLY / REVIEWED_SUMMARY / ALLOW / LOCAL_ONLY_PROCESSING`.
  - A withdrawal records `… / DENY / CONSENT_WITHDRAWN`. This is a lifecycle record, not a gate evaluation.
  - Idempotent repeat opt-ins and withdrawals add no rows.
- **Legacy rows:** PR-009 rows (`LEAD_PREVIEW / PERSONAL / DENY / CONSENT_RECORDED_NO_DELIVERY`) stay as written. Nothing reads them, so no migration is needed.

## Tests

- `PrivacyGateTest` (13 tests):
  - Exhaustive purpose × destination × payload × campaign present/absent × `userInitiated` matrix against the production gate and against a test-only gate with every protocol enabled.
  - Restricted payloads denied for every remote destination and purpose, even with matching exact consent.
  - The named required cases.
  - Local-purpose mismatch, protocol-not-enabled, campaign/user-action constraints and invalid campaign IDs.
  - Model-provider denial.
  - Reviewed-summary delivery consent: none, exact, mismatched digest/campaign/destination/purpose/payload, stale, future, revoked, no user action, missing or invalid digest.
  - A local preview receipt denied for delivery.
  - Consent isolation, untrusted proposals and the freshness bound.
- `AuditedPrivacyGateTest` (3 tests): exactly one record per decision; an audit failure turns Allow and AskUser into Deny; cancellation is rethrown.
- `RoomEgressAuditLogTest` (3 tests, Robolectric): only metadata is persisted (every column is scanned for the digest and receipt ID); a duplicate ID is rejected without overwriting and fails closed through the gate; a storage failure denies and writes nothing.
- `LeadConsentTest` (3 tests, updated):
  - The exact audit rows for the opt-in/edit/withdraw lifecycle, with no summary or hash in any row.
  - A local receipt denied for delivery even with every protocol enabled.
  - Rollback on audit failure, which now surfaces as the gate's fail-closed denial.

## Assumptions and RFC refinements

- The RFC text is not in the repository. This slice follows `docs/android/PR-010-plan.md` and `docs/architecture-review-2026-10-29.md`, which derive from RFC v0.4.
- `PayloadClass` adds `PERSONAL_TIMELINE` and `PERSONAL_EMBEDDINGS` (restricted) to the plan's list, as the plan allows when tests are updated in the same PR.
- The plan's `reasonCode: String` is a typed `EgressReason` enum; the audit stores its name.
- The plan's `consentReceiptId: String?` became a typed `EgressConsent` projection plus `payloadDigest`, so the gate itself can check scope, binding, revocation and freshness instead of trusting an opaque ID.
- The plan's "ALLOW only for an explicitly supported protocol" is implemented as `EgressProtocol` entries that are disabled by default. Their semantics are proven only by test-only gates, and CI keeps production code from enabling them.

## Deliberately deferred

- Single-use enforcement of exact delivery consent. It needs stateful replay protection in a future broker/transport.
- A consent protocol and UI for exact delivery.
- Transport, partner catalog, campaign DSL (PR-011), ModelRouter, Play Integrity and an audit viewer in the privacy center.

## Validation

Run locally on macOS (arm64, Temurin 17.0.20.1, Gradle 8.13, Android SDK platform 36 / build tools 35.0.0, `ANDROID_HOME` set):

- `./gradlew checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest :data:observations:assembleDebugAndroidTest :data:merchants:assembleDebugAndroidTest`: **BUILD SUCCESSFUL**.
  - 160 host test executions: 0 failures, 0 errors, 0 skipped. This includes the 22 new or updated privacy/campaign tests.
  - Lint (warnings as errors) passed.
  - Debug and release APKs built.
- Room schema check (`git diff --exit-code -- core/database/schemas` plus a check for untracked schema files): no changes. Schema stays v3.
- Merged release manifest: no `android.permission.INTERNET`. The existing `DependencyInjectionTest` assertion also passes.
- `./gradlew --no-parallel --max-workers=2 :app:connectedDebugAndroidTest :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest` on the `PersonalAgent_API_35` emulator: **BUILD SUCCESSFUL**, 33 device tests passed (app 4 including the lead opt-in/withdraw journey, core:database 7, data:relationships 20, data:observations 1, data:merchants 1).
- **`./gradlew spotlessCheck` could not run locally.** On this machine, ktfmt's static initializer fails inside the Gradle process with `ExceptionInInitializerError` caused by an `InterruptedException` on Gradle's "included builds" thread. It fails identically on unmodified `main`, with and without `--no-parallel`/`--no-daemon`, and not because of the sandbox. Instead, every tracked Kotlin source was run through the standalone ktfmt 0.58 CLI with `--kotlinlang-style` (the same version and style Spotless is configured with): existing files were unchanged (which confirms parity), and the changed files were formatted. CI's `spotlessCheck` on Linux is the authoritative formatting check for this PR.
