# PR-015 implementation report

Implemented on 30 October 2026 on `claude/pr-015-sms-agent`, stacked on `claude/pr-014-agent-conversation` (PR-014, open at the time). It follows [the plan](PR-015-plan.md) and the user's decisions:

- two-way SMS;
- with the user's own number;
- in release builds, for sideloading;
- opt-in with no extra limits.

## Implemented

- **Privacy Gate.** Adds purpose `AGENT_MESSAGE_DELIVERY`, destination `USER_SMS`, payload `AGENT_MESSAGE`, protocol `SELF_SMS_V1`, consent scope `SELF_MESSAGING`, and reasons `OPT_IN_REQUIRED` / `SELF_MESSAGING_OPT_IN`.
  - **Allowed:** a send only with an active `SELF_MESSAGING` consent for exactly this purpose, destination and payload, and no campaign ID.
  - **Denied:** missing, revoked, future-dated, local-preview, exact-delivery or mismatched consent.
  - **Never widened:** the opt-in authorizes no other payload or destination, and no merchant delivery. Restricted payloads are still denied first.
- **Storage v5.**
  - `agent_messages.smsSentAt`.
  - `sms_consents` receipts. The number is ciphertext bound to the receipt ID; opting out clears it and keeps the receipt.
  - Explicit `MIGRATION_4_5`.
- **`domain:agent`.** `SelfMessagingRepository`, `SmsSender`, `PhoneNumbers` and `AgentSms`.
  - **Matching:** numbers match with or without a country code, when their digits are equal or, at 8+ digits, their last 8 digits are equal.
  - **Opt-in:** confirmed by a tagged SMS, which also appears in the conversation.
  - **Outbound:** nudges and digest lines created since the opt-in, each sent once, stopping at the first failure so the next trigger retries.
  - **Inbound:** only from the opted-in number. Tagged echoes are ignored, `STOP` opts out, anything else is answered by SMS.
- **`platform:sms` (new).**
  - `AndroidSmsSender`: multipart, refuses without the permission.
  - `AgentSmsReceiver`: `SMS_RECEIVED`, guarded by `BROADCAST_SMS`, joins parts per sender.
  - `SmsRuntimeOwner`; `SmsPermissions` (including a telephony-support check); `SmsGate` (the only code that enables `SELF_SMS_V1`).
  - Manifest: `SEND_SMS`, `RECEIVE_SMS`, and optional telephony.
- **`app`.**
  - **Privacy Center:** "Texts from your agent" with a disclosure (carrier visibility, possible cost, STOP). The number is validated before the system prompt. Shows the masked number when on; turn off at any time.
  - **Inbound:** handled by `SmsInboundWorker`, fed by `AppSmsRuntime`.
  - **Outbound triggers:** the daily habit worker and opening the chat send pending texts, for personal memory only.
  - **Conversation subtitle:** says when messages are also texted.
- **CI checks.**
  - **Permissions:** `SEND_SMS`/`RECEIVE_SMS` only in the `platform:sms` manifest.
  - **Receiver:** must be exactly the protected agent receiver with only `SMS_RECEIVED`, and any other receiver is rejected.
  - **Code:** `SmsManager`/`android.telephony.Sms*` only in `platform:sms`; `SELF_SMS_V1` only in its main sources.
  - **Mutation-tested:** an unprotected receiver, extra `READ_SMS`, an extra intent action, `SmsManager` in app, the SMS protocol in app, and another protocol in `platform:sms`.

## Verified on the emulator

On `PersonalAgent_API_35` (own number `+15551234567`), with the debug APK:

1. **Opt-in:** entered the number in the Privacy Center, tapped "Turn on texts" and allowed the system SMS permission. The Privacy Center showed "On · texting •••• 4567". The tagged confirmation was sent, and it looped back into the inbox because the phone texted itself.
2. **Question:** `adb emu sms send 15551234567 "How am I doing with Coffee Lab?"` (local number form) got one tagged reply: "I'm not following any purchase routines yet." Personal memory is empty until real bank sources are enabled. The tagged echoes were ignored, so there was no loop.
3. **Stranger:** a text from `15559990000` got no reply.
4. **STOP:** `STOP` turned texts off. The next question got no reply, and the Privacy Center showed texts off with the number removed.
5. **In-app thread:** the same exchange appears in the conversation ([screenshot](screenshots/PR-015-sms-conversation.png)).

## Tests

- **`PrivacyGateTest` (16):** the SMS consent rules. The consent-isolation test now asserts a foreign consent never widens any decision, and exact equality for purposes that never read consent. While writing it, the matrix caught a grouping bug in my own change, where explanation facts briefly mapped to the SMS protocol; it was fixed before commit.
- **`AgentSmsTest` (8):**
  - texted once, tagged and audited;
  - nothing without an opt-in, from before it, or for in-app answers;
  - gate denial, audit failure and send failure send nothing, and retry later;
  - inbound answered;
  - local number form, stranger, echo, blank;
  - `STOP`;
  - opt-in confirmation and invalid numbers;
  - phone normalization;
  - the opt-in never covers other payloads.
- **Repository contract (host and device):** encrypted receipts, re-opt-in, opt-out clears ciphertext; unsent ordering and `since` boundary; sent once.
- **Schema contract (host and device):** every path to v5; 4→5 keeps conversation rows; v6 rejected without data loss.
- **App tests:**
  - `DependencyInjectionTest`: exactly `SEND_SMS` + `RECEIVE_SMS` (never `READ_SMS`) and the `BROADCAST_SMS`-guarded receiver, in both variants;
  - `HabitWorkerTest`: delivery runs through the real `AgentSms`.

## Validation

Run locally on macOS (arm64, Temurin 17.0.20.1, Gradle 8.13, `ANDROID_HOME` set):

- `./gradlew checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest :data:observations:assembleDebugAndroidTest :data:merchants:assembleDebugAndroidTest`: **BUILD SUCCESSFUL**.
  - 216 host test executions: 0 failures.
  - The new `5.json` schema export is committed.
  - Lint first flagged the missing optional-telephony feature and an API-33-only constant; both were fixed properly, not suppressed.
- **Merged manifests:** release requests `SEND_SMS` and `RECEIVE_SMS` and no `INTERNET`; debug additionally has `INTERNET` for the loopback model.
- `./gradlew --no-parallel --max-workers=2 :app:connectedDebugAndroidTest :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest`: **BUILD SUCCESSFUL**, 37/37 passed.
- **`./gradlew spotlessCheck` could not run locally** (the same environmental ktfmt failure as in [PR-010](PR-010-report.md)). Files were formatted with standalone ktfmt 0.58 `--kotlinlang-style`. CI is authoritative.

## Risks and limits

- **Play policy.** `SEND_SMS`/`RECEIVE_SMS` are restricted. Releasing on Google Play needs an approved exception (or making the app the default SMS handler, which is not appropriate here). Sideloading works.
- **Carrier visibility.** The carrier, and anything with access to the device's SMS store, can read these messages. The Privacy Center says so. Each message carries at most one merchant's on-screen facts.
- **No extra limits.** As chosen, there are no quiet hours or SMS rate limits beyond the composer's own spacing (at most one nudge a day, one digest a week).
- **Inbound text in WorkManager.** An inbound question waits briefly in WorkManager's local database (at most 2,000 characters) until answered. It is the user's own text, and it also becomes a conversation message.
- **Number matching.** The last-8-digit rule could match two different numbers that share their last 8 digits. Only the opted-in number is answered, and only with that user's own memory.
- **Empty personal conversation.** It stays quiet until real bank sources are enabled. The sample is never texted.
