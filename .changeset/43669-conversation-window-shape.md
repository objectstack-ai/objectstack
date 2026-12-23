---
'@objectstack/spec': patch
---

feat(spec): a chat can say from which message on the assistant sees the conversation

Clause-②: yes
Metadata-protocol: none

`@objectstack/spec/ai` gains `ConversationWindowSchema`, its type `ConversationWindow` and the constant `CONVERSATION_WINDOW_PART_TYPE` (`data-conversation-window`). The shape is closed and holds one value, `firstMessageId`: the id of the first message the assistant sees directly.

It is declared in two places. A chat turn that cut the history sends it as a data part of its stream, with the id the client gave the message. `AiConversationSchema` has it as the optional `conversationWindow`, for `GET /api/v1/ai/conversations/:id`, with the id of the stored row; the other conversation routes leave it out. It is absent when nothing was cut, never null.

Only the shape is new: no server sends it yet and the console does not draw it yet. A conversation without the field parses as before.
