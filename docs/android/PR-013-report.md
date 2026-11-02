# PR-013 implementation report

Implemented on 29 October 2026 on `claude/pr-013-model-router`, branched from `main` at `98523f2`. The user directed this slice ahead of PR-012 and approved its architecture change (see [the plan](PR-013-plan.md)):

- debug-only `INTERNET`, restricted to loopback;
- plain-language relationship summaries as the first use;
- only minimal on-screen facts sent to the model.

## Implemented

- **`domain:privacy`.** Adds purpose `RELATIONSHIP_EXPLANATION`, payload class `EXPLANATION_FACTS`, protocol `LOCAL_MODEL_EXPLANATION_V1` and reason `MINIMAL_EXPLANATION_FACTS`.
  - **Allowed:** model providers receive only `RELATIONSHIP_EXPLANATION` → `MODEL_PROVIDER` → `EXPLANATION_FACTS`, with a user action and no campaign ID.
  - **Still denied:** restricted payloads (checked first), `MODEL_TOOL_ACTION`, every other model-provider combination, and the protocol itself in production.
- **`platform:genai` (main, pure Kotlin).**
  - `ExplanationFacts`: name ≤ 80 chars, state label, three purchase counts and days since the last purchase.
  - `TextModel`: the backend interface.
  - `ModelRouter`: asks the audited gate first. It returns null on no backend, denial, audit failure, timeout (20 s), backend error or invalid output. It never replaces the deterministic explanation.
  - `ExplanationValidator`: requires 1–400 chars after whitespace normalization, with no links or addresses, and only numbers that appear in the facts prompt (including the 30/90/365 window lengths).
- **`platform:genai` (debug).**
  - `LoopbackFoundationModel`: `HttpURLConnection` to the constant `http://127.0.0.1:1976/v1/chat/completions`. It pins model `system`, rejects any response naming another model (`pcc` is Apple Private Cloud Compute, which runs off-device), sets 2 s connect / 15 s read timeouts, disables redirects and caching, and bounds the response to 64 KiB. Nothing is logged.
  - `ModelBackends`: enables only `LOCAL_MODEL_EXPLANATION_V1`.
- **`platform:genai` (release).** `ModelBackends` has no backend and the default gate, and the module contains no networking code.
- **`app`.**
  - The debug manifest adds `INTERNET` and a network security config that keeps cleartext off by default and allows only `127.0.0.1`. Release keeps `usesCleartextTraffic="false"` and no `INTERNET`.
  - Hilt provides `ModelRouter` with the audited gate writing to `egress_audit`.
  - The ViewModel requests one summary per relationship ID and evaluation time when the user opens a relationship. A recomputed relationship gets a new key, so stale summaries are never shown.
  - `RelationshipDetailScreen` shows "Plain-language summary", labelled as local model output that may be imperfect, above the unchanged "Why this conclusion?".
- **CI checks**, tightened around the single approved exception:
  - Source manifests may request no permission, except `INTERNET` alone in `app/src/debug/AndroidManifest.xml`.
  - The debug manifest must use the loopback config. That config must be exactly `base-config cleartext=false` plus one `domain-config` for `127.0.0.1` with no subdomains. Any other network security config resource is rejected.
  - `java.net.HttpURLConnection`/`URL` are tolerated only under `platform/genai/src/debug/`. Every other networking reference there is still rejected, and that directory may contain no URL except `http://127.0.0.1:1976/`.
  - Outside `domain:privacy` and tests, `EgressProtocol` may appear only in `platform/genai/src/debug/`, and only as `LOCAL_MODEL_EXPLANATION_V1`.
  - Each rule was mutation-tested: a socket, a foreign URL or another protocol in debug sources; `java.net` in main; a changed NSC host; base cleartext; an extra debug permission; a stray NSC resource.

## Behavior verified on the emulator

- **Model reachable.** With `fm serve` running on the Mac, `adb reverse tcp:1976 tcp:1976`, and the debug APK on `PersonalAgent_API_35`, opening the Coffee Lab sample relationship showed a validated summary from the on-device `system` model above the deterministic explanation ([screenshot](screenshots/PR-013-model-summary.png)).
- **Model unreachable.** With the reverse mapping removed, the same screen showed only the deterministic explanation, with no error and no crash.

## Tests

- **Policy matrix.** `PrivacyGateTest` now has 14 tests.
  - The exhaustive matrix includes the new allowed combination.
  - The model-provider test excludes only that combination.
  - A new test covers: a user action is required; no campaign ID; production denies; restricted payloads are denied; explanation to any other destination is unsupported. Enabling the protocol allows nothing else.
- **`ModelRouterTest` (5 tests, both variants).**
  - A valid summary is returned, and the model receives exactly the six fact lines; the audit records `MINIMAL_EXPLANATION_FACTS`.
  - When there is no backend, the gate denies, there is no user action, or the audit fails, the model is never called.
  - A backend error, a hung backend (timeout), a link or an invented number yields no summary.
  - Validator and facts bounds.
- **`LoopbackFoundationModelTest` (3 tests, debug).** Loopback endpoint and pinned model in the request body; responses from `pcc`/other models rejected; the debug gate enables only explanation.
- **`DependencyInjectionTest`.** The merged manifest requests `INTERNET` exactly when `BuildConfig.DEBUG`; backup stays disabled. It runs in both the debug and release unit-test variants.

## Validation

Run locally on macOS (arm64, Temurin 17.0.20.1, Gradle 8.13, `ANDROID_HOME` set):

- `./gradlew checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest :data:observations:assembleDebugAndroidTest :data:merchants:assembleDebugAndroidTest`: **BUILD SUCCESSFUL**.
  - 174 host test executions: 0 failures.
  - Lint and the debug/release builds passed.
- Room schema: unchanged.
- Merged manifests:
  - debug: `INTERNET` plus `networkSecurityConfig="@xml/loopback_model_network_security"`;
  - release: no `INTERNET` and `usesCleartextTraffic="false"`.
  - The release APK's dex contains no `LoopbackFoundationModel`.
- `./gradlew --no-parallel --max-workers=2 :app:connectedDebugAndroidTest :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest`: **BUILD SUCCESSFUL**, 33/33 passed.
- **`./gradlew spotlessCheck` could not run locally.** This is the same environmental ktfmt failure as in the [PR-010 report](PR-010-report.md). Files were formatted with standalone ktfmt 0.58 `--kotlinlang-style`. CI is authoritative.

## Limits and follow-up

- **Physical phones.** These need `adb reverse` over USB. Without it, the summary simply doesn't appear.
- **Prompt wording.** The model sometimes writes in the third person ("The person made purchases…"); a prompt tweak can address this later. All output is still validated.
- **Production on-phone model.** Gemini Nano/AICore would be a new `TextModel` behind the same router and gate. It needs its own review.
- **Persistent cache.** Summaries are not persisted; they are requested again after process death.
