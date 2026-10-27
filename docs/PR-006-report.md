# PR-006 — Relationship and habit engine

## Delivered

- `domain/habits`: injected-clock/zone pure evaluator, centralized HabitPolicy, relationship and explanatory analysis output.
- Features: 30/90/365-day counts, first/last seen, fractional recency, median positive interval, interval MAD/variance, dominant weekday, regularity and evidence confidence.
- Historical prefix reconstruction and NEW/OCCASIONAL/REGULAR/AT_RISK/LAPSED/DORMANT state calculation with guardrails and stable derived IDs/provenance. No stale state cache.
- Added DORMANT to the shared enum. Legacy RETURNED remains readable but is not emitted. Room stores state strings, so no schema change/migration is required.
- Twenty-four checked-in JSON timeline fixtures and nine JVM tests, including the original thirteen-checkpoint Coffee Lab replay, exact time boundaries, sparse/irregular histories, duplicates, same-time events, source filtering, DST and robust outliers.
- Shared repository contract now persists computed LAPSED and DORMANT relationships, verifies stable replacement and checks provenance deletion invalidation. Existing CI already runs this shared host/device suite.
- Updated build dependencies, root/module documentation and pre-implementation plan.

## Assumptions and limits

Section 45 takes precedence over earlier illustrative thresholds. Regularity/confidence formulas and guardrail values were unspecified and are documented in the pre-implementation plan and module README. They are configurable prototype heuristics. Cadence is learned from the latest qualifying historical prefix; full-history features remain separately inspectable. Confidence decay is not invented; DORMANT uses elapsed time after the lapse threshold. Caller must supply complete canonical event history and avoid separate IDs for duplicate purchases.

Pure evaluation only: no notification integration, workers, negative-event facts, new UI, model or network. No historical relationship row is trusted over current observation-backed event evidence. PR-007 will add negative-event orchestration; PR-008 supplies the UI.

## Validation

Passed:

- `./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :data:relationships:assembleDebugAndroidTest` — successful. 92 host test executions, zero failures/errors/skips; includes debug/release variants and nine habit-engine test methods. Gradle reused unchanged tasks where appropriate.
- `./gradlew :data:relationships:connectedDebugAndroidTest` — all 14 relationship/storage tests passed on PersonalAgent_API_35 (Android 15), including computed LAPSED/DORMANT persistence and provenance deletion invalidation.
- All 24 golden timelines and all thirteen original Coffee Lab checkpoints passed. At the final checkpoint, the historical relationship is REGULAR, state LAPSED, eight observations support it, median cadence is seven days and the last purchase was 35 days ago.
- Formatting, architecture/privacy checks and lint passed. Debug and unsigned release APK builds succeeded.
- Initial full compilation exposed a missing `kotlinx.coroutines.test.runTest` import in the new shared storage test. Added the import and reran the full checks; no test assertions were weakened.

Logs: `/tmp/pr006-focused.log`, `/tmp/pr006-full.log`, `/tmp/pr006-device.log`. Habit report: `domain/habits/build/reports/tests/test/index.html`. Device report: `data/relationships/build/reports/androidTests/connected/debug/index.html`.

This remains a local slice; no pull request is published because no Git remote is configured.
