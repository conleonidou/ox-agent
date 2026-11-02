# PR-002 local Life Graph implementation

PR-002 is complete locally. PR-003 has not started. This repository still has no commits or configured remote, so no GitHub pull request was published and the existing PR-001 files remain intact in the working tree.

## Implemented architecture

- JVM domain models and repository interfaces for observations, merchants/aliases, merchant events and relationships. Domain validation covers confidence, temporal ranges, counts, intervals, money pairs and nonempty provenance without adding habit or matching logic.
- Room 2.8.5 database v1 with KSP-generated implementation and exported schema JSON. DAOs expose suspend writes and observable Flow reads. The ten tables are listed below.
- Room repository implementations in data:observations, data:merchants and data:relationships, bound through Hilt in the application composition root. These three data modules use Android library packaging to consume the Room AAR; their production Kotlin has no Android framework imports.
- A pure JVM in-memory repository implementation in core:testing, using atomic snapshots for later deterministic domain tests.
- Atomic transactions enforce provenance, reject missing/deleted source observations and conflicting derived IDs, prevent partial relationship/feature replacements, and invalidate derived records on observation deletion.
- Identical observation-ID retries are idempotent, including concurrent retries. A conflicting payload or replay of a tombstoned ID is rejected. Real notification content-hash deduplication remains the responsibility of later ingestion adapters.
- Deletion removes source contents and original timing, preserves only ID/deletion-time tombstone metadata, cascades through dependent events/relationships/features/provenance and persists affected merchants in pending_recomputations. A later engine will consume that queue; no recomputation is fabricated in this slice.
- No network permission, model provider, notification collector, raw-text ingestion API, campaign evaluation, or new user-facing intelligence UI was added.

## Schema and migration policy

- `observations`
- `merchants`
- `merchant_aliases`
- `derived_records`
- `merchant_events`
- `relationships`
- `relationship_features`
- `provenance_edges`
- `pending_recomputations`
- `egress_audit`

The [pre-implementation plan](PR-002-plan.md) records the physical schema decisions. The user's requirement to separate relationship features takes precedence over the RFC's example entity with inline feature columns. Relationship state/type and features are reconstructed into one domain object, with direct observation provenance for both. The derived-record registry supplies foreign-key integrity for polymorphic derived records.

Section 39's reserved nullable ciphertext column takes precedence over section 6's payload-table description. It stays null through repository APIs; encryption must be implemented before raw payload retention is enabled. Normalized fields are stored locally in app-private SQLite, with backup/transfer excluded. This is not a claim of whole-database encryption.

Instant values use fixed-width UTC text with nanosecond precision and supported years 0001–9999, so SQL ordering and round trips are deterministic. This representation and its range are tested.

Version 1 is the first schema. There is no invented migration from version zero and no destructive fallback. MigrationTestHelper builds the test database from the exported v1 JSON, validates its shape, and verifies production reopening/data preservation. Tests reject incompatible shapes and unsupported versions without erasing stored data. Future schema changes require a version bump, registered migration and preservation tests. CI rejects uncommitted/unexpected schema export changes. See the migration policy in `core/database/schemas/README.md` at tag `android-mvp-final`.

## Verification results

Final host/build command:

```sh
./gradlew spotlessApply checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest
```

**BUILD SUCCESSFUL.** Debug and unsigned release APKs were rebuilt. All three instrumentation APKs compile. Android/JVM lint, architecture/privacy checks and the bootstrap secret/egress scan pass. Existing dependency-freshness notices remain informational; no test or code warning was disabled to pass this slice.

Final device/format verification:

```sh
./gradlew spotlessCheck checkArchitecture checkRepository :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :app:connectedDebugAndroidTest
```

**BUILD SUCCESSFUL** on `PersonalAgent_API_35` (Android 15, ARM64). All assertions ran; no skipped tests.

Host test executions: **54 passed** (including debug and release variants). Final device test executions: **20 passed**.

| Suite | Host executions | API 35 device executions |
| --- | ---: | ---: |
| Domain validation | 3 | — |
| In-memory repositories | 3 | — |
| Controllable clock | 2 | — |
| Room schema/persistence | 12 (6 per variant) | 6 |
| Room repository contracts | 26 (13 per variant) | 13 |
| Existing app navigation/DI/privacy | 8 (4 per variant) | — |
| Existing app launch smoke | — | 1 |

Coverage includes ID conflicts, concurrent retries, exact timestamp ordering, Unicode/escaped payload mapping, alias ownership, foreign keys, multi-observation provenance, Flow updates, replacement cleanup, forced late SQL failures and full rollback, shared-observation deletion across merchants, deletion privacy, persisted recomputation queue, schema mismatch and unsupported-version preservation.

