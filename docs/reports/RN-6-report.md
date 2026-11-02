# RN-6 implementation report: Apple Pay recording and "Building your memory"

Implemented on 1 November 2026 on `claude/rn-6-wallet`, branched from `main` after RN-5 (PR #17) merged. It follows slice RN-6 of the [iOS plan](../ios-architecture-plan.md): a real Apple Pay purchase becomes an observation. Bank text messages moved to **RN-6b**, which needs RN-7's on-device model and redacted sample texts (see the owner decision below).

## Owner decisions recorded here (1 November 2026)

- **Bank text messages: the model proposes, deterministic rules decide.** Guardrail 2 in [`AGENTS.md`](../../AGENTS.md) now records this. The optional on-device model may *propose* a purchase from a forwarded bank text message. It counts only after deterministic validation:
  - each value must appear in the message;
  - the currency must be known;
  - the message must use purchase wording, with no refund or pending signals.
  
  A validated proposal is stored at reduced confidence or after you confirm it. Without the model, or when validation fails, the message stays unresolved.
- **No backfill is possible on iOS.** No app can read past Apple Pay purchases, Wallet history, messages or other apps' notifications, and the app now says so. Memory builds from setup onward. The realistic route to past history is a user-initiated import, such as a bank statement export, in a later slice once the banks are known.

## Implemented

- **`core/transactions/wallet.ts`** (pure TypeScript): the `WALLET_SHORTCUT` validator for the fields Shortcuts hands over.
  - **Amounts:** "€4.20", "4,20 €" (with no-break or narrow no-break spaces), "EUR 1,234.56", "1.234,56 EUR" and "£12". Number formats are the Kotlin parser's three.
  - **Currencies:** EUR, USD and GBP. A bare "$" stays unresolved, because many currencies use it.
  - **Not purchases:** negative and zero amounts (refunds and card checks).
  - **Merchant names:** must have 2 to 160 characters, including a letter.
  - **Unusual input** is left unresolved, never coerced. Confidence is 0.98, as for the Kotlin parser.
- **`intents/`**, an Expo inline module compiled into the app target, which App Intents require. It needs no new dependency; the alpha `expo-app-intents` was not used.
  - **`RecordApplePayPurchaseIntent`:** the "Record Apple Pay purchase" action. It takes a Merchant and an Amount, runs without opening the app, and never asks for the card name.
  - **`WalletInbox`:** a durable JSON inbox holding only those structured fields, so a purchase made while the app is closed is not lost.
    - **Location:** inside the Life Graph directory, so it is excluded from backups, with Data Protection `completeUntilFirstUserAuthentication`.
    - **Bounded** to 500 entries.
    - **Delivery:** the app records each entry at most once, by invocation ID, then removes it.
  - **`OxIntentsModule`:** `pendingPurchases`, `removePurchases`, and an `onPurchase` event while the app is running.
- **`data/purchases.ts`** (`PurchaseRecorder`), the iOS counterpart of Kotlin `RoomPurchaseSink`:
  - **Recording:** stores a `WALLET_SHORTCUT` observation. It is idempotent per invocation, and a purchase you deleted is never recreated.
  - **Resolution** uses the deterministic resolver unchanged.
  - **New places:** an exact name alone scores 0.70 ("tentative"), so a merchant never seen before is held as a **new place** and stays unresolved (guardrail 7) until you confirm it.
    - **"I shop here"** creates the merchant with a **user-confirmed alias**, so that place and every later purchase there resolve with confidence 1, and recomputes the relationship from all of its purchases.
    - **"Not a place I shop"** deletes those purchases; deletion propagates as usual.
  - **`progress()`** returns the purchases recorded, the last purchase, the new places, and confirmed merchants still learning a routine (4 purchases at a steady pace).
- **Model:** `SIGNAL_SOURCES` gains `WALLET_SHORTCUT`, a deliberate divergence from the Kotlin enum. The stored column is text, so the Kotlin v5 schema is unchanged.
- **State:**
  - Wallet purchases are ingested on launch, on every return to the foreground, on the intent's event, and in the daily background check, before habits are recomputed and the agent refreshes.
  - The provider exposes the progress snapshot, `confirmPlace` and `dismissPlace`.
- **Screens:**
  - **"Building your memory" card** on the personal timeline: the count and last purchase, new places to confirm or dismiss, merchants still learning, a button for setting up Apple Pay recording, and an honest "from setup onward" note.
  - **Apple Pay recording** (`/wallet-setup`): step-by-step setup that covers both the iOS 27 and the iOS 17–26 Shortcuts editors, plus "Open Shortcuts".
  - **Privacy Center:** the Sources section now describes Apple Pay recording.
- **CI:** `scripts/check_mobile.py` now also scans `mobile/intents/` for networking and dynamic-code APIs. ESLint's monochrome rule now also covers `src/components/`.

## Tests

- **`wallet.test.ts`** (25 cases): every amount format, currency rules, refunds and zero amounts, merchant bounds, oversized fields and invalid times.
- **`purchases.test.ts`**, against the real SQLite schema:
  - six purchases under two spellings are held as one new place;
  - confirming builds one relationship from all six, and a seventh resolves directly;
  - confirming twice is harmless;
  - the progress counts are correct;
  - re-recording is idempotent, and a deleted purchase is never recreated;
  - dismissing a place deletes only its purchases.

## Validation

- **iPhone 18 Pro simulator (iOS 27.2)**, development build after a clean prebuild:
  - **Discovery:** Shortcuts lists **"Record Apple Pay purchase"** under OX Agent, so App Intent metadata is extracted from the inline module.
  - **Recording:** running it with "EUR 4.20" at "Coffee Lab" while the app was in the background queued the purchase. The running app received the event, validated it, stored a `WALLET_SHORTCUT` observation (`amount_minor` 420, EUR), and emptied the inbox, which was checked directly in the app container.
  - **Timeline:** showed "1 Apple Pay purchase recorded" and Coffee Lab as a new place. **"I shop here"** moved it to "Learning", 1 of about 4 purchases, and gave it a timeline card.
  - **Setup screen:** checked through the deep link `oxagent:///wallet-setup`.
- **Not verified in the simulator:**
  - **The Wallet "Transaction" trigger:** the simulator has no Apple Pay, so the action was run by hand with typed values.
  - **The intent with the app fully closed:** iOS launches the app in the background, and the inbox then holds the purchase until JavaScript runs. Check this on a device.
  - **Shortcuts' amount format on the device's locale:** the validator covers the common formats, and unrecognised ones stay unresolved.
- `cd mobile && npm run check`: typecheck, lint and Jest (14 suites, 89 tests) pass. `python3 scripts/check_mobile.py` passes.

## Next

- **RN-6b:** bank text messages through a Shortcuts message automation. It needs RN-7's `ox-foundation-models` for proposals, and two or three redacted texts per bank for validation tests.
- **On the owner's iPhone,** which needs a signing team: set up the real Wallet automation and make one Apple Pay purchase.
