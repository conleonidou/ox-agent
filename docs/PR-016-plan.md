# PR-016 — OX Agent notifications with inline reply

Recorded before implementation. PR-015 (two-way SMS) was **closed unmerged** at the owner's decision, for four reasons:

- self-texting shows every message twice;
- Google Play restricts SMS permissions;
- the carrier can read texts;
- the approach cannot work on iOS.

The agent's outside-the-app channel becomes **on-device conversation notifications with inline reply**. The same design ports to iOS communication notifications.

## Architecture change approved by the owner (30 October 2026)

- **Permission:** the app may request `POST_NOTIFICATIONS`, a runtime permission on Android 13+.
- **Opt-in:** agent notifications are **off by default** and turned on explicitly in the Privacy Center. On older Android versions, where no runtime permission exists, the in-app switch is still required.
- **Lock screen:** the notification is private (`VISIBILITY_PRIVATE`) with a public version that says only "New message from OX Agent".
  - Emulator testing showed Android uses that public version only when the phone's **sensitive notifications** setting is off; Android ships with it on.
  - The owner chose to **follow the phone's setting**, rather than `VISIBILITY_SECRET`, which would hide OX Agent from secure lock screens entirely. The Privacy Center explains how to hide content.
- **Stays on the phone:** no networking, no carrier, no server. Notifications are on-device display, not egress, so no Privacy Gate protocol is added.

## Design

- **Storage (`core:database` v5).**
  - `agent_messages.notifiedAt`, with an explicit `MIGRATION_4_5`.
  - The opt-in time is kept in app preferences, so only messages created after it are ever posted.
- **`domain:agent`.**
  - **Repository:** `unnotified(kinds, since)` and `markNotified(id)` on `AgentConversationRepository`.
  - **`AgentNotifications`** (pure), with a `MessagePoster` port:
    - **Proactive messages:** posts nudges and digest lines created since the opt-in, each once, stopping at the first failure.
    - **`onReply(text)`:** asks the conversation and posts the answer.
    - Disabled means nothing is posted.
- **`app`.**
  - **`AgentNotificationPoster`:** a `NotificationCompat.MessagingStyle` conversation from the person "OX Agent", built from the recent thread, with:
    - a dynamic conversation shortcut, so it appears in the conversations section;
    - a `RemoteInput` reply action;
    - a channel named "Messages from OX Agent";
    - a private lock-screen version.
    - Tapping it opens the in-app chat.
  - **`AgentReplyReceiver`:** **not exported**, reached only through the app's own mutable `PendingIntent`. It hands the reply to a worker.
  - **Privacy Center:** "Agent notifications" on and off, requesting the permission when needed.
  - **Posting triggers:** the daily habit worker, and opening the chat.
  - **Debug only:** the Coffee Lab sample conversation can notify on its own channel, labelled as a fictional sample, so the feature can be tried without real bank data. Release notifies personal memory only.

## CI checks

- **Permissions:** `POST_NOTIFICATIONS` is allowed only in `app/src/main/AndroidManifest.xml`; all other permission rules are unchanged.
- **Receivers:** any receiver in source manifests must be the app's reply receiver, declared non-exported.

## Tests

- **Migrations:** 4→5 and every earlier path; v6 rejected.
- **Repository:** notified tracking.
- **`AgentNotifications`:**
  - disabled: nothing posted;
  - only proactive messages since the opt-in, each once;
  - a post failure retries later;
  - a reply is asked and answered;
  - blank replies are ignored.
- **Merged manifest:** `POST_NOTIFICATIONS` present; the reply receiver is not exported; no SMS permissions.
- **Robolectric:** the posted notification is a messaging-style conversation with a reply action, private visibility and a content-free public version.
- **Emulator:** opt-in with the system permission prompt, a nudge in the shade, an inline reply answered, and the lock-screen text checked.

## Non-goals

SMS, WhatsApp, bubbles, quiet hours, iOS implementation (design only).
