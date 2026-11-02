# PR-011 — Typed deterministic campaign DSL

Recorded before implementation, after PR-010 merged (`d49253f`). RFC v0.4 and architecture guardrail 9 require campaign matching to be local, deterministic and expressed in a typed, constrained DSL. Arbitrary code, server-supplied scripts and model-generated predicates are forbidden. The architecture review lists this slice as P1, after the Privacy Gate.

## Scope

Implement in `domain:offers` (pure JVM):

- **Typed rule AST.** A sealed `CampaignCondition` with a closed set of operators over existing deterministic Life Graph outputs only:
  - `All` / `AnyOf` composition;
  - relationship state membership;
  - event-count bounds per fixed window (30/90/365 days);
  - days since the last observed purchase;
  - minimum negative-event severity.
- **Built-in limits.** Constructors enforce node and depth bounds and value ranges. There is no negation, arithmetic, string matching, regex, free-form field access or user-defined functions.
- **`Campaign`.** ID, merchant ID, rule, validity window and a synthetic flag. The ID uses the same constrained format as the Privacy Gate's campaign IDs.
- **`CampaignRuleDecoder`.** A strict decoder for untrusted versioned JSON:
  - size and nesting limits are checked **before** parsing;
  - unknown fields and operators are rejected, as are wrong types and unsupported versions;
  - the result is typed, `Accepted` or `Rejected(reason)`, and decoding never throws.
- **`CampaignEvaluator`.** A deterministic local evaluator returning `Eligible` (with supporting observation IDs), `Ineligible(reason)` or `Unresolved(reason)`.
- **Shared evidence preconditions.** These cannot be overridden by any campaign:
  - merchant match;
  - sample/personal separation;
  - relationship confidence ≥ 0.80, the existing threshold, not lowered;
  - provenance integrity (supporting observations exactly match the relationship's provenance);
  - no synthetic observations in personal memory.

  Low confidence or broken provenance gives `Unresolved`, never a forced conclusion. `MerchantLeadMatcher` reuses the same preconditions, so the PR-009 lead behavior is unchanged.

## Privacy and determinism

- Evaluation is pure, local and recomputed from the current `IntelligenceEntry`. Nothing is cached, so corrections and deletions propagate on the next evaluation.
- Results carry provenance (relationship observation IDs, plus negative-event observation IDs when a severity condition contributes).
- An eligibility result has no side effect and authorizes nothing outbound. Any future reporting must go through the PR-010 Privacy Gate as `CAMPAIGN_ELIGIBILITY` / `CAMPAIGN_SERVICE` / `ANONYMOUS_CAMPAIGN_RESULT`, which production denies.

## Tests

- Evaluator: each operator, composition, validity window boundaries, every precondition (including `Unresolved` for low confidence/provenance mismatch), provenance in results, and deletion propagation (removing an observation changes the outcome).
- Decoder: a valid round trip plus malicious or malformed rules — oversized input, deep nesting, too many nodes, unknown operator or field, script-like strings, wrong types, fractional or out-of-range numbers, unsupported version, invalid IDs, inverted or over-long validity, empty composites, and malformed JSON. No input may throw.
- The existing lead-match test must keep passing.

## Non-goals

No campaign download, storage, UI, transport, `INTERNET` permission, model integration or Privacy Gate protocol enablement. Stop after PR-011.
