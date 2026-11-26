# Documentation index

Read in this order:

1. [product-spec.md](product-spec.md): what the portal does, screens and requirements (FR/NFR)
2. [architecture.md](architecture.md): components, trust boundaries, flows, stack
3. [protocols.md](protocols.md): wire formats and crypto; **Upstream** vs **Proposal** marked per section
4. [campaign-dsl.md](campaign-dsl.md): campaign rule format and the portal's privacy checks
5. [privacy-and-security.md](privacy-and-security.md): guardrails, key handling, GDPR, licence policy
6. [decisions.md](decisions.md): inherited decisions, build decisions, proposals, open questions
7. [api-contract-v2.md](api-contract-v2.md): API for the usability redesign (B10), the front end's main input

## Upstream copies (`upstream/`, unchanged)

| File | From `ox-agent` at `4a63ea9` |
|---|---|
| `lead-delivery-plan.md` | `docs/lead-delivery-plan.md`: the approved design for subscriptions, leads, relay, receipts, deletion, replies |
| `L-1-report.md`, `L-2-report.md` | `docs/reports/`: what is already built on the phone side (subscriptions; payloads, catalog, sealing) |
| `AGENTS.md` | Repository rules and the 14 permanent architecture guardrails |

Links inside the upstream copies point to paths in `ox-agent` and may not resolve here.
