# Reference: OX source the portal must match

Verbatim copies from `conleonidou/ox-agent` at commit `4a63ea9ff4e232be8491c3d25529e964ada6fdfb` (11 November 2026). **Do not edit these files.** They are the contract: the portal's own code in `packages/shared` is ported from them and its tests check it still behaves the same.

| File | Upstream path | Why the portal needs it |
|---|---|---|
| `leads/payload.ts` | `mobile/src/core/leads/payload.ts` | `lead.v1` and `deletion.v1` formats, validation, canonical JSON, digest, base64 |
| `leads/payload.test.ts` | same folder | Exact canonical bytes and digests to reproduce |
| `leads/catalog.ts`, `catalog.test.ts` | `mobile/src/core/leads/` | `catalog.v1` format and Ed25519 verification |
| `leads/index.ts` | `mobile/src/core/leads/index.ts` | `MAX_LEAD_SUMMARY`, the suggested summary wording |
| `campaigns/campaign.ts` | `mobile/src/core/campaigns/` | Rule tree, limits (`CAMPAIGN_LIMITS`) |
| `campaigns/decoder.ts`, `decoder.test.ts` | same | Strict decoder for campaign JSON v1 and its rejection reasons |
| `campaigns/evaluator.ts` | same | How a phone evaluates a rule (the portal never evaluates against real people) |
| `campaigns/campaigns.golden.test.ts` | same | How the golden fixture is replayed |
| `golden/campaigns.json`, `golden/README.md` | `mobile/test/golden/` | Frozen decoder/evaluator cases; the portal's decoder must reproduce every decode case |
| `core/sha256.ts`, `ids.ts`, `model.ts`, `egress.ts` | `mobile/src/core/` | Helpers and enums the above import (`RELATIONSHIP_STATES`, `NEGATIVE_EVENT_SEVERITIES`, gate types) |
| `crypto/LeadSealer.swift`, `lead-sealer-check.swift`, `index.ts` | `mobile/modules/ox-crypto/` | The phone's HPKE sealing and Ed25519 verification; the portal must open exactly what this seals |
| `scripts/partner_catalog.mjs` | `scripts/partner_catalog.mjs` | Owner's catalog keygen and signing tool |

If upstream changes any of these, copy the new version here, note the commit, and re-run the portal's parity tests.
