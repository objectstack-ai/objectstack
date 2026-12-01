---
'@objectstack/spec': minor
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(chat): a Continue control under an answer whose stopped turn the server can carry on

Clause-②: yes (widening)
Metadata-protocol: added

An ask turn that stops on a limit answers with what it read so far. When the server can carry that turn on, the chat now offers Continue under the answer; pressing it streams the rest of the answer into the same turn, with no new user message.

- `@objectstack/spec`: `TurnEndSchema` and `TURN_END_PART_TYPE` (`data-turn-end`) in `/ai` — `{ reason, wrapUp, resumable, resumesLeft, turnId }`, closed. The chat request (`AiChatRequestSchema`) gains an optional `resume: { turnId }`, closed (a resume names its turn itself, so the request's top-level `turnId` is not read on it, and the resume stream's `start` carries the request's `messageId` or none), and a stored conversation message (`AiConversationMessageSchema`) an optional, nullable `turnEnd`. All three are additions; nothing an existing producer or caller sends changes meaning.
- `@object-ui/plugin-chatbot`: the message mapper reads the `data-turn-end` part through `TurnEndSchema` onto `ChatbotEnhancedMessage.turnEnd` (a part the schema refuses is no turn end; the newest part wins). `ChatbotEnhanced` takes `onResumeTurn(turnId)` and draws Continue under the conversation's last answer when its turn end is resumable with resumes left, nothing streams and the view is interactive. `useObjectChat` returns `resumeTurn(turnId)` in API mode, which sends `resume: { turnId }` with the conversation as it stands and no top-level `turnId`. The turn end is a kept data part (`STORED_ANSWER_DATA_PARTS.turnEnd`), so it survives the store rebuild.
- `@object-ui/app-shell`: the console's ask chat passes `resumeTurn` through, and a reload keeps Continue — from server history (the message's stored `turnEnd`) and from the message cache.
- `@object-ui/i18n`: the `chatbot.continueTurn.*` strings, in every locale.

The server half — accepting `resume`, rebuilding the turn and sending `data-turn-end` — is the AI service's; until it sends the part, nothing is drawn.
