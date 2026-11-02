# PR-014 — Agent conversation core (in-app)

Recorded before implementation. The user wants the agent to talk with them through messages, as an intelligent user interface. They chose:

- an external messaging app (**SMS**), including release builds, with **one merchant per message**;
- proactive **nudges plus a weekly digest**;
- **free-form questions**;
- building the **conversation core first** (this PR, in-app and local) and the SMS transport second (PR-015).

This slice therefore adds no permission, no networking and no SMS code.

## Design

- **`domain:agent` (new, pure JVM).**
  - **Model:** `AgentMessage` / `AgentMessageDraft` (role, kind, text, optional merchant, idempotency topic, supporting evidence, whether a local model phrased it).
  - **`AgentComposer`** decides deterministically what the agent says:
    - **Nudges:** for a negative event of at least `MEDIUM` severity on a relationship that passes `LocalEvidence`. At most one nudge per refresh and per 24 hours, never repeated for the same negative event.
    - **Weekly digest:** at most one every 7 days, as a header plus up to 5 one-merchant messages.
    - **Answers:** a question is matched to a merchant by name, deterministically. With no match or several matches, the agent asks the user to clarify and names no merchant. Weak evidence produces an explicit "not enough reliable evidence" reply. Otherwise it gives a deterministic factual answer, which a local model may rephrase.
  - **`AgentConversation`:** orchestrates `refresh()` (proactive messages) and `ask(question)`, using `AgentConversationRepository`, `IntelligenceRepository`, a clock and an optional `AnswerPhraser`.
  - **Every agent message is about at most one merchant.** This is the property PR-015 relies on before anything is sent off the phone.
- **Storage (`core:database` v4).**
  - A new `agent_messages` table. Merchant-bound messages are derived records (`AGENT_MESSAGE`) with provenance edges to their supporting observations and a cascading foreign key.
  - **Deletion propagates:** deleting an observation or merchant removes every message that relied on it, through the existing `invalidate` cascade. Recomputation (`clearAnalysis`) does not touch messages.
  - A unique `topic` makes proactive sends idempotent.
  - Explicit `MIGRATION_3_4`, tested 3→4 and 1→4.
- **`data:relationships`:** `RoomAgentConversationRepository`, atomic append through `GraphTransactions`.
- **Privacy Gate and model.**
  - New payload class `QUESTION_WITH_FACTS`: the user's question plus one merchant's on-screen facts. It may go to the model provider under the existing debug-only `LOCAL_MODEL_EXPLANATION_V1`.
  - `ModelRouter.answer` uses it, with the same validation and fallback.
  - Without the model, answers are deterministic.
- **UI.** A new `feature:conversation` chat screen, opened from the timeline, with the agent on the left and the user on the right. Nudges and digest messages are labelled, as are model-phrased answers.
  - **Refresh triggers:** opening the chat, and the daily habit worker for personal memory.
  - **Sample data:** the debug Coffee Lab sample has its own conversation in its own database at its fixed evaluation time, so the agent can be tried without real bank data.

## Tests

- **Composer:** nudge thresholds, spacing and dedupe; digest spacing, ordering and limit; merchant matching (none, ambiguous, single, weak evidence); deterministic answers; phrased answers; one merchant per message.
- **Repository:** append is atomic and idempotent by topic; ordering is stable; deleting an observation removes dependent messages; recomputation keeps them.
- **Schema:** 3→4 and 1→4 migrations; unsupported v5 is rejected without data loss.
- **Gate and router:** the question payload is allowed only under the explanation protocol, and restricted payloads stay denied.

## PR-015 open points (SMS transport)

- Sending needs `SEND_SMS`; receiving replies needs `RECEIVE_SMS`. Both are dangerous runtime permissions that Google Play restricts to default SMS apps or approved exceptions.
- The carrier sees message content, and messages may incur charges.
- A phone texting itself also receives the agent's own messages, so they must be tagged and ignored.
- Each send must pass the Privacy Gate as a new destination class, with exactly one merchant per message.
