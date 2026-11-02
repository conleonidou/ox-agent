# RN-1 implementation report: Privacy Gate in TypeScript with golden parity

Implemented on 31 October 2026 on `claude/rn-1-privacy-gate`, built on RN-0 (`claude/rn-0-expo-scaffold`, PR #10). It follows slice RN-1 of the [iOS plan](../ios-architecture-plan.md). The Android app is unchanged apart from one new JVM test.

## Implemented

- **Golden export from the Kotlin reference.** `domain/privacy/src/test/.../GoldenFixtureExport.kt` writes `mobile/test/golden/privacy-gate.json` (457 KB, one case per line, enum indices) when run with `OX_EXPORT_GOLDEN=1`. Otherwise it **fails if the committed fixture no longer matches the Kotlin gate**, so Android CI catches drift in either direction. The fixture contains:
  - the full purpose × destination × payload × campaign (none / valid / invalid) × user-action matrix under three gates: production (no protocols), all protocols, and explanation-only;
  - digest (none / valid / invalid uppercase) × consent variants around every protocol and three non-protocol combinations, under production, all-protocols and a zero-freshness gate. The consent variants are: none, exact fresh, exact at the 15-minute boundary, 1 ms past it, future-dated, revoked, wrong digest, campaign-bound, and a local-preview receipt;
  - nine untrusted string proposals.
  - In total: **12,420 decisions** (11,404 deny, 1,003 allow, 13 ask-user) and 9 proposals.
- **TypeScript port.** `mobile/src/core/privacy` is pure: no React, Expo or I/O, and an injected `Clock`.
  - **`egress.ts`:** the enum lists in Kotlin order, typed request, consent and decision, and `evaluateProposal`.
  - **`gate.ts`:** `DeterministicPrivacyGate`, with the same six-step evaluation order, whole-string regexes matching Kotlin's `Regex.matches`, and a 15-minute freshness bound in milliseconds.
  - **`audit.ts`:** `AuditedPrivacyGate`, where an audit failure denies (`AUDIT_UNAVAILABLE`).

## Tests

- **`gate.golden.test.ts`:** enum values and order are identical to Kotlin (including restricted flags); all 12,420 decisions and 9 proposals reproduce exactly. Mismatches are reported by name.
- **`gate.test.ts`:** audited gate records each decision once and fails closed on audit errors; freshness can't be widened past 15 minutes (or be negative or NaN); production enables nothing remote; trailing-newline campaign IDs are rejected.
- **Parity mutation-tested:** four planted bugs were each caught by the golden test with a precise message, then reverted:
  - consent freshness `>` changed to `>=`;
  - the question payload dropped from the explanation protocol;
  - the revocation check removed;
  - the campaign and digest validation order swapped.

## Scope note

The plan listed "model" in RN-1. The model types (observations, merchants, events, relationships, negative events) move to RN-2, where the engines that use them are ported with their own golden fixtures. The gate has no dependency on them.

## Validation

- `cd mobile && npm run check`: typecheck, lint (core-purity rules) and Jest; **17/17 passed** across 4 suites.
- `./gradlew :domain:privacy:test :domain:privacy:lint`: pass, including the fixture drift check.
- `python3 scripts/check_architecture.py`, `check_repository.py` and `check_mobile.py`: pass.
- **`spotlessCheck` could not run locally** (the known environmental ktfmt failure). The new Kotlin file was formatted with standalone ktfmt 0.58 `--kotlinlang-style`; CI is authoritative.

## On removing the Android app

Not yet. The golden fixtures are generated from it, and RN-2 and RN-3 need fixtures for the resolver, the relationship and negative-event engines, and the composer. Once parity for those is in place, the Kotlin app can be archived: tagged and removed from `main`, with the fixtures kept as committed files.
