---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(console): a reloaded user turn draws the person's words and their attachments, and is sent to the agent again as it was first sent

Clause-②: no
Metadata-protocol: none

After a reload, a user turn that carried an attachment drew the text the agent read: the person's words, the model note and one `[Attached file …]` line per file, joined, with no image or file chip. The conversation store now keeps the turn as sent beside that text (cloud#5401, returned as `AiMessageSchema.parts`), and the console draws from it:

- server history: a user row's `parts` are rebuilt into the turn's words, its marked model note and one `file` part per stored attachment (`storedUserTurnParts`); a part with no stored-file id, an address the bubble may not draw, or any other type is left out. A row without `parts` (stored before) draws its `content` as before;
- the message cache keeps a user turn's files, model note and local attachments, so a cache restore draws the same bubble;
- a restored user turn carries `attachments`, `localAttachments` and the new `modelNote`, and the chat store is seeded from them with the send's own builder (`userTurnPartsOf`), so the bubble draws them and the agent is sent the turn again as it was first sent.
