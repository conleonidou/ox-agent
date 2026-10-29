# domain:privacy

Deterministic privacy authority (RFC v0.4). Pure Kotlin/JVM: no Android, networking or model dependencies, enforced by `checkArchitecture`'s import allowlist.

## Privacy Gate

`PrivacyGate.evaluate(EgressRequest)` decides `Allow`, `AskUser` or `Deny` for a proposed outbound action from typed metadata only: purpose, destination class, payload class, optional campaign ID, whether the user initiated it, a payload digest and an optional consent projection. It never sees payload contents and never sends anything.

`DeterministicPrivacyGate` applies the policy in a fixed order, so no later rule can override an earlier denial:

1. Restricted payloads (raw notifications, raw location history, Life Graph history, merchant relationship history, personal timeline, personal embeddings) are local-only.
2. `LOCAL_ONLY` destinations accept only the `LOCAL_PREVIEW` purpose.
3. Model-provider destinations and model tool actions are denied.
4. Each remote combination maps to exactly one `EgressProtocol`; anything else is denied.
5. The protocol must be enabled. **Production enables none**, so every remote request is denied with `PROTOCOL_NOT_ENABLED`. Only tests construct gates with protocols enabled; CI rejects `EgressProtocol` references in production sources outside this module.
6. Protocol constraints: anonymous campaign results and offer activation tokens need a campaign ID, and activation also needs a user action. Safe metrics must not carry a campaign ID. Reviewed-summary delivery needs a user action, a payload digest and fresh `EXACT_DELIVERY` consent that matches the purpose, destination, payload class, digest and campaign. With no consent the gate asks the user; stale or future-dated consent asks again; local-preview, revoked or mismatched consent is denied.

`evaluateProposal` accepts untrusted string proposals (for example from a future model) and denies unknown purposes, destinations or payload classes. A proposal can never claim user initiation or attach consent.

`AuditedPrivacyGate` records each decision through `EgressAuditLog`. If the audit cannot be written, it returns `Deny(AUDIT_UNAVAILABLE)`.

## Lead preview

`LeadPrivacyGate` binds PR-009's reviewed lead preview to the gate. Local opt-in is valid only for the exact reviewed payload hash. A stored receipt projects to `ConsentScope.LOCAL_PREVIEW`, which the gate never accepts for delivery.
