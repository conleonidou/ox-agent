# PR-001 implementation report

PR-001 is implemented locally. PR-002 has not started. No GitHub PR was created because this repository has no configured remote.

## Files created and architecture

The project contains 27 modules matching RFC v0.4 section 36, plus the included build-logic build. The version catalog and convention plugins centralize Kotlin/JVM 17, Android, Compose, test and lint configuration. Domain modules are plain JVM libraries with explicit API mode; Android infrastructure and features use separate Android library modules.

The Hilt application and single Activity host a Material 3 Compose navigation shell. Onboarding, permissions, timeline, relationship detail and privacy center have clearly labelled bootstrap content. Feature screens accept callbacks, not NavController or repositories. DebugLab is a debug-only dependency. No fabricated merchant data is displayed.

Hilt provides a UTC java.time.Clock. core:testing provides a controllable clock for future timeline fixtures. The source manifest has no permissions; merged-manifest tests verify no INTERNET permission and disabled backup. Cloud backup and device transfer exclusion rules cover application storage. No notification listener, database, model, network client, analytics or business logic has been implemented.

## Verification

Executed successfully with ARM Temurin Java 17:

```sh
./gradlew spotlessApply checkArchitecture checkRepository test lint assembleDebug :app:assembleDebugAndroidTest :app:assembleRelease
```

Gradle result: **BUILD SUCCESSFUL**, 1,438 actionable tasks, 308 executed and 1,130 up-to-date on the final full pass. Existing passing clock tests were reused by Gradle; changed app tests executed again.

| Suite | Variant | Tests | Result |
| --- | --- | ---: | --- |
| AppShellTest | testDebugUnitTest | 2 | Passed |
| DependencyInjectionTest | testDebugUnitTest | 2 | Passed |
| AppShellTest | testReleaseUnitTest | 2 | Passed |
| DependencyInjectionTest | testReleaseUnitTest | 2 | Passed |
| MutableClockTest | test | 2 | Passed |

Total: 10 test executions, six distinct test methods, zero failures, zero errors, zero skipped tests. Coverage includes controllable time/zone behavior, permission-free navigation, duplicate Back-stack prevention, real Hilt injection, and merged-manifest privacy settings. Robolectric runs against API 35 with Java 17.

Final non-mutating verification also passed: `./gradlew spotlessCheck checkArchitecture checkRepository` (BUILD SUCCESSFUL).

Android and standalone JVM lint passed. Dependency/toolchain freshness findings remain informational (`GradleDependency`, `AndroidGradlePluginVersion`, `NewerVersionAvailable`) because dependency upgrades require separate review. Other lint warnings are errors; no suppression baseline hides code findings. ktfmt, architecture checks, and a small common-secret/egress-import scan are configured in CI. The secret scan is a bootstrap check, not a complete secret-detection or data-loss-prevention system.

The device smoke test APK compiled successfully, but connected instrumentation was **not executed locally**: no emulator/device was connected. A separate CI emulator job runs it. GitHub Actions has not been executed from this local repository. Physical-device behavior and an API 26/36 device matrix remain unverified.

Build-tool notes: the pre-existing Intel JDK remains installed and produces an auto-detection warning, while the new ARM JDK runs the build. AndroidX's prebuilt graphics library was packaged without stripping symbols. Neither warning caused a build/test failure. Earlier bootstrap failures (missing icon and version-freshness severity) were resolved; the navigation regression test checks navigation history directly rather than assuming a launcher Activity finishes on Back.

## Build outputs

- `app/build/outputs/apk/debug/app-debug.apk`: installable debug APK.
- `app/build/outputs/apk/release/app-release-unsigned.apk`: unsigned release APK; no release credentials were introduced.
- `app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk`: instrumentation smoke test APK.
- `app/build/reports/tests/`: debug and release test reports.
- `app/build/reports/lint-results-debug.html`: application lint report.
- `core/testing/build/reports/tests/test/index.html`: clock test report.

Generated build outputs and machine-local SDK configuration are ignored by Git.

## Assumptions and documented deviation

The [pre-implementation plan](PR-001-plan.md) records the proposed tree, dependencies, scope decisions and deviation before code was written. Application ID is `com.personalagent.android`, minimum API is 26, and compile/target API is 36. Using API 36 instead of the newest available API 37 line is an explicit toolchain-baseline deviation; revisit it in a dependency/toolchain upgrade. Room 2.8.5, DataStore 1.2.1 and WorkManager 2.12.0 are pinned but intentionally unused until their implementation slices. No on-device model is required or installed.

Empty modules reserve RFC boundaries and are documented as scaffolding. Onboarding is not persisted, privacy reset/correction controls are not implemented, relationship detail has no populated merchant to open, and DebugLab replay is deferred. Domain service contracts are not fabricated ahead of PR-002.

## Remaining work for PR-002

- Define immutable domain types and repository interfaces before persistence adapters.
- Implement Room schema v1, DAOs, mappings and repositories for observations, canonical merchants, aliases, relationships, features and provenance.
- Preserve the normative separation of observations, inferred events/aggregates and provenance; explicitly reconcile section 6 payload storage with section 39's normative schema.
- Export and commit schemas; add in-memory test database and migration strategy/tests without destructive fallback.
- Define deletion/invalidation and recomputation boundaries, encryption for retained raw payloads, and transaction/duplicate handling.
- Follow the user's sequence: fixture ingestion is PR-003; real notifications remain blocked until PR-001–PR-008 have the working deterministic end-to-end pipeline.

