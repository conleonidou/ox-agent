# RN-2 implementation report: merchant resolver and habit engines in TypeScript with golden parity

Implemented on 31 October 2026 on `claude/rn-2-engines`, built on RN-1 (PR #11). It follows slice RN-2 of the [iOS plan](../ios-architecture-plan.md). The Android app is unchanged apart from new JVM tests that export fixtures.

## Implemented

- **Shared golden writer.** `core/testing/.../GoldenFixtures.kt` is the one deterministic JSON writer and drift check for every exporter.
  - With `OX_EXPORT_GOLDEN=1` it writes `mobile/test/golden/<name>`.
  - Otherwise it fails when the committed file no longer matches the Kotlin output.
  - `privacy-gate.json` is re-emitted through it, with unchanged content.
- **`merchant-resolver.json`** (`domain:merchantresolver` `ResolverGoldenExport`), about 885 KB:
  - Catalog loading.
  - **442 normalization inputs:**
    - Unicode spaces, BOM, zero-width characters, ligatures, fullwidth forms and combining marks.
    - Payment prefixes and terminal suffixes.
    - Java-only regex behaviour: `\s` is ASCII-only, and `$` matches before a final `\r\n`, `\u0085` or ` `.
    - 400 seeded random strings.
  - 204 edit-distance cases and 100 scoring cases.
  - **2,499 resolutions** across seven contexts and three catalogs: plain, with a user-confirmed alias, and with a duplicate cafe that must stay `AMBIGUOUS` (four cases). Each resolution records the top three candidates with exact scores.
- **`habits.json`** (`domain:habits` `HabitsGoldenExport`): 564 cases in total. That is 47 event histories, each evaluated at 12 moments, giving analyses and negative events that cover every relationship state and severity. It also includes the conflicting-duplicate error.
  - The 47 histories are: the Coffee Lab fixture at confidence 0.98, 0.80 and 0.79; weekly, daily, monthly and too-slow habits; simultaneous visits; low-confidence and possible visits; duplicates; shared observations; millisecond offsets; plus 24 random and 6 irregular histories.
- **TypeScript port** in `mobile/src/core`. It is pure: no React, Expo, I/O, wall clock or randomness, enforced by ESLint.
  - **`model.ts`:** relationship types and states (including the legacy `RETURNED`), event types, severities, and the merchant, alias, catalog, event, relationship and negative-event types.
  - **`merchants/normalize.ts`:** NFKC, then uppercase, then Unicode whitespace collapsing, then Kotlin `trim()`, then prefix and suffix stripping, then non-alphanumerics replaced by spaces. The prefix and suffix regexes emulate Java's ASCII `\s` and Java's `$`.
  - **`merchants/resolver.ts`:**
    - Scoring with weights 45/25/10/15/5, and Levenshtein distance over UTF-16 code units.
    - Confirmed-alias short-circuit.
    - Ranking by score, then merchant ID.
    - Auto, tentative and ambiguous thresholds with the 0.05 margin.
  - **`habits/relationship.ts`:** `RelationshipEngine` with the prefix-learning loop, the states and their reasons, recency counts, ISO weekdays, and confidence (mean evidence × saturation).
  - **`habits/negative.ts`:** due time = min(risk window, interval + max(24 h, 25 % of interval)), severity by state, and expected time in whole milliseconds.
  - **JVM semantics reproduced exactly:**
    - **`decimal.ts`:** Kotlin's `BigDecimal` mean (DECIMAL128, HALF_EVEN) over BigInt. A plain float mean differs, for example on eight 0.80 values.
    - **`ids.ts`:** `UUID.nameUUIDFromBytes` (MD5, v3) for negative-event IDs.
    - `Duration` floor semantics for hour differences.

## Tests

- **`resolver.golden.test.ts`:** catalog, normalization, lexical, score and resolution parity, with mismatches reported by case.
- **`habits.golden.test.ts`:** every analysis, feature, state, reason, confidence and negative event, plus the conflict error.
- **`ids.test.ts`:** RFC 1321 MD5 vectors, UUID v3 format and Java parity, UTF-8 encoding, and the decimal-mean edge cases.
- **Mutation-tested.** Seven planted bugs were each caught by the golden tests, then reverted:
  - NFKC changed to NFC;
  - plain JavaScript `$` instead of Java's `$`;
  - JavaScript `\s` instead of Java's ASCII `\s`, caught after adding BOM and NBSP cases next to the prefix and suffix;
  - a naive float mean;
  - Sunday as 0 instead of ISO 7;
  - a recency count `<` changed to `<=`;
  - ranking ties broken in the wrong order.
- **Two mutants are unobservable, documented rather than tested:**
  - **Ambiguity margin `<` versus `<=`.** Scores are float sums of weights over 100. An exhaustive search over a 0.01 grid of location and history values found no pair of scores that differ by exactly 0.05, so the boundary can't arise from real inputs. Exact ties are handled separately (`best === second`) and are covered by the duplicate-cafe cases.
  - **Truncating versus rounding the expected time.** Inputs are whole milliseconds, and the due interval is converted from hours via nanoseconds, so both give the same millisecond for every reachable input.

## Validation

- `cd mobile && npm run check`: typecheck, lint (core-purity rules) and Jest; all suites pass.
- `./gradlew :core:testing:test :domain:privacy:test :domain:merchantresolver:test :domain:habits:test`: pass, including all three drift checks.
- `python3 scripts/check_architecture.py`, `check_repository.py` and `check_mobile.py`: pass.
- **`spotlessCheck` could not run locally** (the known environmental ktfmt failure). The new Kotlin files were formatted with standalone ktfmt 0.58 `--kotlinlang-style`; CI is authoritative.

## Next

RN-3 ports storage (expo-sqlite mirroring Room schema v5, with provenance and deletion propagation). After RN-3 parity, the Android app can be archived: tagged, removed from `main`, with the fixtures kept as committed files.
