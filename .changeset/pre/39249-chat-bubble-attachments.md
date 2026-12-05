---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the AI chat user bubble shows the person's words and the files they attached, not the note written for the model

Clause-②: no
Metadata-protocol: none

A turn sent with attachments used to draw, in the person's own bubble, the line written for the model (`(Files the user attached (1): image.png — sent as files with this message.)`, or its Chinese form), and drew no sign of the files themselves; an image sent with no words showed only that line.

The bubble now draws only what the person typed, plus the turn's files: a stored image as a thumbnail and any other stored file as a chip with its name, each opening the stored file in a new tab. A spreadsheet read in the page is a chip with no link (its bytes never leave the page). A file that was not sent (over the size cap, of a type the chat does not read, or whose upload failed) is a muted chip, with one sentence per reason in the console's language; a spreadsheet that could not be read says so the same way.

What the model is sent is unchanged in substance. A file that was sent is no longer named in the turn's text, because the chat route names each file part to the model itself. The spreadsheet brief and the lines about files that were not sent ride the turn as a separate text part marked as a model note (`MODEL_NOTE_PROVIDER_METADATA`), which the server joins to the turn's text like any other text part and the bubble does not draw.

`@object-ui/plugin-chatbot`: `useObjectChat().sendMessage` takes an optional fourth argument, `ChatTurnExtras` (`modelNote`, `localAttachments`), and a turn with no words now sends when it carries a file part or a model note. `ChatbotEnhancedMessage` gains the optional `attachments` and `localAttachments`. New exports: `MODEL_NOTE_PROVIDER_METADATA`, `LOCAL_ATTACHMENTS_PART_TYPE`, and the types `ChatTurnExtras`, `ChatLocalAttachment`, `ChatLocalAttachmentState`, `ChatMessageAttachment`. `@object-ui/i18n` adds `chatbot.attachment.uploadFailed` and `chatbot.attachment.notRead` to every shipped locale pack.

A reloaded conversation still shows the stored text of the user's turn, which the server keeps as the text parts joined plus one reference line per file; that half is not changed here.
