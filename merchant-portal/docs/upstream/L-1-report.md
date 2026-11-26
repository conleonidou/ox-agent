# L-1 implementation report: local merchant subscriptions and lead review

Implemented on 1 November 2026 on `claude/l-1-subscriptions`, branched from `main` after the redesign (PR #21). It is slice L-1 of the approved [lead delivery plan](../lead-delivery-plan.md) and ports the Android lead preview (PR-009) to the iPhone. **It adds no networking: nothing can reach a merchant.**

## Implemented

- **`core/leads`** (pure TypeScript), ported from Kotlin `MerchantLeadMatcher` and `LeadReview`:
  - **`matchLead`:** a partner subscription is offered only when the merchant is that partner, the evidence passes `LocalEvidence` (confidence at least 0.8, consistent provenance, no synthetic data in personal memory), and there were at least 4 purchases in a year.
  - **`leadHash`:** SHA-256 over the length-prefixed `LOCAL_PREVIEW_ONLY_V1` review (recipient, purpose, exact text, sample flag). It is the binding for both the receipt and the ciphertext.
  - **`localPreviewRequest`.**
- **`core/sha256.ts`:** SHA-256 in pure TypeScript, so the core needs no platform API. It is checked against the FIPS test vectors.
- **`modules/ox-crypto`** (Swift), the `SummaryCipher` planned in the iOS plan:
  - AES-256-GCM via CryptoKit, with the review hash authenticated as associated data;
  - the key is created on first use and kept in the Keychain as `AfterFirstUnlockThisDeviceOnly`, not synchronizable, so it is not in iCloud Keychain or backups and never reaches JavaScript.
- **`data/leads.ts` (`LeadConsentRepository`),** ported from `RoomLeadConsentRepository`, on the existing Kotlin v5 `lead_consents` table:
  - **Opt-in** requires the hash of the exact reviewed text and passes the Privacy Gate as `LOCAL_PREVIEW` → `LOCAL_ONLY`.
  - **Audit:** the decision and its payload-free audit row are written in the same transaction, so a denied or unauditable decision rolls back everything.
  - **Receipts:** one active receipt per merchant and partner. Editing replaces it, and a withdrawn grant is never silently reactivated.
  - **Withdrawal** clears the ciphertext and records `CONSENT_WITHDRAWN`.
  - **Integrity:** reading checks each active summary against its hash.
- **Deletion propagates (guardrail 8):** after "Not my purchase" and on the daily check, an active subscription whose merchant no longer qualifies is withdrawn (`withdrawUnmatched`).
- **Partner catalog (`data/partners.ts`):** one fictional partner in the sample (Coffee Lab, as in the Kotlin demo). Personal memory has none until a real partner is signed (plan D7), so **Subscribe appears only in the sample** for now.
- **Screens:**
  - **"Offers from …" card** on a place's detail, shown when the merchant qualifies;
  - **review sheet** (`/lead/[merchantId]`, a native form sheet): recipient, purpose, the exact text (editable, up to 1,000 characters), and a "Nothing is sent" notice. Its buttons are Subscribe, Save changes (disabled until the text changes) and Unsubscribe;
  - **"Subscribed" badge** on home cards;
  - **empty-state fix:** "no longer in your memory" no longer sits under the header.

## Tests

- **Golden parity** with two new Kotlin exporters:
  - `LeadMatchGoldenExport` (`domain:offers`): 288 match decisions across merchant, confidence floor, purchase count, source, provenance mismatch, partner demo flag and memory;
  - `LeadGoldenExport` (`domain:privacy`): 16 review validations and hashes, including emoji, a lone surrogate, Greek text and the 256/1,000-character limits.
- **`leads.test.ts`,** ported from Kotlin `LeadConsentTest`:
  - idempotent opt-in;
  - editing replaces and scrubs the earlier grant;
  - withdrawal scrubs and is never reactivated;
  - the audit holds no summary, hash or receipt ID;
  - a changed review is rejected and tampered metadata is detected;
  - a gate denial or an unauditable decision rolls back;
  - deletion withdraws an unmatched subscription.

## Validation

- `cd mobile && npm run check`: 16 suites and 98 tests pass. `python3 scripts/check_mobile.py` passes. The Kotlin exporters pass their drift check.
- **iPhone 18 Pro simulator,** after a clean prebuild with `ox-crypto`, in the Coffee Lab sample:
  - **Subscribe:** stored receipt `local-consent:c1835c99…`, the same hash the Kotlin reference produced for this review in the golden fixture. The ciphertext was 117 bytes (nonce, text, tag) and no plaintext was stored. One `ALLOW / LOCAL_ONLY_PROCESSING` audit row.
  - **Review subscription:** the summary decrypted through the Keychain key.
  - **Unsubscribe:** the ciphertext was cleared (0 bytes), the receipt revoked and `DENY / CONSENT_WITHDRAWN` audited; the card offered Subscribe again.
- **Not verified:** on a real iPhone (Keychain behaviour after a restart before first unlock), and with a real partner.

## Next

- **L-2:** the `lead.v1` payload and its digest, a `DELETION_REQUEST` payload class, the signed partner catalog and HPKE sealing. No networking.
- **The agent prompting** a subscribed user when a lead is ready (plan §3) comes with delivery (L-4).
- **Archive trigger:** with L-1 at parity, the campaign evaluation port is the last that needs the Kotlin reference.
