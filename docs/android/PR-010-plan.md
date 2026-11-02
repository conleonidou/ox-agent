# PR-010 — General typed Privacy Gate and egress audit

## Goal

Implement the reusable deterministic Privacy Gate required by RFC v0.4 before adding any network transport, merchant delivery, analytics, remote model calls or value-bearing offer activation.

This slice is architecture/security only. It must not add `INTERNET` permission, HTTP clients, merchant delivery or real backend calls.

## Why now

PR-009 introduced a safe lead-specific local-preview gate whose delivery method always returns false. That is appropriate for local consent, but RFC v0.4 requires a general Sentinel-like policy authority outside the reasoning/model layer. The repository already has an `egress_audit` table, so PR-010 should make that dormant schema part of a typed domain contract.

## Required domain contract

Implement in `domain:privacy` (names may be adjusted only for Kotlin style, not semantics):

```kotlin
enum class EgressPurpose {
    LOCAL_PREVIEW,
    CAMPAIGN_ELIGIBILITY,
    OFFER_ACTIVATION,
    MERCHANT_DELIVERY,
    ANALYTICS,
    MODEL_TOOL_ACTION,
}

enum class DestinationClass {
    LOCAL_ONLY,
    CAMPAIGN_SERVICE,
    MERCHANT,
    ANALYTICS,
    MODEL_PROVIDER,
}

enum class PayloadClass {
    RAW_NOTIFICATION,
    RAW_LOCATION_HISTORY,
    LIFE_GRAPH_HISTORY,
    MERCHANT_RELATIONSHIP_HISTORY,
    ANONYMOUS_CAMPAIGN_RESULT,
    OFFER_ACTIVATION_TOKEN,
    REVIEWED_SUMMARY,
    PRIVACY_SAFE_METRIC,
}

data class EgressRequest(
    val purpose: EgressPurpose,
    val destination: DestinationClass,
    val payloadClass: PayloadClass,
    val campaignId: String? = null,
    val userInitiated: Boolean = false,
    val consentReceiptId: String? = null,
)

sealed interface EgressDecision {
    data class Allow(val reasonCode: String) : EgressDecision
    data class AskUser(val reasonCode: String) : EgressDecision
    data class Deny(val reasonCode: String) : EgressDecision
}

interface PrivacyGate {
    fun evaluate(request: EgressRequest): EgressDecision
}
```

Exact enum membership may expand only if the tests and policy matrix are updated in the same PR. Avoid stringly typed policy logic in domain code.

## Normative policy

Default decision is **DENY**.

At minimum:

| Payload | Local only | Merchant/campaign | Analytics/model provider |
| --- | --- | --- | --- |
| RAW_NOTIFICATION | allow local processing only | DENY | DENY |
| RAW_LOCATION_HISTORY | allow local processing only | DENY | DENY |
| LIFE_GRAPH_HISTORY | allow local processing only | DENY | DENY |
| MERCHANT_RELATIONSHIP_HISTORY | allow local processing only | DENY | DENY |
| ANONYMOUS_CAMPAIGN_RESULT | n/a | ALLOW only for explicitly supported protocol/purpose | DENY |
| OFFER_ACTIVATION_TOKEN | local storage allowed | ALLOW only after user-initiated activation path | DENY |
| REVIEWED_SUMMARY | local preview allowed | ASK_USER or DENY unless exact delivery-specific consent exists | DENY |
| PRIVACY_SAFE_METRIC | local allowed | protocol-specific | ALLOW only when metric is explicitly classified safe |

PR-010 does **not** create a delivery-specific consent protocol. Therefore merchant delivery should continue to deny unless a narrowly defined test-only policy proves the gate contract; no production path may send anything.

## Audit adapter

Add a typed audit repository/adapter that persists every gate decision to the existing `egress_audit` table without storing payload contents.

Audit records must include only:

- timestamp
- purpose
- destination class
- payload class
- decision
- stable reason code
- optional campaign ID

Do not store the reviewed summary, notification text, coordinates, merchant history or model prompt in the audit record.

Policy evaluation should remain pure/testable. Persistence belongs in a data/core adapter, not inside the policy function itself.

## Integration with existing lead consent

Refactor `LeadPrivacyGate` only as needed so local preview consent continues to work exactly as PR-009 specifies.

Requirements:

- Existing local preview opt-in remains bound to exact reviewed payload hash.
- Existing local preview consent does not become delivery authorization.
- `permitsDelivery()` may be removed/replaced only if all callers use the new gate and behavior remains fail-closed.
- No existing encrypted lead summary or withdrawal behavior is weakened.

## CI / architecture checks

Strengthen repository checks where reasonable so:

- domain/data modules still cannot initiate network requests;
- source manifests still cannot add Internet permission in this slice;
- the Privacy Gate cannot import Android/network APIs;
- future networking cannot be casually added outside a designated reviewed transport module.

Do not loosen existing scans to make future work easier.

## Tests

Add exhaustive JVM tests for every meaningful `PayloadClass x DestinationClass` combination, including purpose/user-action constraints.

Required cases include:

- raw notification -> merchant = DENY
- raw notification -> analytics = DENY
- raw location history -> merchant = DENY
- Life Graph history -> merchant = DENY
- relationship history -> merchant = DENY
- reviewed summary without delivery-specific authorization -> merchant = DENY/ASK_USER per policy
- anonymous campaign result -> only narrowly allowed protocol case
- offer activation token without user action -> DENY
- unknown/future-unhandled enum combinations fail closed

Add persistence tests proving:

- decisions are audited without payload contents;
- audit insert failure does not transform a denied request into an allowed one;
- duplicate application behavior is deterministic as defined by the adapter contract.

## Non-goals

Do not add:

- `INTERNET` permission
- OkHttp/Retrofit/java.net client
- backend API
- merchant delivery
- Play Integrity runtime
- ModelRouter/Gemini Nano
- campaign DSL
- location collection
- new real-bank package support

## Acceptance criteria

1. A typed reusable `PrivacyGate` exists in a pure JVM domain module.
2. The policy is deny-by-default and tested exhaustively.
3. Existing PR-009 lead preview remains local-only and encrypted as before.
4. Gate decisions can be recorded in `egress_audit` without payload contents.
5. Raw notification, location and Life Graph payload classes are impossible to approve for merchant/campaign destinations under current policy.
6. No networking dependency or Internet permission is added.
7. `spotlessCheck`, architecture/repository checks, host tests, lint and builds pass.
8. A PR-010 implementation report documents commands/results and any RFC refinements.

## Suggested implementation order

1. Add pure domain enums/request/decision/policy tests.
2. Add audit domain contract and Room adapter using existing table/DAO.
3. Integrate local lead preview decisions without enabling delivery.
4. Strengthen architecture/repository checks if needed.
5. Run focused tests, then full CI-equivalent verification.
6. Document results in `docs/android/PR-010-report.md`.

## Stop condition

When PR-010 is complete, stop. Do not begin campaign DSL or networking in the same PR.
