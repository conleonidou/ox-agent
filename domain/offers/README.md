# domain:offers

Local, deterministic offer matching (RFC v0.4, architecture guardrail 9). Pure Kotlin/JVM.

## Campaign DSL

A `Campaign` is data, never code. Its `rule` is a `CampaignCondition` built from a closed set of operators over outputs the relationship and negative-event engines already compute with provenance:

| Operator | Meaning |
| --- | --- |
| `All` / `AnyOf` | Composition (1–8 children) |
| `StateIn` | Relationship state is one of the listed states |
| `EventCount` | Inclusive bounds on the observed purchase count in a 30/90/365-day window |
| `DaysSinceLastPurchase` | Inclusive bounds on whole days since the last observed purchase |
| `NegativeEventAtLeast` | A detected missed purchase of at least the given severity |

There is no negation, arithmetic, string or regex matching, field access or user-defined function. `CampaignLimits` bounds depth (4), nodes (32), fan-out (8), counts, days and the validity window (366 days). These bounds are enforced at construction, so an invalid rule cannot exist in memory.

`CampaignRuleDecoder` reads untrusted version-1 JSON (see its KDoc for the format):

- **Before parsing:** size (8 KiB), nesting (16) and duplicate keys (compared after unescaping) are checked.
- **After parsing:** it rejects unknown fields and operators, wrong types, non-integer numbers and constraint violations.
- **Result:** typed `Accepted` or `Rejected(reason)`; it never throws.

## Evaluation

`CampaignEvaluator.evaluate(campaign, entry, sample, at)` is pure and uncached. Each evaluation reads the current `IntelligenceEntry`, so corrections and deletions take effect on the next evaluation. It checks, in order:

1. merchant, sample/personal boundary and validity window → `Ineligible`;
2. `LocalEvidence` preconditions → `Unresolved`: relationship confidence below the 0.80 resolution threshold, supporting observations that do not exactly match the relationship's provenance, or synthetic observations in personal memory;
3. relationship analysis older than 48 hours or in the future → `Unresolved`;
4. the rule → `Eligible` with supporting observation IDs (plus negative-event provenance from satisfied branches), or `Ineligible(RULE_NOT_MET)`.

A result authorizes nothing outbound. Any future disclosure must pass the Privacy Gate (`domain:privacy`), which production denies.

## Lead preview

`MerchantLeadMatcher` (PR-009) uses the same `LocalEvidence` preconditions, plus a fixed minimum of four purchases in the last 365 days.
