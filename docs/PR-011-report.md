# PR-011 implementation report

Implemented on 29 October 2026 on `claude/pr-011-campaign-dsl`, branched from `main` at `d49253f` (after PR-010 merged). This slice follows [the PR-011 plan](PR-011-plan.md): a typed, constrained campaign DSL, a strict decoder for untrusted definitions, and a deterministic local evaluator. It adds no networking, storage, UI or model integration, and enables no Privacy Gate protocol.

## Implemented

- **`CampaignCondition` (domain:offers).** A sealed, closed operator set: `All`, `AnyOf`, `StateIn`, `EventCount` (D30/D90/D365), `DaysSinceLastPurchase` and `NegativeEventAtLeast`.
  - Every operator reads an existing deterministic output that carries provenance.
  - There is no negation, arithmetic, string/regex matching, field access or user-defined function.
  - Depth (4), nodes (32), fan-out (8), count (0–1000) and day (0–730) bounds are enforced at construction. Each node computes its depth and size from children that are already validated, so an oversized tree cannot be built.
- **`Campaign`.**
  - ID: the same constrained format the Privacy Gate accepts for campaign IDs.
  - Merchant ID: required.
  - Validity: a half-open window `[validFrom, validUntil)` of at most 366 days.
  - Synthetic flag: a synthetic campaign runs only against the debug sample.
- **`CampaignRuleDecoder`.** Accepts version-1 JSON only.
  - **Pre-parse checks:** size (8,192 chars), nesting (16) and duplicate object keys, compared after JSON unescaping, so `"merchantId"` duplicates `"merchantId"`. The scan is iterative, and duplicate keys are rejected rather than resolved by parser behavior, which is "last wins" and could differ from what a reviewer read.
  - **Post-parse checks:** unknown fields and operators, wrong JSON types, non-integer or out-of-range numbers, unknown enum names, duplicate states and constructor constraint violations.
  - **Result:** `Accepted(campaign)` or `Rejected(reason)`; decoding never throws.
- **`CampaignEvaluator`.** Pure and uncached. It checks, in order:
  1. Merchant, then sample/personal boundary, then validity window. A failure gives `Ineligible`.
  2. `LocalEvidence` preconditions. A failure gives `Unresolved`: confidence below the 0.80 threshold, supporting observations that don't match the relationship's provenance, or synthetic evidence in personal memory.
  3. Analysis freshness. Analysis older than 48 hours or in the future gives `Unresolved`.
  4. The rule. `Eligible` carries the relationship's observation IDs, plus negative-event observation IDs only from branches that are satisfied as a whole. Otherwise `Ineligible(RULE_NOT_MET)`.
- **`MerchantLeadMatcher`.** Reuses `LocalEvidence` for its identical preconditions. Its behavior is unchanged, and `MerchantLeadMatchTest` passes.

## Decisions

- **Uncertainty is preserved.** Low confidence, broken provenance, synthetic personal evidence and stale analysis give `Unresolved`, never `Ineligible` or `Eligible`.
- **Thresholds are not configurable per campaign.** The confidence floor and provenance checks sit outside the DSL, so no campaign can relax them.
- **Deletion propagation.** Nothing is cached. A deleted observation first makes provenance mismatch (`Unresolved`) until recomputation, then the rule is evaluated against the recomputed features.
- **Nothing outbound.** Evaluation results authorize no egress. A future eligibility report must request `CAMPAIGN_ELIGIBILITY` / `CAMPAIGN_SERVICE` / `ANONYMOUS_CAMPAIGN_RESULT` from the Privacy Gate, which production denies.
- **Dependency.** `domain:offers` now uses `kotlinx-serialization-json` (already in the catalog and used by `domain:merchantresolver`) for JSON tree parsing only. No serialization compiler plugin is added.

## Tests

- **`CampaignEvaluatorTest` (7 tests):**
  - each operator including inclusive bounds;
  - negative-event severity ordering, merchant binding and provenance;
  - evidence from satisfied `AnyOf` branches only;
  - check order and validity edges (start inclusive, end exclusive);
  - every `Unresolved` reason including the exact 0.80 boundary;
  - deletion propagation;
  - construction limits.
- **`CampaignRuleDecoderTest` (6 tests):**
  - typed round trip;
  - oversized input, 5,000-deep nesting and nested `all` beyond the limit;
  - duplicate keys, including escaped and nested duplicates;
  - malformed JSON;
  - script-like and unknown fields and operators (`eval`, `js`, `regex`, `not`, …);
  - wrong types: string, fractional, exponent, 11-digit, null and boolean numbers, plus string and numeric booleans and timestamps;
  - constraint violations: empty composites, too many children or nodes, inverted or empty bounds, path-like IDs, inverted or over-long validity;
  - a 10,000-input seeded mutation/truncation fuzz loop asserting the decoder never throws.

## Deferred

Campaign download, storage, signing/provenance of campaign sources, UI, eligibility reporting and any Privacy Gate protocol enablement.

## Validation

Run locally on macOS (arm64, Temurin 17.0.20.1, Gradle 8.13, `ANDROID_HOME` set):

- `./gradlew checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest :data:observations:assembleDebugAndroidTest :data:merchants:assembleDebugAndroidTest`: **BUILD SUCCESSFUL**.
  - 173 host test executions: 0 failures, 0 errors. This includes the 13 new `domain:offers` tests and the re-run `MerchantLeadMatchTest`.
  - Lint and the debug/release builds passed.
- Room schema: unchanged.
- `./gradlew --no-parallel --max-workers=2 :app:connectedDebugAndroidTest :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest` on `PersonalAgent_API_35`: **BUILD SUCCESSFUL**, 33/33 passed (app 4, core:database 7, data:relationships 20, data:observations 1, data:merchants 1).
- **`./gradlew spotlessCheck` could not run locally.** This is the same environmental ktfmt initialization failure recorded in the [PR-010 report](PR-010-report.md). Changed files were formatted with the standalone ktfmt 0.58 `--kotlinlang-style` CLI. CI's `spotlessCheck` is authoritative.
