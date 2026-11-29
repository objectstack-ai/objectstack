---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
---

feat(plugin-chatbot): a member rates an assistant answer with thumbs up / down and an optional note

Clause-②: yes
Metadata-protocol: none

`<ChatbotEnhanced rateAnswers conversationId="…">` draws a thumbs up / thumbs down pair on each finished assistant answer. A thumb opens a short form with an optional note (up to 500 characters); a thumbs-down first shows "A thumbs-down shares this question and your note with your organization's administrators", and nothing is sent until the member presses Send. The answer's stored rating draws pressed, and the member can change or remove it. The control calls the AI service's rating routes, `GET` / `POST` / `DELETE {base}/conversations/:id/turns/:turnId/feedback` (`answerFeedbackApiBase`, default `/api/v1/ai`), through the host's authenticated `apiFetch` when a `SchemaRendererProvider` is mounted.

The control is off unless the host passes `rateAnswers`, and it is never drawn on a `readOnly` transcript (such as another member's shared conversation), without a `conversationId`, while an answer streams, or on an answer with no turn. A turn stored as several assistant messages draws one control, on its last message.

Each message now carries `turnId`, the turn the rating routes address: a live answer takes the id of the user message that started its turn (the `turnId` the chat transport already sends), and a restored message takes the `turnId` its history carried. A host passing restored `initialMessages` to `useObjectChat` hands each message's `turnId` in; a restored message without one gets no control, never a guessed id.

`@object-ui/i18n` adds the `chatbot.answerFeedback.*` labels in every locale.