The same storage contracts also passed 17 earlier device tests on the existing API 37 emulator (before two additional reopen/schema tests were added). The existing Compose/Espresso app launch test fails on API 37 because its pinned test dependency reflects a removed InputManager.getInstance API. That is a test-tool compatibility limitation, not a passing API 37 UI claim. The unchanged smoke test passes on the configured API 35 CI baseline. An API 37 test-tool upgrade remains a separate dependency change.

Testing uses the installed Android testing-setup skill, retaining JUnit4, Robolectric and AndroidJUnitRunner. Database contracts instantiate fresh real Room databases directly; no mock SQLite or extra Hilt test application is needed. JaCoCo is enabled in modules with new host tests; no coverage percentage is claimed. The Android CLI skill was used to prepare emulators and consult Room documentation. A dedicated API 35 AVD was created; the existing API 37 AVD was preserved and stopped after testing. The API 35 emulator is left running.

## Artifacts and reports

- Debug APK: `app/build/outputs/apk/debug/app-debug.apk`
- Unsigned release APK: `app/build/outputs/apk/release/app-release-unsigned.apk`
- Host results: each tested module's `build/reports/tests/` directory.
- Device reports: `core/database/build/reports/androidTests/connected/debug/`, `data/relationships/build/reports/androidTests/connected/debug/`, and `app/build/reports/androidTests/connected/debug/`.
- Exported schema: `core/database/schemas/com.personalagent.core.database.PersonalAgentDatabase/1.json`.

## Remaining work

PR-003 adds reproducible synthetic fixture ingestion. Parser/resolver, feature calculation, habits/lapse detection, recomputation worker, populated relationship UI, corrections, retention policy and raw-payload encryption remain their later implementation slices. Nothing in this PR authorizes real notification integration before the synthetic end-to-end pipeline is validated. The visible app still presents the bootstrap shell because storage has no fixture-ingestion UI yet.

## New files in this slice

- `app/src/main/kotlin/com/personalagent/android/di/StorageModule.kt`
- `core/database/schemas/README.md`
- `core/database/schemas/com.personalagent.core.database.PersonalAgentDatabase/1.json`
- `core/database/src/androidTest/kotlin/com/personalagent/core/database/SchemaTest.kt`
- `core/database/src/main/kotlin/com/personalagent/core/database/Daos.kt`
- `core/database/src/main/kotlin/com/personalagent/core/database/Entities.kt`
- `core/database/src/main/kotlin/com/personalagent/core/database/GraphTransactions.kt`
- `core/database/src/main/kotlin/com/personalagent/core/database/PersonalAgentDatabase.kt`
- `core/database/src/main/kotlin/com/personalagent/core/database/StorageConverters.kt`
- `core/database/src/sharedTest/kotlin/com/personalagent/core/database/SchemaContract.kt`
- `core/database/src/test/kotlin/com/personalagent/core/database/SchemaTest.kt`
- `core/model/src/main/kotlin/com/personalagent/core/model/LifeGraph.kt`
- `core/model/src/test/kotlin/com/personalagent/core/model/LifeGraphValidationTest.kt`
- `core/testing/src/main/kotlin/com/personalagent/core/testing/InMemoryLifeGraph.kt`
- `core/testing/src/test/kotlin/com/personalagent/core/testing/InMemoryLifeGraphTest.kt`
- `data/merchants/src/main/kotlin/com/personalagent/data/merchants/RoomMerchantRepository.kt`
- `data/observations/src/main/kotlin/com/personalagent/data/observations/RoomObservationRepository.kt`
- `data/relationships/src/androidTest/kotlin/com/personalagent/data/relationships/RepositoryTest.kt`
- `data/relationships/src/main/kotlin/com/personalagent/data/relationships/RoomRelationshipRepositories.kt`
- `data/relationships/src/sharedTest/kotlin/com/personalagent/data/relationships/RepositoryContract.kt`
- `data/relationships/src/test/kotlin/com/personalagent/data/relationships/RepositoryTest.kt`
- `docs/android/PR-002-plan.md`
- `docs/android/PR-002-report.md`
- `domain/lifegraph/src/main/kotlin/com/personalagent/domain/lifegraph/Repositories.kt`

## Existing files updated

- `.github/workflows/android.yml`
- `README.md`
- `app/build.gradle.kts`
- `build.gradle.kts`
- `core/database/build.gradle.kts`
- `core/database/README.md`
- `core/model/build.gradle.kts`
- `core/model/README.md`
- `core/testing/build.gradle.kts`
- `data/observations/build.gradle.kts`
- `data/observations/README.md`
- `data/merchants/build.gradle.kts`
- `data/merchants/README.md`
- `data/relationships/build.gradle.kts`
- `data/relationships/README.md`
- `domain/lifegraph/build.gradle.kts`
- `domain/lifegraph/README.md`
- `gradle/libs.versions.toml`
- `scripts/check_architecture.py`
