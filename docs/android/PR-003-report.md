# PR-003 — Synthetic observation pipeline

## Delivered

- `benchmark/src/main/kotlin/com/personalagent/benchmark/SyntheticFixtures.kt`: versioned JSON loader, validated immutable scenario, structured candidate mapping and deterministic cutoff-based replay through ObservationRepository.
- `benchmark/src/main/resources/fixtures/coffee-lab-weekly.json`: eight Friday purchases, thirteen checkpoints, five quiet weeks, fixed 2026 timestamps and stable IDs.
- `benchmark/src/main/resources/fixtures/fictional-banks.json`: three fictional bank packages and ten fictional merchant descriptors.
- `benchmark/src/test/kotlin/com/personalagent/benchmark/FixtureReplayTest.kt`: eight JVM tests for weekly progression, fixed-clock determinism, cutoff boundaries, ordering, invalid fixtures, coverage/raw-text isolation, interrupted replay/retry/deletion, and conflicting payloads.
- `data/observations/src/sharedTest/.../FixtureStorageContract.kt` and host/device wrappers: Room prefix import, database reopen, idempotent full replay, exact timestamps and null raw-text columns.
- Updated benchmark/data-observations build files, version catalog, CI device test job, root README and benchmark usage documentation. Added PR-003 plan and this report.

## Architecture and assumptions

Replay remains a JVM infrastructure tool in the existing benchmark module. The release app does not depend on it. Only normalized transaction fields enter local storage; authored notification text stays in fixtures. Sources are marked SYNTHETIC. A separate injected clock controls receivedAt, while occurredAt is fixed by the JSON. Quiet checkpoints write no fictitious negative observations. Stable scenario/event IDs reuse the repository's duplicate/conflict/tombstone semantics.

The fixture fields are authored extraction oracles; no parser or merchant resolver is implied. Full RFC dataset sizes are staged with their assigned slices. The future habit engine must independently prove REGULAR/AT_RISK/LAPSED. A batch may commit a prefix before storage failure/cancellation; identical replay is safe to retry. See the pre-implementation plan for these decisions.

The only added library is kotlinx.serialization JSON 1.9.0, pinned for Kotlin 2.2 compatibility. No schema change or migration was needed.

## Validation

Passed:

- Full host command: `./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :data:observations:assembleDebugAndroidTest :benchmark:replayDemo` — successful. 64 host test executions (including Android debug/release variants), zero failures/errors/skips, plus one duplicate demo execution.
- Final affected checks after comment formatting and consistent data-class copy visibility: `./gradlew spotlessCheck checkArchitecture checkRepository :benchmark:test :benchmark:lint :benchmark:replayDemo :data:observations:testDebugUnitTest :data:observations:testReleaseUnitTest :data:observations:lint :data:observations:connectedDebugAndroidTest` — successful.
- One shared fixture persistence test passed on PersonalAgent_API_35 (Android 15), including reopen and replay. Existing storage suites also remain green on the host; their unchanged device suites were not rerun in this slice.
- Debug and unsigned release APKs built. Release ZIP inspection confirmed no bundled synthetic fixture resources.
- A final-check attempt initially failed on comment formatting; `spotlessApply` corrected it and the final check passed. No tests were weakened.

Local logs: `/tmp/pr003-host.log`, `/tmp/pr003-final.log`. New reports: `benchmark/build/reports/tests/test`, `benchmark/build/reports/tests/replayDemo`, and `data/observations/build/reports/androidTests/connected/debug`.

## Remaining scope

PR-004: deterministic transaction parser and parser golden fixtures. No real notifications until the full synthetic pipeline through PR-008 is validated. The emulator app still shows the onboarding/navigation shell; replay is available through the documented JVM task and automated Room tests. No Git remote or existing commits are configured, so this slice is local rather than a published pull request.
