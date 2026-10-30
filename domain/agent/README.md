# domain:agent

The agent's conversation with the user. Pure Kotlin/JVM, and fully functional without a model.

- **`AgentComposer`** decides deterministically what the agent says:
  - **Nudges:** for a negative event of at least `MEDIUM` severity on a relationship that passes `LocalEvidence`. At most one every 24 hours, and never twice for the same negative event.
  - **Weekly digest:** a header plus up to five one-merchant messages, ordered at risk → lapsed → returned → regular → occasional → new.
  - **Answers:**
    - **Matching:** a question is matched to a merchant by its full display name, and the most specific name wins. Failing that, every significant word of a name must appear.
    - **No match or several matches:** the agent asks you to clarify and names no merchant.
    - **Weak evidence:** the agent says so explicitly.
    - **Single reliable match:** a grounded factual answer.
- **`AgentConversation`** runs `refresh()` (nudges and the digest that are due) and `ask(question)`. An optional `AnswerPhraser` may reword a grounded answer, and the message records that it did. The phraser is never consulted for unmatched, ambiguous or weak-evidence questions.
- **Every agent message concerns at most one merchant** and carries its supporting observation IDs. Storage (`RoomAgentConversationRepository`) makes those messages provenance-backed derived records, so deleting their evidence deletes them.
- **SMS (`AgentSms`, PR-015).**
  - **Outbound:** with the user's active opt-in, nudges and digest lines created after the opt-in are texted to their own number. Each text is tagged `[OX] `, passes the audited Privacy Gate (`SELF_SMS_V1`), and is sent once.
  - **Inbound:** texts are accepted only from that number. Tagged echoes are ignored, `STOP` opts out, and anything else is asked and the answer texted back.
  - **Never texted:** history from before the opt-in, in-app answers, and the sample. `platform:sms` is the Android adapter.
