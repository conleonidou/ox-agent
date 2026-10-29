# Repository workflow

For each change or implementation slice, create a dedicated `<name>/` branch from current `main` and open a GitHub pull request targeting `main`. Do not push implementation changes directly to `main`. Keep follow-up fixes for an open PR on its branch. Check CI and resolve failures before reporting the PR ready to merge. Leave merging to the user unless they explicitly authorize a merge.

Run checks appropriate to the change. The Android CI workflow runs formatting, architecture and repository checks, host tests, lint, builds, schema verification and emulator tests. Never disable checks merely to make CI pass.

# Permanent architecture guardrails

These rules are normative for all coding agents unless the user explicitly approves an architecture change.

1. **Local-first personal intelligence.** The Personal Life Graph, behavioral history, provenance, inferred habits and raw personal signals remain on-device by default. Do not introduce a centralized behavioral-profile service.
2. **Deterministic logic before generative AI.** Transaction parsing, merchant resolution scoring, relationship/habit state, negative-event detection, campaign eligibility and privacy decisions must remain deterministic unless a later RFC explicitly changes that rule.
3. **The reasoning model is not the security authority.** Models may propose structured outputs but may not grant permissions, authorize egress, disclose identity, redeem offers, modify campaign eligibility, or call arbitrary network destinations.
4. **Privacy Gate is mandatory for egress.** Any future outbound action must pass through a deterministic typed Privacy Gate with destination, purpose and payload class. Default is deny. Raw notification text, raw location history, full merchant history and full Life Graph data must not leave for merchant/campaign destinations.
5. **No hidden networking.** New networking, analytics, telemetry or remote model dependencies require explicit review. Preserve the repository checks that flag unreviewed egress imports. Adding `INTERNET` permission is an architecture change, not a routine implementation detail.
6. **Structured memory is authoritative.** Do not use an LLM prompt, chat history or embeddings alone as the user memory. Derived facts must remain traceable to local structured observations and provenance.
7. **Preserve uncertainty.** Ambiguous or insufficient evidence must remain unresolved/low-confidence rather than being forced into a confident merchant or behavioral conclusion.
8. **Deletion must propagate.** Removing an observation or merchant history must invalidate/recompute dependent relationships, features, negative events and provenance as appropriate.
9. **Campaign matching is local and deterministic.** Merchant rules must use a typed, constrained DSL. Arbitrary code, server-supplied scripts and model-generated predicates are forbidden.
10. **Consent is purpose- and payload-bound.** A local preview opt-in must never silently authorize future delivery. Future external delivery requires fresh policy evaluation and, where required, explicit user approval for the exact recipient/payload.
11. **Kotlin is the current prototype language.** Do not introduce Rust, C++, JNI or UniFFI without an explicit architecture decision. Rust remains a possible future shared-core direction after the Android intelligence pipeline is validated.
12. **On-device models are optional accelerators.** The authoritative state machine must work with the generative adapter disabled. Any future model integration belongs behind a `ModelRouter`-style abstraction with deterministic fallback and output validation.
13. **Security-sensitive credentials stay outside models.** Future OAuth tokens, API keys, attestation tokens and payment/identity credentials must be held by deterministic platform/broker components, never exposed directly to a reasoning model.
14. **RFC precedence.** RFC v0.4 is the current normative build specification; v0.3 provides Android/MVP context and v0.2 provides architectural rationale. If documents conflict: v0.4 > v0.3 > v0.2. Recorded later implementation decisions may refine unspecified details but must not weaken the privacy architecture.
