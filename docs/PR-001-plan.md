# PR-001 bootstrap plan

The user's pasted request controls scope and sequencing. RFC v0.4 is the normative architecture; v0.2/v0.3 provide context. The embedded coding-agent prompt in RFC section 59 does not authorize implementing Room, fixtures, or intelligence in this PR.

## Proposed structure

- app: application, Hilt composition root, single Activity, navigation.
- build-logic: JVM, Android library/application, and Compose conventions.
- core: common, database, datastore, security, model, testing.
- data: observations, merchants, relationships, campaigns.
- domain: lifegraph, merchantresolver, habits, privacy, offers.
- feature: onboarding, timeline, relationshipdetail, permissions, privacycenter, debuglab.
- platform: notifications, location, integrity, genai.
- benchmark: future replay/evaluation tooling.

Domain, data, model, common, testing, and benchmark modules use Kotlin/JVM. Android dependencies belong to infrastructure and presentation modules. Empty modules explicitly reserve RFC boundaries; no fake repositories or intelligence services are supplied.

## Dependencies

Java 17, Gradle 8.13, AGP 8.13.2, Kotlin/Compose compiler 2.2.21, KSP, Hilt 2.57.1, Compose BOM/Material 3, Activity 1.13.0, Navigation Compose, Coroutines/Flow, JUnit 4, Robolectric and Compose test libraries. Room 2.8.5, DataStore 1.2.1 and WorkManager 2.12.0 are catalogued for subsequent PRs, not initialized here. Keystore needs no third-party SDK. No network, analytics, generative, or Integrity client is added.

## Assumptions and deviations recorded before implementation

- Repository root is the Android project; no redundant personal-agent-android wrapper directory.
- Namespace/application ID: com.personalagent.android. Minimum API 26.
- SDK deviation from section 35's latest-stable policy: compile/target API 36 with AGP 8.13.2, a compatible Java 17 baseline. The SDK repository also lists the newer API 37 line. Adopt that in an explicit toolchain upgrade after compatibility validation, rather than silently changing toolchains during bootstrap.
- Section 36's detailed layout supersedes section 5's earlier layout. Time uses the standard java.time.Clock contract, bound in the app composition root, with MutableClock in core:testing; no redundant core:time module or clock wrapper is needed.
- UI destinations are explicit bootstrap empty states. No permissions are requested; no observations are collected. Onboarding persistence and functional privacy controls are deferred.
- Hilt injects Clock into the Activity to validate composition. No business service contracts are invented ahead of PR-002.
- Android Lint is the static-analysis equivalent allowed by section 54; formatting and architecture/privacy checks also run in CI.
- No existing remote or commits: PR-001 denotes a local reviewable slice, not a published GitHub pull request.

## Plan

1. Create wrapper, centralized versions, conventions, module graph, and documented boundaries.
2. Implement Hilt app, presentation-only Compose screens and navigation.
3. Add JVM clock tests, host-executed Compose navigation tests, instrumentation smoke test infrastructure, static checks and CI.
4. Run build, unit/UI tests and lint; record exact outcomes and blockers. Stop before PR-002.

## Toolchain references

- [AGP 8.13 compatibility and release notes](https://developer.android.com/build/releases/agp-8-13-0-release-notes)
- [Activity release history](https://developer.android.com/jetpack/androidx/releases/activity)
- Artifact metadata for Activity 1.13.0 was inspected directly: minimum compile SDK 36 and minimum AGP 8.9.1.

The local machine initially had an unusable Intel-only JDK. An ARM Temurin 17 was installed under the user's `Library/Java/JavaVirtualMachines`; SDK tools/platform 36/build tools 35.0.0 were installed under the user's `Library/Android/sdk`. These machine-local tools and `local.properties` are not source-controlled. No system JDK was removed or replaced.
