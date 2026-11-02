# RN-5 implementation report: the agent, chat and local notifications with inline reply

Implemented on 1 November 2026 on `claude/rn-5-agent`, branched from `main` after RN-4 (PR #16) merged. It follows slice RN-5 of the [iOS plan](../ios-architecture-plan.md) and reproduces the Android PR-014 conversation and PR-016 notifications on iOS. It adds no networking, no push registration and no new npm dependency.

## Implemented

- **`core/agent`** (pure TypeScript), ported from Kotlin `domain:agent`:
  - **`composer.ts`** (`AgentComposer`): deterministic nudges (at least `MEDIUM` severity, at most one a day, never twice for one negative event), the weekly digest (a header plus up to five one-merchant messages, at risk first), and question matching (full name, most specific wins; otherwise every word of 4+ letters). Ambiguous, unmatched and weak-evidence questions get the reference wording.
  - **`evidence.ts`** (`LocalEvidence`): the 0.8 confidence floor, provenance consistency and the synthetic-evidence rule.
  - **`conversation.ts`** (`AgentConversation`) and **`notifications.ts`** (`AgentNotifications`): refresh and ask; post each nudge, digest line and note once after the opt-in, stop at the first failure so the next trigger retries, welcome once per opt-in, and answer replies.
  - **No model:** answers are always the composer's own text. The `phrased` parameter is kept for the RN-7 `ModelRouter`.
  - **`IntelligenceEntry`** moved from `data/` to `core/model.ts`, since the core now consumes it; `data/repositories.ts` re-exports it.
- **`modules/ox-notifications`** (new Swift Expo module):
  - **Local notifications only:** `UNUserNotificationCenter` requests posted by the app. There is no push registration, no `aps-environment` entitlement and no network code. `expo-notifications` was not used because it bundles push-token registration through Expo's servers.
  - **Inline reply:** a category with a `UNTextInputNotificationAction` ("Reply"), which does not open the app. Replies and taps are queued natively until JavaScript has answered, then iOS is told the response finished (at most 25 seconds).
  - **Lock screen:** follows iOS **Show Previews**, as the owner chose in PR-016. With previews hidden, iOS shows "OX Agent" and "New message from OX Agent".
  - **Opt-in time:** kept in `UserDefaults`, like Android's app-private preference, so the Life Graph schema stays at Kotlin v5.
  - **Daily check:** a `BGAppRefreshTask` (`com.personalagent.oxagent.daily`, `UIBackgroundModes: fetch`) replaces Android's daily `HabitRecomputeWorker`: recompute personal habits, refresh the agent, post what is due. iOS decides when it runs. The same check also runs on launch and on every return to the foreground.
- **`state/memory.ts`:** one store and one agent per memory. The sample speaks at its fixed evaluation time and posts its own messages under "OX Agent (sample)", as the Android sample did on its own channel; personal memory posts only messages written after the opt-in.
- **Screens:**
  - **Chat** (`/chat`): agent messages on the left ("Routine change" and "Weekly summary" badges), yours on the right, and a 500-character composer. Opening it refreshes the shown memory's conversation, as on Android.
  - **Timeline:** a "Message your agent" button.
  - **Privacy Center:** "Agent notifications" on and off. The first time it asks for iOS permission; if permission was refused it links to Settings. Turning off removes delivered notifications. A new "Agent messages" section describes when the agent speaks.
  - **`Input`** joins the monochrome UI kit; `Button` dims when disabled.

## Divergences from Android (deliberate)

- **One message per notification.** iOS has no `MessagingStyle` thread without communication notifications, which need a paid-program entitlement (plan §6). Messages are grouped per memory with a thread identifier instead.
- **Posting times.** Android posted from its daily worker. iOS posts on launch, on foreground, after a reply, and when iOS grants the background refresh.

## Tests

- **Golden parity (`agent.golden.test.ts`)** against `mobile/test/golden/agent.json`, written by the new Kotlin `AgentGoldenExport` (`domain:agent`). It covers 237 proactive decisions and 986 question plans and answers:
  - spacing boundaries at 24 hours and 7 days, by role and kind;
  - used topics, severity order, other-merchant negative events, provenance mismatch, the 0.79/0.8 floor, synthetic evidence in personal memory;
  - cadence rounding (12 hours rounds to 1 day, 11.9 hours gives none) and future purchases (0 days);
  - accented and Greek names, punctuation, substrings and word matching, with random memories and histories.
- **Behaviour (`agent.test.ts`):** every case of Kotlin's `AgentConversationTest` and `AgentNotificationsTest`, plus Kotlin-whitespace trimming of questions.
- **Sample conversation (`sample.test.ts`):** against the real SQLite repository, the Coffee Lab sample produces the PR-014 nudge ("It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days."), the digest, and the grounded answer, and refreshing twice adds nothing.

## Validation

- **iPhone 18 Pro simulator** (development build after a clean prebuild with the new module):
  - **Personal chat:** empty state.
  - **Coffee Lab sample chat:** opening it showed the PR-014 nudge ("It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.") and the digest header and line. "How am I doing with Coffee Lab?" got the grounded answer. The composer stays above the keyboard and the list follows new messages.
  - **Privacy Center → Turn on notifications:** showed the iOS permission prompt. After Allow, the nudge, both digest lines and the welcome were posted once each as "OX Agent (sample)", grouped in one stack.
  - **Tapping a notification** opened the app on the sample chat. This is the native queue → JavaScript → navigation path that replies also use.
- **Inline reply not exercised in the simulator.** The simulator's injected touches do not open a notification's haptic-touch preview, so the "Reply" field could not be reached. The reply handling after the native queue (`onReply`: ask, answer, post the answer) is covered by the ported Kotlin tests. Check typing a reply on a device before relying on it.
- `cd mobile && npm run check`: typecheck, lint and Jest (12 suites, 61 tests) pass. `python3 scripts/check_mobile.py` passes.
- **Kotlin:** `./gradlew :domain:agent:test checkArchitecture checkRepository` passes. The new exporter was formatted with standalone ktfmt (`--kotlinlang-style`); CI's `spotlessCheck` is authoritative.

## Limits

- **Empty personal memory.** It stays quiet until RN-6 brings Apple Pay purchases; the sample shows the full behaviour.
- **Background timing** is up to iOS and cannot be tested reliably in the simulator.
- **Not yet on the owner's iPhone,** which needs the owner's signing team.
