---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(plugin-chatbot): the composer's accept list, size limit and refusal notice on the `/core` entry; the workbench ask box refuses a file in the composer's words

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: everyone who attaches a file in the ask box under the workbench greeting.

- **Workbench ask box:** a picked file the AI drawer's composer would refuse (a type it does not take, or over its 10 MB limit) is now refused in the box too, with the composer's amber notice naming the files; the other files of the pick still attach. Sending the question, or the notice's close button, clears it. The box reads the composer's accept list and size limit instead of keeping its own copy.
- **Developer note:** `@object-ui/plugin-chatbot/core` now exports `CHAT_COMPOSER_ACCEPTED_FILE_TYPES`, `CHAT_COMPOSER_MAX_FILE_SIZE`, `useAttachmentRefusalNotice`, `AttachmentRefusedNotice` and the `ComposerAttachmentRefusal` type (all already exported from the package root), plus the new `sortComposerFiles(files, { acceptedFileTypes, maxFileSize })`, which sorts a native file pick the way `PromptInput` does and returns the refusals ready for the notice's `report`. A host can import them without loading the chat UI.
