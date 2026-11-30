---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

feat(plugin-chatbot): a member saves an answer as a question, their own view, or a report or dashboard widget draft, and runs saved questions again

Clause-②: yes
Metadata-protocol: none

`<ChatbotEnhanced saveAnswers conversationId="…">` draws a Save button on each finished assistant answer whose turn ran an object query (a data tool answered a `source` block). It opens a row of actions under the answer: "Save question", "Save as my view", "Save as report draft" and "Add as dashboard widget draft". Each one names the answer's turn and the tool call whose query it keeps (the turn's last object query): "Save question" calls `POST {base}/saved-questions` with `conversationId`, `turnId` and `toolCallId`, and the other three call `POST {base}/conversations/:id/turns/:turnId/artifact` with `kind` `view`, `report` or `widget` (`answerSaveApiBase`, default `/api/v1/ai`). Nothing is published from the chat: the report and widget results are drafts, and the row says so. When the server refuses draft authoring to the member (`report_authoring_requires_manage_metadata`), the chat says why and no longer offers the two draft actions; any other refusal shows the server's message.

With `saveAnswers`, the composer also opens a "Saved questions" side panel: the member's saved questions, read each time it opens, each one run again (`POST {base}/saved-questions/:id/run`, the fresh result drawn under it) or deleted (`DELETE {base}/saved-questions/:id`).

The actions are off unless the host passes `saveAnswers`, and are never drawn on a `readOnly` transcript, without a `conversationId`, while an answer streams, on an answer with no turn, or on a turn without an object-query `source` (a dataset answer's `provenance` is not one). The Console's AI chat switches them on.

`@object-ui/i18n` adds the `chatbot.answerSave.*` and `chatbot.savedQuestions.*` labels in every locale.
