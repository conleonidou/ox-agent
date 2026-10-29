# data:campaigns

Room adapters for lead consent and the egress audit. Source stays free of Android framework imports.

- `RoomLeadConsentRepository` stores PR-009 lead preview receipts with the summary encrypted and bound to the reviewed payload hash. Its local-preview decision comes from the audited Privacy Gate inside the consent transaction, so an unauditable decision rolls back the opt-in.
- `RoomEgressAuditLog` appends one `egress_audit` row per decision: time, purpose, destination class, payload class, decision, reason code and campaign ID. Payload contents, digests and consent receipt IDs are never written. Each row gets a fresh ID; the table rejects reused IDs, so an earlier decision cannot be overwritten.

Campaign rule evaluation is deferred to a later slice.