## Complete source file inventory

90 new repository files (excluding ignored generated output and local tool installations):

- `.editorconfig`
- `.github/workflows/android.yml`
- `.gitignore`
- `README.md`
- `app/build.gradle.kts`
- `app/src/androidTest/kotlin/com/personalagent/android/AppLaunchTest.kt`
- `app/src/main/AndroidManifest.xml`
- `app/src/main/kotlin/com/personalagent/android/MainActivity.kt`
- `app/src/main/kotlin/com/personalagent/android/PersonalAgentApp.kt`
- `app/src/main/kotlin/com/personalagent/android/PersonalAgentApplication.kt`
- `app/src/main/kotlin/com/personalagent/android/di/RuntimeModule.kt`
- `app/src/main/res/drawable/ic_agent.xml`
- `app/src/main/res/values/strings.xml`
- `app/src/main/res/values/styles.xml`
- `app/src/main/res/xml/data_extraction_rules.xml`
- `app/src/test/kotlin/com/personalagent/android/AppShellTest.kt`
- `app/src/test/kotlin/com/personalagent/android/DependencyInjectionTest.kt`
- `benchmark/README.md`
- `benchmark/build.gradle.kts`
- `build-logic/build.gradle.kts`
- `build-logic/settings.gradle.kts`
- `build-logic/src/main/kotlin/personalagent.android.application.gradle.kts`
- `build-logic/src/main/kotlin/personalagent.android.library.gradle.kts`
- `build-logic/src/main/kotlin/personalagent.compose.application.gradle.kts`
- `build-logic/src/main/kotlin/personalagent.compose.library.gradle.kts`
- `build-logic/src/main/kotlin/personalagent.jvm.gradle.kts`
- `build.gradle.kts`
- `core/common/README.md`
- `core/common/build.gradle.kts`
- `core/database/README.md`
- `core/database/build.gradle.kts`
- `core/datastore/README.md`
- `core/datastore/build.gradle.kts`
- `core/model/README.md`
- `core/model/build.gradle.kts`
- `core/security/README.md`
- `core/security/build.gradle.kts`
- `core/testing/README.md`
- `core/testing/build.gradle.kts`
- `core/testing/src/main/kotlin/com/personalagent/core/testing/MutableClock.kt`
- `core/testing/src/test/kotlin/com/personalagent/core/testing/MutableClockTest.kt`
- `data/campaigns/README.md`
- `data/campaigns/build.gradle.kts`
- `data/merchants/README.md`
- `data/merchants/build.gradle.kts`
- `data/observations/README.md`
- `data/observations/build.gradle.kts`
- `data/relationships/README.md`
- `data/relationships/build.gradle.kts`
- `docs/android/PR-001-plan.md`
- `docs/android/PR-001-report.md`
- `domain/habits/README.md`
- `domain/habits/build.gradle.kts`
- `domain/lifegraph/README.md`
- `domain/lifegraph/build.gradle.kts`
- `domain/merchantresolver/README.md`
- `domain/merchantresolver/build.gradle.kts`
- `domain/offers/README.md`
- `domain/offers/build.gradle.kts`
- `domain/privacy/README.md`
- `domain/privacy/build.gradle.kts`
- `feature/debuglab/build.gradle.kts`
- `feature/debuglab/src/main/kotlin/com/personalagent/feature/debuglab/DebugLabScreen.kt`
- `feature/onboarding/build.gradle.kts`
- `feature/onboarding/src/main/kotlin/com/personalagent/feature/onboarding/OnboardingScreen.kt`
- `feature/permissions/build.gradle.kts`
- `feature/permissions/src/main/kotlin/com/personalagent/feature/permissions/PermissionsScreen.kt`
- `feature/privacycenter/build.gradle.kts`
- `feature/privacycenter/src/main/kotlin/com/personalagent/feature/privacycenter/PrivacyCenterScreen.kt`
- `feature/relationshipdetail/build.gradle.kts`
- `feature/relationshipdetail/src/main/kotlin/com/personalagent/feature/relationshipdetail/RelationshipDetailScreen.kt`
- `feature/timeline/build.gradle.kts`
- `feature/timeline/src/main/kotlin/com/personalagent/feature/timeline/TimelineScreen.kt`
- `gradle.properties`
- `gradle/libs.versions.toml`
- `gradle/wrapper/gradle-wrapper.jar`
- `gradle/wrapper/gradle-wrapper.properties`
- `gradlew`
- `gradlew.bat`
- `platform/genai/README.md`
- `platform/genai/build.gradle.kts`
- `platform/integrity/README.md`
- `platform/integrity/build.gradle.kts`
- `platform/location/README.md`
- `platform/location/build.gradle.kts`
- `platform/notifications/README.md`
- `platform/notifications/build.gradle.kts`
- `scripts/check_architecture.py`
- `scripts/check_repository.py`
- `settings.gradle.kts`
