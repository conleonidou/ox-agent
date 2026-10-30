# OX-Agent on Android MVP

PR-001 bootstraps the privacy-first Android MVP specified in RFC v0.4. It contains a navigable application shell and build/test infrastructure. PR-002 adds Room-backed observation, merchant, event and relationship repositories with provenance and deletion invalidation. PR-003 adds deterministic JSON fixture ingestion and replay in the JVM benchmark module. The personal-memory screen shows locally stored relationships, and debug builds offer a separate Coffee Lab sample; PR-009 adds an optional notification adapter for fictional debug sources and a reviewed merchant-lead preview. Real banking sources remain disabled pending validation. PR-006/007 compute relationships and missed expected purchases from stored merchant events.

## Build

Use JDK 17 and Android SDK platform 36 / build tools 35.0.0. Set ANDROID_HOME or put `sdk.dir=/absolute/path/to/sdk` in an ignored `local.properties` file. The wrapper downloads Gradle 8.13.

```sh
./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleDebugAndroidTest
# Optional connected emulator/device:
./gradlew :app:connectedDebugAndroidTest
```

The debug APK is `app/build/outputs/apk/debug/app-debug.apk`. Robolectric runs Compose navigation and Hilt injection tests on the host; the instrumentation smoke test also has a separate CI emulator job. No account or model is required.

## Architecture

See [the pre-implementation plan](docs/PR-001-plan.md) for the module tree, dependencies, assumptions and SDK deviation. `app` composes `feature:*`; domain modules are Kotlin/JVM. The three storage data modules use Android library packaging to consume Room; their source stays free of Android framework imports. Features receive immutable data and callbacks, never repositories or NavController. core:ui shares the theme and deterministic presentation helpers. Room infrastructure is implemented in `core:database`; platform:notifications implements the optional system-bound notification listener. `core:testing` supplies a controllable Clock, while the application injects a singleton UTC Clock through Hilt.

The source manifest requests no collection or Internet permissions, disables backup, and disallows cleartext traffic. WorkManager contributes normal scheduling permissions and components through manifest merging. No networking/analytics/model SDK is included. Android Lint runs with warnings as errors (dependency/toolchain update suggestions are informational because upgrades require a separate review), alongside ktfmt and architectural/privacy checks. No blanket lint suppression baseline is used.

PR-008 replaces timeline/detail placeholders with observation-backed relationships. Choose Continue → Continue without access → Explore Coffee Lab sample in a debug build to inspect the deterministic demonstration. The sample uses a separate app-private database, has an explicit fixed evaluation date and never populates personal memory. Release builds omit sample import code and fixture dependencies. Onboarding is not persisted yet.

## Next slice

PR-002 is implemented; see [storage plan](docs/PR-002-plan.md). PR-003 is implemented; see [fixture replay](benchmark/README.md) and [its plan](docs/PR-003-plan.md). PR-004 adds the [deterministic transaction parser](domain/transactions/README.md). PR-005 adds [merchant normalization, scoring and persisted corrections](domain/merchantresolver/README.md). PR-006 adds [relationship features and deterministic habit state](domain/habits/README.md). PR-007 adds [negative-event persistence and background recomputation](docs/PR-007-plan.md). PR-008 adds [explainable personal intelligence screens](docs/PR-008-plan.md) and a fixture-to-UI test. PR-009 implements [notification integration and local lead review](docs/PR-009-plan.md). PR-010 adds the [typed deny-by-default Privacy Gate](domain/privacy/README.md) and payload-free egress audit; no transport exists, and production enables no remote protocol. PR-011 adds a [typed deterministic campaign DSL and local evaluator](domain/offers/README.md); campaigns are data, evaluated on-device, and authorize nothing outbound. PR-013 adds an optional [ModelRouter](platform/genai/README.md): debug builds can add an advisory plain-language summary from Apple Foundation Models on the developer's Mac over loopback; release builds have no model and no networking. PR-014 adds an [in-app agent conversation](domain/agent/README.md): deterministic nudges, a weekly digest and grounded answers to your questions, one merchant per message, deleted with their evidence. PR-015 lets you [opt in to two-way SMS](platform/sms/README.md) with your own number: off by default, gated and audited, STOP to end; sideload only, since Google Play restricts SMS permissions. See [Cyprus source readiness](docs/PR-009-source-support.md) for live-source prerequisites. The section 39 ciphertext column is reserved but unused; the storage plan records how it takes precedence over section 6. Preserve normalized observations, canonical merchants/aliases, relationships/features and provenance separately. Implement encryption before storing raw personal payloads. Do not start notifications until the synthetic pipeline through UI passes its deterministic end-to-end test.

## Storage tests

```sh
./gradlew :core:model:test :core:testing:test :core:database:testDebugUnitTest :data:relationships:testDebugUnitTest
# With a connected emulator:
./gradlew :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest
```

The shared suites execute identical repository/schema contracts against host and device SQLite. See [migration policy](core/database/schemas/README.md). The in-memory repository fake lives in core:testing and requires no Android runtime. Raw notification text is not accepted by the repository API. Observation deletion scrubs source contents/timing, invalidates dependent records transactionally and queues affected merchants; PR-007 processes this queue and also recomputes daily to detect absence without new input.

In the Coffee Lab sample, scroll to Merchant matches → Review lead for Coffee Lab. Review or edit the summary, record a local opt-in, or withdraw it. This is a fictional partner demonstration; no merchant receives data, and these receipts cannot later be automatically sent.
