# PR-014 implementation report

Implemented on 30 October 2026 on `claude/pr-014-agent-conversation`, branched from `main` at `d3ef811` (after PR-013 merged). This is the conversation core the user chose to build before SMS delivery (see [the plan](PR-014-plan.md)). It adds no permission, networking or SMS code.

## Implemented

- **`core:database` v4.** Adds `agent_messages`.
  - **Provenance:** a merchant-bound agent message is an `AGENT_MESSAGE` derived record (`derivedId` cascades from `derived_records`) with provenance edges to live observations.
  - **Deletion:** deleting an observation (through the existing `invalidate` cascade) or a merchant removes the message. Recomputation (`clearAnalysis`) does not.
  - **Idempotency:** a unique `topic` makes proactive messages idempotent.
  - **Atomic append:** `GraphTransactions.appendAgentMessages` rejects missing or deleted evidence.
  - **Migration:** explicit `MIGRATION_3_4`.
- **`domain:agent` (new, pure JVM).** `AgentMessage`/`AgentMessageDraft`, `AgentComposer`, `AgentConversation` and `AnswerPhraser`; see `domain/agent/README.md` at tag `android-mvp-final`.
- **`data:relationships`.** `RoomAgentConversationRepository`, ordered by time and then insertion order.
- **Privacy Gate and model.**
  - Payload class `QUESTION_WITH_FACTS` (the user's question plus one merchant's on-screen facts) under the existing debug-only `LOCAL_MODEL_EXPLANATION_V1`.
  - `ModelRouter.answer` truncates the question to 280 characters, prompts for second-person answers, and validates output like summaries (no links, no numbers absent from the facts, at most 400 characters).
  - Release builds still have no model.
- **`feature:conversation` (new).** A chat screen.
  - Agent messages appear on the left: "Routine change" for nudges, "Weekly summary" for the digest, and model-phrased answers footnoted.
  - Your messages appear on the right.
  - An input box has a 500-character limit.
- **`app`.**
  - **Entry point:** a "Message your agent" button on the timeline.
  - **Refresh triggers:** opening the chat refreshes the active conversation, and the daily habit worker refreshes personal memory after successful recomputation.
  - **Sample data:** the debug Coffee Lab sample has its own conversation in the sample database at its fixed evaluation time.
  - **Model rewording:** the local model rewords answers only after you ask.

## Verified on the emulator

On `PersonalAgent_API_35`, with `fm serve` running and `adb reverse tcp:1976 tcp:1976`, opening the Coffee Lab sample conversation showed:

- the nudge "It's been 35 days since your last Coffee Lab purchase. You usually buy there about every 7 days.";
- the digest header and one Coffee Lab digest line.

Asking "How am I doing with Coffee Lab?" returned an answer phrased by the on-device `system` model that passed validation and is labelled as model-phrased ([screenshot](screenshots/PR-014-agent-conversation.png)).

## Tests

- **`AgentConversationTest` (6):** nudge severity order, 24-hour spacing and per-event dedupe; no proactive messages from unreliable evidence; digest order, limit, 7-day spacing and one merchant per message; matching (no match, most specific name, word fallback, weak evidence); the phraser is consulted only after grounding; ambiguity; model-phrased labelling; draft invariants.
- **`RepositoryContract`** (host and device): ordering, topic idempotency, survival across recomputation, deletion of a message when its evidence is deleted, and atomic rejection of deleted evidence.
- **`SchemaContract`** (host and device): 1→4, 2→4 and a new 3→4 test preserving merchants and consent receipts; unsupported v5 rejected without data loss.
- **Gate:** `PrivacyGateTest` covers the matrix and the question payload.
- **`ModelRouterTest`:** a new answer test covers question truncation, payload class and audit, blank questions, invented numbers and denial.
- **`HabitWorkerTest`:** the agent refreshes only after successful recomputation.
- **`IntelligenceJourneyContract`:** it now waits for timeline content instead of for the loading text to vanish. The new entry button pushed that text below the small test viewport, where the lazy list never composes it, so the old wait passed before the sample had loaded.

## Validation

Run locally on macOS (arm64, Temurin 17.0.20.1, Gradle 8.13, `ANDROID_HOME` set):

- `./gradlew checkArchitecture checkRepository test lint assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :core:database:assembleDebugAndroidTest :data:relationships:assembleDebugAndroidTest :data:observations:assembleDebugAndroidTest :data:merchants:assembleDebugAndroidTest`: **BUILD SUCCESSFUL**.
  - 201 host test executions: 0 failures.
  - The new `4.json` schema export is committed.
- `./gradlew --no-parallel --max-workers=2 :app:connectedDebugAndroidTest :core:database:connectedDebugAndroidTest :data:relationships:connectedDebugAndroidTest :data:observations:connectedDebugAndroidTest :data:merchants:connectedDebugAndroidTest`: **BUILD SUCCESSFUL**, 35/35 passed.
- **`./gradlew spotlessCheck` could not run locally** (the same environmental ktfmt failure as in [PR-010](PR-010-report.md)). Files were formatted with standalone ktfmt 0.58 `--kotlinlang-style`. CI is authoritative.

## Limits and next slice

- **Personal memory starts empty:** it holds no relationships until real bank sources are enabled, so the personal conversation stays quiet until then. The sample shows the full behavior.
- **No notifications:** the agent speaks only in-app until PR-015.
- **PR-015 (SMS):** see the open points in [the plan](PR-014-plan.md#pr-015-open-points-sms-transport). They are permissions and Play policy, carrier visibility, self-messaging loops, and a Privacy Gate destination with exactly one merchant per message.
