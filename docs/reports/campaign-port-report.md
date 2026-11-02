# Campaign evaluation port: report

Implemented on 1 November 2026 on `claude/campaign-port`. It ports the Kotlin campaign DSL to the iPhone's pure TypeScript core (`mobile/src/core/campaigns`), as planned in the [iOS architecture plan](../ios-architecture-plan.md) (guardrail 9 row: "a port of the typed DSL with the strict decoder, malicious-rule tests and fuzz loop"). It is the last part of the Kotlin reference without TypeScript golden parity, so after it the Android app can be archived.

Nothing in the app uses campaigns yet; this is the deterministic core only. Campaign eligibility authorizes nothing outbound: any disclosure still has to pass the Privacy Gate.

## Implemented

- **`campaign.ts`.** The closed condition tree, ported from `Campaign.kt`:
  - **Conditions:** `all`, `anyOf`, `stateIn`, `eventCount` (D30, D90 or D365), `daysSinceLastPurchase` and `negativeEventAtLeast`. There is no negation, arithmetic, string matching or field access.
  - **Hard limits:** depth 4, 32 nodes, 8 children, counts up to 1,000, days up to 730, validity up to 366 days.
  - **Construction:** limits are enforced as each node is built, so an oversized tree cannot exist.
  - **Campaign IDs:** the same format the Privacy Gate accepts.
- **`decoder.ts`.** The strict version-1 decoder for untrusted JSON, ported from `CampaignRuleDecoder.kt`:
  - **Before parsing:** the size limit (8,192 characters), then a non-recursive pre-scan for nesting (16 levels) and duplicate keys (compared after unescaping).
  - **Then:** the same field, type and constraint checks in the same order, so the rejection reasons match.
  - **Its own JSON reader:** it reproduces kotlinx.serialization exactly instead of using `JSON.parse`. Unquoted literals keep their text (`01` is version 1; `1.0`, `1e0` and `TRUE` are invalid values), unquoted keys and trailing commas are malformed, and `null` is never a value.
  - **Dates:** follow Java `Instant.parse`, with seconds required, up to nine fraction digits, `Z` or an offset, and a strict calendar.
  - **Never throws.**
- **`evaluator.ts`.** Pure evaluation over an `IntelligenceEntry`, ported from `CampaignEvaluator.kt`:
  - **Checks, in order:** merchant, sample boundary (synthetic campaigns only in the fictional sample), validity window `[from, until)`, then `LocalEvidence` (the shared `checkEvidence`), then analysis older than 48 hours, then the rule.
  - **Evidence:** an eligible result lists the observation IDs behind it.

## Golden parity

**`CampaignGoldenExport` (domain:offers)** writes `mobile/test/golden/campaigns.json`:

- **498 decoder verdicts:**
  - 98 hand-picked cases, valid and invalid: every rejection reason, number and literal edge cases, dates, duplicate keys including escaped ones, size and nesting attacks, and constraint limits;
  - **400 seeded random mutations** of a valid rule, so parity covers garbage too, not only the inputs someone thought of.
- **2,288 evaluations:**
  - 11 rules × 2 campaign kinds (synthetic or not) × 4 times (before, at start, inside, at end) × 13 Life Graph entries × 2 memories (personal, sample).
  - **Entries covered:** other merchant; low and floor confidence; provenance mismatch; personal sources; analysis 48 and 49 hours old; negative events at each severity and for another merchant; busy and dormant relationships.

`campaigns.golden.test.ts` reproduces every verdict and evaluation, and `decoder.test.ts` adds:
- the structural attacks (5,000 open brackets, deep rules, escaped duplicate keys);
- every forbidden operator rejected;
- 10,000 random inputs that never throw.

## Validation

- **Mobile:** `cd mobile && npm run check` passes 25 suites and 141 tests; `python3 scripts/check_mobile.py` passes.
- **Kotlin:** `./gradlew :domain:offers:test` passes, including the golden drift check. The exporter was formatted with ktfmt 0.58, because local `spotlessCheck` cannot start its formatter on this Mac.
- **Not run on GitHub:** the account has no Actions minutes left this month and the owner has decided not to pay for more, so this PR's CI runs only after the monthly reset.

## Known limits

- **Sub-millisecond times:** TypeScript keeps epoch milliseconds, while Kotlin `Instant` keeps nanoseconds. Validity checks could only differ for campaigns whose start and end are less than a millisecond apart, and no fixture does that.
- **Leap seconds** (`23:59:60`) are rejected; Java would accept them.

## Next: archive the Android reference

Every Kotlin component the iPhone core ports now has golden parity:
- the Privacy Gate;
- merchant resolution;
- habits and negative events;
- the agent;
- storage;
- leads;
- campaigns.

Android-only parts were deliberately not ported, because the iPhone gets its signals another way: the notification transaction parser (`domain/transactions`; the iPhone receives structured Apple Pay fields), SMS, location and the debug loopback model.

Archiving means:
- tagging the last commit with the Kotlin app as `android-mvp-final`;
- keeping the golden fixtures as committed data, frozen;
- removing the Kotlin modules and the Android workflow from `main`;
- updating `AGENTS.md`, the README and the plan.
