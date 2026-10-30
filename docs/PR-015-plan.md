# PR-015 — Two-way SMS with your agent

Recorded before implementation. It builds on PR-014 (the in-app conversation core) and is stacked on its branch until that merges.

## Architecture change approved by the user (30 October 2026)

- **Permissions:** release and debug builds may request `SEND_SMS` and `RECEIVE_SMS`.
  - Google Play restricts these to default SMS apps or approved exceptions, so this ships for **sideloaded builds**. Play distribution needs a policy exception or a different channel.
- **Recipient:** the agent texts **the user's own number** only, two-way.
  - Your number is stored encrypted on the device.
  - Every agent text starts with the tag `[OX] `, so the app can tell its own echoed messages from your replies.
- **Opt-in, no limits:** SMS is **off by default** and turned on in the Privacy Center. Once on, every nudge and digest line is texted when created. There are no quiet hours or extra rate limits; the composer's own rules still apply (at most one nudge a day, at most one digest a week).
- **Turning it off:** replying `STOP` or tapping "Turn off" in the app ends it.
- **Carrier visibility:** the carrier can read message content. The Privacy Center states this.

## Design

- **Privacy Gate (`domain:privacy`).** New purpose `AGENT_MESSAGE_DELIVERY`, destination `USER_SMS`, payload `AGENT_MESSAGE` (one validated agent message about at most one merchant), protocol `SELF_SMS_V1` and consent scope `SELF_MESSAGING`.
  - **Allowed only with:** an active `SELF_MESSAGING` consent for exactly this purpose, destination and payload, and no campaign ID.
  - **Denied:** local-preview, exact-delivery, revoked, mismatched or missing consent.
  - **Unchanged:** restricted payloads stay denied first.
  - **Enablement:** the protocol may be enabled only in `platform:sms` main sources, enforced by CI.
- **Storage (`core:database` v5):**
  - `agent_messages.smsSentAt`.
  - `sms_consents` receipts: phone ciphertext bound to the receipt ID, `grantedAt`, `revokedAt`. Opting in again creates a new receipt; turning off clears the ciphertext and keeps the receipt.
  - Explicit `MIGRATION_4_5`.
- **`domain:agent`.** `SelfMessagingRepository` and `AgentSms`.
  - **Outbound:** every proactive (nudge or digest) agent message created after the active opt-in and not yet sent passes the audited gate, is sent with the tag, and is marked sent. A send failure stops the batch so the next trigger retries.
  - **Inbound:** accepted only from the opted-in number. Tagged echoes are ignored, `STOP` opts out, and anything else is asked as a question; the answer is texted back.
  - **No resending:** in-app answers and history from before the opt-in are never texted.
- **`platform:sms` (new).**
  - `AndroidSmsSender` (`SmsManager`, multipart).
  - `AgentSmsReceiver`: `SMS_RECEIVED`, exported only to the system via `BROADCAST_SMS`. It hands off to the app through `SmsRuntimeOwner`, and the app queues work.
  - The manifest declares the two permissions.
- **`app`.**
  - **Privacy Center:** a number field, a runtime permission request, a confirmation text, and turn off.
  - **Sending:** the daily worker and opening the chat send pending messages.
  - **Inbound:** a worker answers inbound SMS.
  - **Sample:** the sample conversation is never texted.

## CI checks

- **Permissions:** `SEND_SMS`/`RECEIVE_SMS` may appear only in `platform/sms/src/main/AndroidManifest.xml`. Its receiver must be the agent receiver, exported, guarded by `BROADCAST_SMS` and filtered to `SMS_RECEIVED`.
- **Protocol:** `EgressProtocol.SELF_SMS_V1` may appear only in `platform/sms/src/main`.
- **Unchanged:** the existing internet and protocol rules.

## Tests

- **Gate:** the matrix plus SMS consent rules.
- **Migrations:** 4→5 and every earlier path.
- **Repository:** sent tracking, consent receipts and encryption.
- **`AgentSms`:**
  - opted out: nothing is sent;
  - only proactive messages since the opt-in are sent, tagged, each once;
  - a gate denial or audit failure sends nothing;
  - a send failure is retried later;
  - a foreign number and a tagged echo are ignored;
  - `STOP` opts out;
  - a question is answered by SMS.
- **Merged manifest:** the SMS permissions are present in both builds, `INTERNET` still only in debug.
- **Emulator:** an inbound question via `adb emu sms send`, and an outbound reply checked.

## Non-goals

Other recipients, MMS/RCS, notifications, quiet hours, sample delivery, Play policy submission.
