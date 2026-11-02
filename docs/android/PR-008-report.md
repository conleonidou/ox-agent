# PR-008 — Personal intelligence UI

## Delivered

What My Agent Knows now displays local merchant relationships: name, historical type, current state, purchase count, last interaction, elapsed gap, usual interval, confidence and evaluation time. Selecting a merchant opens the explanation, negative-event expectation, derived features and chronological supporting observations with normalized purchase summaries, source packages and provenance IDs. No raw notification text is displayed.

The debug build offers Explore Coffee Lab sample. It runs the checked-in fictional notification fixture through the actual deterministic parser, merchant resolver, observation/event repositories and relationship/negative-event engine. Its separate app-private database and fixed evaluation clock keep it independent of personal memory and periodic background work. Reopening the sample does not duplicate purchases. Release builds omit the sample importer, fixture resources and its parser/resolver dependencies.

The result is Coffee Lab, historical Regular customer, current Lapsed, eight purchases in 90 days, seven-day cadence and a 35-day gap at 27 March 2026. The relationship confidence is 80% because event confidence is the lower of extraction confidence (98%) and deterministic merchant-match confidence (80%). It is labelled a heuristic; no fixture oracle is used to populate these values.

## Files and architecture

- `domain/lifegraph/Repositories.kt`: immutable IntelligenceEntry and observable IntelligenceRepository contract.
- `core/database/IntelligenceReader.kt`, `Daos.kt`: invalidation-driven transactional read of merchant, relationship/features, supporting events, active observations and negative fact. No schema change.
- `data/relationships/RoomIntelligenceRepository.kt`: platform-free mappings; shared storage tests verify deletion updates and prevent pending purchases from being mixed with an older conclusion.
- New `core/ui` module: native Compose theme, explicit UTC date/interval/confidence formatting and deterministic explanations that reuse engine thresholds. Presentation tests cover sparse histories and the exact lapse explanation.
- `feature/timeline` and `feature/relationshipdetail`: stateless bounded-width lazy screens, readable state labels, normalized evidence and loading/error/missing-data recovery.
- `app/IntelligenceViewModel.kt`, MainActivity, PersonalAgentApp and StorageModule: lifecycle-aware state collection, repository injection, navigation, retry and sample/personal selection.
- Variant-specific `app/src/debug/.../DemoController.kt` and release implementation: isolated sample import or unavailable sample respectively. Existing canonical fixture aliases and the explicit fictional CAFE context support merchant resolution; ambiguity fails closed.
- Shared debug IntelligenceJourneyContract and host/device wrappers: real fixture-to-UI test, detail navigation and repeat-import assertions. AppShellTest adds missing-relationship recovery coverage.
- Updated Gradle dependencies/settings, README/module documentation and onboarding/privacy copy. Pre-implementation decisions are in PR-008-plan.md.

## Validation

Passed:

- `./gradlew spotlessCheck checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest` — successful; 122 host test executions, zero failures/errors/skips, including debug/release variants (excluding the old standalone replayDemo artifact).
- `./gradlew :app:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest` — 21 device tests passed on PersonalAgent_API_35 / Android 15: 19 repository tests plus app launch and the complete Coffee Lab UI journey.
- The UI journey checks the Lapsed state, seven-day interval, 35-day recency, eight source records, an actual provenance ID, returning to personal memory, reopening the sample and unchanged eight-purchase count. It also reads persisted results to confirm 98% extraction confidence, 80% relationship confidence, full provenance and a 35-day negative-event gap.
- After copy/theme polish, targeted app host tests, formatting, lint and both APK builds were rerun successfully. No business logic changed in that polish.
- Manual emulator navigation: onboarding → permission-free continuation → sample → merchant detail → scroll to pattern/evidence. Checked normal and 150% font scale; content wraps and remains scrollable. Restored font scale to 1.0.
- Final debug APK reinstalled and MainActivity verified in the foreground. The emulator is left on the Coffee Lab sample overview showing Lapsed, eight purchases and a 35-day gap.
- Release APK inspection found no coffee-lab fixture or merchant-catalog resource. Existing merged-manifest tests confirm no Internet permission and backup disabled.

An early compile caught a public RelationshipAnalysis return type whose dependency was not exported by core:ui; its dependency is now API-visible. A system-process ANR interrupted initial emulator visual inspection. Cold-starting the emulator resolved it; all device tests subsequently passed. The initial sample container inherited Material's purple default; the final theme explicitly uses the planned blue palette.

Logs: `/tmp/pr008-full.log`, `/tmp/pr008-device.log`, `/tmp/pr008-final-build.log`, `/tmp/pr008-palette.log`. Screenshots: [memory](screenshots/PR-008-memory.png), [detail](screenshots/PR-008-detail.png), [evidence](screenshots/PR-008-evidence.png).

## Assumptions and remaining work

Dates are explicitly UTC. Recency is shown as of the stored evaluation, not silently recomputed against wall-clock time. Transaction evidence is labelled purchases rather than verified physical visits. Unknown cadence stays unknown. Normalized source summaries and provenance IDs provide explainability without raw payloads.

The sample is deliberately debug-only and isolated from personal memory. Onboarding still appears on a fresh launch; sample selection survives activity recreation via ViewModel, but a fresh process returns to personal memory. There is no notification collection, campaign execution or network integration in this slice. Correction/forget controls, broader pilot privacy controls and large-history performance remain later work; this is not a complete pilot release.

PR-001 through PR-008 now have a passing deterministic fixture → parser → observation → merchant resolution → graph → relationship → lapse → UI path. PR-009 can be the next authorized slice. No GitHub PR was published because the local repository has no remote.
