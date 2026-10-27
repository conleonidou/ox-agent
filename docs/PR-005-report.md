# PR-005 — Merchant resolution

## Delivered

- `domain/merchantresolver`: deterministic normalizer, resolver interface/results, candidate feature scoring, configurable thresholds/margin, explicit user correction and bundled fictional catalog.
- Main JSON catalog: ten merchants and thirty aliases. Test JSON: 100 labeled descriptors with normalized variants, processor/terminal noise, branch aliases, typos and unknown merchants.
- Nine JVM resolver test methods: golden metrics, normalization, exact threshold boundaries, ties/near-ties, correction/reassignment, invalid evidence, parser handoff, catalog ordering/read-only behavior and ten recurring-merchant correction scenarios.
- Merchant repository interface/model: atomic MerchantCatalog snapshot and explicit confirmAlias operation.
- Room DAO/transaction/repository and in-memory fake: atomic snapshot, versioned confirmation/reassignment, idempotence and userConfirmed flag updates. Ordinary addAlias retains conflict rejection.
- Shared host/device Room test: correction persistence across reopen, forced SQL failure rollback, reassignment and missing-target rejection.
- Settings remain unchanged; dependencies added to the existing resolver module. CI now includes the merchant correction device test. Root/module README and pre-implementation plan updated.

## Decisions and limits

RFC section 44 weights and thresholds are preserved. Unconfirmed exact aliases without contextual evidence remain tentative at 0.70. Explicit user choice is a separately explained override, not a fabricated weighted score. Added a conservative 0.05 runner-up margin because the RFC does not specify tie handling. Optional location/history remain caller-supplied evidence; no device collection is added.

Catalog loading has no database side effects. Historical event reassignment/recomputation and correction UI are deferred until those pipelines exist. No notification listener, LLM, network, habit engine or new screen. No schema change/migration. See the module README for the supported normalization contract and score semantics.

## Validation

Passed:

- `./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :data:merchants:assembleDebugAndroidTest` — successful. 81 host test executions, zero failures/errors/skips; includes debug/release variants. Existing unchanged tasks were reused where appropriate.
- `./gradlew :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest` — all 21 device tests passed on PersonalAgent_API_35 (Android 15), zero failures/errors/skips.
- Golden metrics: top-1 90/90 labeled in-catalog cases; automatic precision 80/80; unresolved 20/100. All ten explicit recurring-descriptor corrections influenced subsequent resolution. Synthetic fixture metrics only, not measured pilot accuracy.
- Formatting, architecture/privacy checks and lint passed. Debug and unsigned release builds succeeded. Schema entities/version remain unchanged.
- Initial focused compilation caught a cross-module Kotlin nullable-property smart-cast restriction; corrected by using local normalized category values. No tests or assertions were weakened.

Logs: `/tmp/pr005-focused.log`, `/tmp/pr005-full.log`, `/tmp/pr005-device.log`. Resolver report: `domain/merchantresolver/build/reports/tests/test/index.html`. Device correction report: `data/merchants/build/reports/androidTests/connected/debug/index.html`.

## Next slice

PR-006: deterministic relationship features and habit state machine. PR-005 remains a local slice; no Git remote is configured and no pull request was published.
