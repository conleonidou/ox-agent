# Campaign rules (DSL v1)

**Upstream** sections come from `reference/ox-agent/campaigns/` (`campaign.ts`, `decoder.ts`, `evaluator.ts`) and must match exactly. Section 5 is the portal's own addition.

## 1. What a campaign is (Upstream, guardrail 9)

A typed, closed rule tree, evaluated **deterministically on each customer's phone** against that customer's local relationship data. There is no negation, arithmetic, string matching, field access, code or model-generated predicate. The merchant never learns who matched; a lead names a campaign only when the customer chose to send it.

## 2. JSON format v1 (Upstream)

Root object, all fields required, nothing else allowed:

```json
{
  "version": 1,
  "id": "coffee-lab-welcome-back",
  "merchantId": "coffee-lab-nicosia",
  "synthetic": false,
  "validFrom": "2026-12-01T00:00:00Z",
  "validUntil": "2027-03-01T00:00:00Z",
  "rule": { "all": [ { "stateIn": ["LAPSED", "AT_RISK"] }, { "daysSinceLastPurchase": { "min": 30 } } ] }
}
```

Condition objects have exactly one key:

| Operator | Value | Meaning |
|---|---|---|
| `all` | array of 1–8 conditions | every child holds |
| `anyOf` | array of 1–8 conditions | at least one child holds |
| `stateIn` | array of distinct states | relationship state is one of `NEW`, `OCCASIONAL`, `REGULAR`, `AT_RISK`, `LAPSED`, `RETURNED`, `DORMANT` |
| `eventCount` | `{window, min?, max?}` | purchases in `D30`, `D90` or `D365` within inclusive bounds 0–1000 |
| `daysSinceLastPurchase` | `{min?, max?}` | whole days since last purchase within inclusive bounds 0–730 |
| `negativeEventAtLeast` | `LOW` / `MEDIUM` / `HIGH` | a missed expected purchase of at least that severity |

At least one of `min`/`max` is required, `min ≤ max`. Integers only, written plainly (`1.0` and `1e0` are invalid).

## 3. Limits (Upstream, `CAMPAIGN_LIMITS`)

Depth ≤ 4, nodes ≤ 32, children ≤ 8, input ≤ 8192 characters, JSON nesting ≤ 16, validity `[validFrom, validUntil)` non-empty and ≤ 366 days. Duplicate keys are rejected.

## 4. Decoder (Upstream)

The portal ships a port of `decodeCampaign` in `packages/shared` and runs every campaign it emits through it. Rejection reasons: `TOO_LARGE`, `TOO_DEEP`, `DUPLICATE_FIELD`, `MALFORMED_JSON`, `UNSUPPORTED_VERSION`, `UNKNOWN_FIELD`, `MISSING_FIELD`, `UNKNOWN_OPERATOR`, `INVALID_VALUE`, `CONSTRAINT_VIOLATION`. The port must reproduce every decode case in `reference/ox-agent/golden/campaigns.json`.

The portal does **not** port the evaluator for use on real data. It may use it only for the builder's "test on fictional profiles" feature.

## 5. Portal privacy checks (Portal-only)

The prototype review found that a narrow rule turns a campaign ID in a lead into a fact about the customer, e.g. `eventCount D30 min 7 max 7` reveals an exact purchase count. Upstream has no minimum widths. Until it does (open question Q1), the portal's builder refuses to submit a rule that contains:

| Check | Placeholder threshold |
|---|---|
| `eventCount` range with both bounds | `max − min ≥ 2` (at least 3 values) |
| `daysSinceLastPurchase` range with both bounds | `max − min ≥ 6` (at least 7 days) |
| `daysSinceLastPurchase` with only `max` | `max ≥ 7` |
| Overlapping active campaigns that partition customers into narrow bands | warning only |

These are checks in the merchant's own tool, **not a security boundary**: a merchant could still submit a narrow rule by other means. The real control belongs in OX's catalog review or the phone's decoder.

## 6. Distribution (Proposal)

Upstream's catalog lists only campaign **IDs** per partner; how campaign definitions reach phones is not yet designed. In this build the portal submits the JSON to OX (the API stores it as "Submitted"), and `catalog-tool` can bundle approved campaigns with a dev catalog for the phone simulator. Flagged as P5 in [decisions](decisions.md).

## 7. Templates (Portal-only, decision B10)

`packages/shared/src/campaigns/templates.ts` holds six campaign templates in plain merchant language (for example "Welcome a new regular", "Win back someone you haven't seen in a while", "Thank your most loyal customers"), each with one question and a few fixed answers, plus five offer templates with `{business}`, `{expiry}` and `{code}` placeholders. `packages/shared/test/templates.test.ts` checks that every template, with every answer and every duration, passes the upstream decoder and the privacy checks in §5, and that every offer template passes the offer checks. A template's start date becomes the campaign's `validFrom` (its scheduled start); no new field is added to the format.
