# PR-007 — Negative events and background recomputation

## Delivered

- `core/model`: NegativeEvent and severity, validated timestamps/cadence/confidence and supporting observation IDs.
- `domain/habits`: pure NegativeEventEngine and centralized tolerance policy. One stable fact per merchant escalates LOW → MEDIUM → HIGH alongside the existing relationship state. Return purchases and insufficient evidence clear the fact.
- `domain/lifegraph`: HabitRecomputation contract for one merchant, all merchants, pending work and observing negative facts.
- `core/database`: schema v2, explicit 1→2 migration, negative-event entity/DAO and transaction helpers. The v1 export is preserved. Provenance deletion cascades to negative facts.
- `data/relationships`: RoomHabitRecomputation reads and calculates from full event history, replaces relationship and negative fact, and removes the pending marker in one transaction. Event writes atomically enqueue affected merchants. Failed writes roll back all analysis changes and retain pending work.
- `data/observations`: optional post-delete scheduling callback; deletion and invalidation remain atomic.
- `app`: injected custom WorkerFactory, Configuration.Provider, immediate unique work after repository commits and a unique 24-hour battery-not-low periodic job. Startup drains pending work. Cancellation propagates; storage failures retry without personal-data logging.
- New NegativeEventEngineTest and HabitWorkerTest; expanded shared RepositoryContract and migrated SchemaContract. Updated dependencies, exported schema, root/module documentation and pre-implementation plan.

## Behavior and assumptions

An absence fact means an expected purchase was not observed. It never creates a purchase or an observation and does not increase event counts. The Coffee Lab history supports a seven-day cadence and HIGH severity after a 35-day gap, with all eight original observations retained as provenance.

The RFC does not prescribe the exact tolerance formula. This slice uses min(risk threshold, learned cadence + max(24 hours, 25% of cadence)); expectedAt is the tolerated due time. Severity reuses PR-006 state thresholds. Confidence remains a prototype heuristic rather than a calibrated probability. Android may defer periodic work; the daily interval is not an exact alarm.

Repository scheduling callbacks run after commit. If scheduling fails or the process dies in between, the durable pending marker survives and startup/periodic work recovers it. Per-merchant calculation holds the Room transaction to prevent a concurrent event/deletion from allowing stale analysis to overwrite newer evidence. Large-history performance remains a later optimization.

WorkManager contributes WAKE_LOCK, ACCESS_NETWORK_STATE, RECEIVE_BOOT_COMPLETED and FOREGROUND_SERVICE normal permissions and library components through manifest merging. No Internet or collection permission is requested, and backup remains disabled. No continuous service is started by this implementation.

## Validation

- Full verification passed: `./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest`.
- 109 host test executions, zero failures/errors/skips, including debug/release variants. Excludes the older standalone replayDemo result. New coverage: five negative-event tests, three worker tests per variant and three shared repository tests per variant.
- Emulator verification passed: `./gradlew :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :app:connectedDebugAndroidTest` — 24 tests (6 migration/schema, 17 repository, 1 app launch) on PersonalAgent_API_35 / Android 15.
- Reinstalled the debug APK after instrumentation and verified MainActivity as the top resumed activity. Android JobScheduler confirms HabitRecomputeWorker scheduled for approximately 24 hours later with batteryNotLow=true.
- Tests cover exact due/risk/lapse boundaries, sparse evidence, stable IDs, unchanged purchase counts, return, deletion, idempotent recomputation, late-write rollback, queue retention/retry, worker routing/retry/cancellation, daily constraints and explicit v1→v2 migration with retained records.
- The initial local run lacked the newly generated v2 schema in its already-merged test assets; rerunning after schema export passed. The v2 JSON is now included for clean builds. Existing queue assertions were updated for event-triggered queue entries; the deletion rollback test explicitly drains the prior event marker before forcing its queue failure.

Logs: `/tmp/pr007-full.log`, `/tmp/pr007-device.log`. Host reports are under each module's `build/reports/tests`; connected reports are under `build/reports/androidTests/connected/debug`.

## Next slice

PR-008 provides the presentation and deterministic fixture-to-UI integration. PR-007 adds no new screen. Notification integration remains gated on PR-001 through PR-008 working end to end. This is a local implementation slice; no GitHub pull request was published because the repository has no remote.
