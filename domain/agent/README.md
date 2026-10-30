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
- **Notifications (`AgentNotifications`, PR-016).**
  - **Posting:** after you opt in, nudges, digest lines and notes are shown once each as an on-device notification thread, through the `MessagePoster` port.
  - **Replies:** a reply typed into the notification is asked like an in-app question, and the answer is shown in the same thread.
  - **Stays on the phone,** so no Privacy Gate protocol is involved.
  - **Delivery off the phone** (SMS, messaging services) would have to pass the Privacy Gate. The PR-015 SMS attempt was closed unmerged.
