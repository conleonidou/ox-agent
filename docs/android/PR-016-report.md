# PR-016 implementation report

Implemented on 30 October 2026 on `claude/pr-016-agent-notifications`, branched from `main` at `2d9d1d5`, after PR-014 merged and PR-015 (SMS) was closed unmerged. It follows [the plan](PR-016-plan.md). OX Agent now messages you as an **on-device conversation notification with inline reply**, which gives one copy per message, no carrier, no server, and a design that ports to iOS communication notifications.

## Implemented

- **Storage v5.** `agent_messages.notifiedAt`, with an explicit `MIGRATION_4_5`.
- **`domain:agent`.**
  - **Repository:** `unnotified`, `markNotified` and `recent` on the conversation repository.
  - **`AgentNotifications`,** with `MessagePoster` and `NotificationOptIn` ports:
    - posts nudges, digest lines and notes created after the opt-in, each once, stopping at the first failure so the next trigger retries;
    - `welcome()` on opt-in;
    - `onReply()` asks the question and posts the answer;
    - does nothing while off.
- **`app`.**
  - **`AgentNotificationPoster`.** A `MessagingStyle` thread from the bot person "OX Agent", with:
    - a long-lived dynamic conversation shortcut;
    - a `RemoteInput` "Reply" action (semantic reply);
    - its own channel ("Messages from OX Agent"; debug sample: "OX Agent sample (fictional)");
    - a monochrome status icon;
    - `VISIBILITY_PRIVATE` with a public version reading "New message from OX Agent".
    - **Permission:** checked before posting; it throws when missing, so delivery retries later.
    - **Tap:** opens the chat (the sample's, for sample notifications).
  - **Replies:**
    - `AgentReplyReceiver` is **not exported**, has no intent filter, and is reached only through the app's own mutable `PendingIntent`;
    - `AgentReplyWorker` answers the reply off the main thread.
  - **`AgentNotificationPrefs`.** The opt-in time is kept in app-private preferences. Personal memory posts only messages written after it; the debug sample, which runs on a fixed past clock, posts all of its own.
  - **Privacy Center.** "Agent notifications" on and off. Android 13+ shows the system permission prompt; older versions check the app's system notification switch. Turning on posts a welcome and anything due; turning off cancels shown notifications.
  - **Posting trigger:** the daily habit worker.
- **CI.**
  - **Permissions:** `POST_NOTIFICATIONS` only in the app manifest.
  - **Receivers:** every source-manifest receiver must be the non-exported reply receiver without intent filters.
  - **Mutation-tested:** an exported receiver, an extra SMS permission, and a receiver with an intent filter.

## Lock screen (owner decision)

Testing on the emulator with a PIN showed the following:

- **Default:** Android shows the full private notification on the lock screen, because the phone setting "Sensitive notifications" ships on.
- **Setting off:** the lock screen showed only "OX Agent · New message from OX Agent" ([screenshot](screenshots/PR-016-lock-screen-hidden.png)).

The owner chose to **follow the phone's setting** rather than hide OX Agent entirely (`VISIBILITY_SECRET`). The Privacy Center tells users how to hide content.

## Verified on the emulator

On `PersonalAgent_API_35`, with the debug APK, `fm serve` running and `adb reverse tcp:1976 tcp:1976`:

1. **Opt-in:** Coffee Lab sample → Privacy Center → Turn on notifications brought up "Allow Personal Agent to send you notifications?", and I chose Allow.
2. **The shade:** it showed one conversation from "OX Agent (sample)" with the nudge, the digest lines and the welcome, each **once**, plus a Reply action.
3. **Inline reply:** "Do I still go to Coffee Lab?" appeared under "You". The model-phrased answer ("You don't have recent purchases, but you have had purchases in the past 90 days.") was added to the same thread ([screenshot](screenshots/PR-016-notification-reply.png)).
4. **Lock screen:** as described above.

## Tests

- **`AgentNotificationsTest` (4):** shown once each after the opt-in; nothing while off or for earlier history; failures retry; welcome (idempotent per opt-in), inline reply answered, blank reply ignored.
- **`AgentNotificationPosterTest` (3, Robolectric, both variants):** channel, private visibility, a content-free public version, a MessagingStyle thread with agent and user turns, the Reply remote input, and the shortcut; refusal without the permission; the sample's own channel.
- **`DependencyInjectionTest`:** `POST_NOTIFICATIONS` is requested, there are no SMS permissions, and the reply receiver is not exported. The existing check that `INTERNET` appears only in debug is unchanged.
- **Repository and schema contracts (host and device):** notified tracking, thread order, every migration path to v5, v6 rejected.
- **`HabitWorkerTest`:** posting runs through the real `AgentNotifications` (opted out).

## Validation

Run locally on macOS (arm64, Temurin 17.0.20.1, Gradle 8.13, `ANDROID_HOME` set):

- `./gradlew checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest :data:observations:assembleDebugAndroidTest :data:merchants:assembleDebugAndroidTest`: **BUILD SUCCESSFUL**.
  - 217 host test executions: 0 failures.
  - The `5.json` schema export is committed.
  - Lint first flagged `MissingPermission`, because the check was inside a helper, and two `UseKtx` findings. All three were fixed in code, not suppressed.
- **Merged manifests:** release has `POST_NOTIFICATIONS` and no `INTERNET`; debug additionally has `INTERNET` for the loopback model.
- **Device suites:** `./gradlew --no-parallel --max-workers=2 :app:connectedDebugAndroidTest :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest`: **37/37 passed**.
  - The first attempt failed the 3 app UI tests with "No compose hierarchies found". The emulator was asleep on its lock screen after the lock-screen check (`mWakefulness=Asleep`). After waking it, all suites passed.
- **`./gradlew spotlessCheck` could not run locally** (the same environmental ktfmt failure as in [PR-010](PR-010-report.md)). Files were formatted with standalone ktfmt 0.58 `--kotlinlang-style`. CI is authoritative.

## Limits

- **Empty personal memory.** It stays quiet until real bank sources are enabled. Debug builds can notify the fictional sample on a separate, labelled channel; release builds cannot.
- **Posting is daily.** New messages are posted by the daily habit worker, or on opt-in. Messages created while you're in the chat are shown in-app and posted on the next worker run.
- **iOS.** Not implemented. The same design maps to communication notifications with a text-input action.
