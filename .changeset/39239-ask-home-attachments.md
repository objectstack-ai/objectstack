---
'@object-ui/app-shell': patch
'@object-ui/plugin-chatbot': patch
---

fix(app-shell): the first question box on an app's AI inquiry page (`ai:chat`) takes attachments

Clause-②: no
Metadata-protocol: none

The question box an app's AI inquiry page shows before its first question now takes the same files as the conversation composer: any image, PDF, Word (.doc, .docx), text (.txt) and spreadsheet (.csv, .tsv, .xlsx, .xlsm) files, up to 10 MiB each. A file can be pasted (a screenshot from the clipboard), dropped on the box, or picked with the new attach button beside the send button. The attached files show in the box before the send, each with a remove button, and are sent with the first question, a suggested question included. A question made of a file alone can be sent, as in the conversation. A file the box refuses is named in the same notice the conversation composer shows, with the accepted types or the size limit.

Before, the box took text only: a pasted image was dropped with nothing said, and the only way to send a file was to ask something first and attach it in the conversation.

`@object-ui/plugin-chatbot` exports what its composer accepts and how it refuses a file, for a host that draws its own question box from `AIElements.PromptInput`: `CHAT_COMPOSER_ACCEPTED_FILE_TYPES`, `CHAT_COMPOSER_MAX_FILE_SIZE`, `useAttachmentRefusalNotice`, `AttachmentRefusedNotice` and `promptMessageFiles`. `ChatbotEnhanced` uses the same ones, and its defaults and refusal wording are unchanged. `ChatDockConversation`'s `renderEmptyState` hands the host an `ask` that also takes the files.

Nothing to migrate.
