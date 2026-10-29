# OX Agent architecture review — 2026-10-29

## Scope

This review compares the current `main` implementation against RFC v0.4, the supporting v0.2/v0.3 architecture, and the security lessons adopted from Meta Muse: persistent memory separated from reasoning, the agent not acting as the security authority, and deterministic control over sensitive actions and network egress.

## Overall assessment

The current Android implementation is materially aligned with the intended architecture. The strongest areas are local-first storage, provenance, deterministic intelligence, deletion/invalidation, explicit uncertainty, conservative notification integration, and the absence of uncontrolled network/model dependencies.

The main remaining architectural gap is the absence of the general typed Privacy Gate specified by RFC v0.4. The current `LeadPrivacyGate` is intentionally narrow and safe: it authorizes only local preview consent and permanently denies delivery. This is appropriate for PR-009, but it is not yet the reusable Sentinel-like egress authority required before networking, merchant delivery, model tool use, or real offer activation is introduced.

## Implemented and aligned

### 1. Local-first Life Graph

The Room-backed graph separates observations, canonical merchants/aliases, merchant events, relationships/features, provenance, pending recomputations and egress audit records. Raw notification text is not accepted by repository APIs. Backup is disabled.

Assessment: **Aligned.**

### 2. Deterministic transaction parsing and merchant resolution

Transaction parsing and merchant resolution are pure JVM modules with golden fixtures, explicit ambiguity/rejection paths, configurable thresholds, user-confirmed alias correction and no model dependency.

Assessment: **Aligned and preferable to LLM-first parsing for the MVP.**

### 3. Deterministic habit and negative-event reasoning

The relationship engine calculates recency, cadence, regularity, confidence and NEW/OCCASIONAL/REGULAR/AT_RISK/LAPSED/DORMANT states from canonical events. Negative events represent expected-but-absent purchases without fabricating observations.

Assessment: **Aligned.** DORMANT is a reasonable implementation refinement beyond the illustrative RFC state set.

### 4. Provenance and deletion

Derived relationship state remains traceable to supporting observations. Observation deletion tombstones source identity, removes source contents/timing, invalidates dependent records and queues recomputation.

Assessment: **Strongly aligned.** This is one of the most important product properties for explainability and user-controlled memory.

### 5. Explainable personal intelligence UI

The current UI shows relationship state, cadence, gap, confidence, normalized evidence and provenance IDs. The debug Coffee Lab scenario runs the real deterministic pipeline in an isolated database rather than injecting expected answers.

Assessment: **Aligned.**

### 6. Notification integration

The notification listener is optional, non-exported, package-allowlisted before bounded field copying, performs no raw persistence/logging, and release builds allow no real banking packages until format/signing validation is complete.

Assessment: **Conservative and aligned.** Do not weaken this by enabling inferred real-bank formats without redacted fixtures and signing review.

### 7. Network boundary

The app currently has no `INTERNET` permission. Repository/architecture scans reject common unreviewed networking/analytics imports. No remote model SDK or analytics stack exists.

Assessment: **Strongly aligned.** Keep this boundary until the general Privacy Gate exists and a connected pilot is explicitly authorized.

### 8. Lead preview consent

PR-009 binds local consent to merchant, recipient, purpose, exact reviewed summary and policy version. The exact summary is encrypted using Android Keystore AES-GCM. Withdrawal clears ciphertext. Local preview receipts cannot authorize future network transport.

Assessment: **Stronger than a generic opt-in model and aligned with the Muse-derived principle that authorization must be explicit and scoped.**

## Gaps and required next work

### P0 — General typed Privacy Gate

RFC v0.4 defines a reusable deterministic egress authority. The repo currently has an `egress_audit` table but no domain-level `EgressRequest` / `EgressDecision` / policy matrix implementation. `LeadPrivacyGate.permitsDelivery()` returning `false` is a safe placeholder, not the final gate.

Required before any network transport, merchant delivery, analytics, remote model, or value-bearing action.

### P0 — CI enforcement of Privacy Gate boundaries

Existing scans reject several networking imports and unexpected manifest permissions, but future approved networking must not create an escape hatch around the gate. Once an egress adapter is eventually introduced, CI should allow networking only in a designated transport module and verify that it depends on Privacy Gate authorization rather than domain/features directly initiating requests.

### P1 — Campaign DSL and local eligibility

Current merchant matching is a narrow local lead-preview matcher. RFC v0.4 still calls for a typed, constrained campaign DSL with deterministic local evaluation and malicious-rule rejection tests. Implement only after the general Privacy Gate contract is established.

### P1 — Correction / forget UX

Merchant alias correction exists at repository/domain level and deletion/invalidation exists in storage, but user-facing correction/forget controls remain incomplete. These are important to the product claim that the user owns and can correct the agent's memory.

### P1 — ModelRouter

`platform:genai` is currently only a scaffold and no `ModelRouter` exists. This is acceptable: the deterministic MVP does not need a model. When introduced, models should only assist ambiguous extraction/semantic matching/explanation and must not affect authoritative relationship or privacy state without deterministic validation.

### P2 — Location and integrity adapters

`platform:location` and `platform:integrity` remain scaffolds. This is correct for the current phase. Background location should not become a dependency for the core product. Play Integrity belongs around future server-side value-bearing actions only.

### P2 — Connected merchant transport

Do not implement transport yet. A connected pilot requires a reviewed partner/recipient contract, a general Privacy Gate, fresh delivery-specific consent, a minimal behavioral payload protocol, server-side acknowledgement, and no replay of PR-009 local-preview consent.

## Muse-derived security mapping

| Muse lesson | OX Agent status |
| --- | --- |
| Persistent memory separate from reasoning model | Implemented via structured local Life Graph |
| Agent is not the security authority | Architectural rule established; general Privacy Gate still pending |
| Sensitive actions pass through a separate deterministic authority | Partially implemented via lead-specific local gate; PR-010 required |
| Credentials should not be exposed to the reasoning model | No credentials/model tools yet; guardrail now explicit |
| Treat external content as untrusted | Deterministic parsers/allowlists fail closed today |
| Limit blast radius if model is compromised | Strong today because no model/network exists; must preserve when added |

## Recommended sequence from current `main`

1. **PR-010 — General typed Privacy Gate + audit adapter; no networking.**
2. **PR-011 — Typed synthetic campaign DSL + deterministic local evaluator.**
3. **PR-012 — User correction/forget controls and memory ownership UX.**
4. **PR-013 — Optional ModelRouter + deterministic fallback for explanation/ambiguity only.**
5. **PR-014 — Pilot activation/integrity design, only if a real merchant pilot is ready.**
6. Connected transport remains separately reviewed and must not be implied by local consent.

## Current release recommendation

Continue treating the application as a deterministic local prototype. Do not add `INTERNET`, live merchant delivery, remote LLM calls, broad analytics, or real banking package support solely to make the demo look more complete. The current privacy boundary is a strategic asset, not missing functionality.
