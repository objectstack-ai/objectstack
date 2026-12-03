---
'@object-ui/plugin-chatbot': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(console): the chat's record-write card names the files on a file or image field, and a kept file no longer reads as removed

Clause-②: no
Metadata-protocol: none

The card the chat shows before it creates or updates one record drew a file or image field as raw data. A new value read as the bare file id, and on an update the stored value read as struck-through JSON followed by the new ids, so files the write keeps looked removed. The card now reads the field type it carries and draws each file by name on both sides, in the same form. On an update, a file present on both sides reads plainly, only a file the write removes is struck through, and a file it adds is marked. A file the card cannot name, such as a fresh attachment the proposal holds only as an id, reads as a neutral label and never as the id. When the proposed value already carries a file's name, that name is used. Other fields still read old → new.

`ChatbotEnhancedProps` gains the optional `recordWriteUnnamedFileLabel` (default "Attached file"). The console passes `console.ai.recordWriteUnnamedFileLabel`, which is added to every shipped locale pack. `@object-ui/plugin-chatbot`'s `toolRecordWrite` module adds `isRecordWriteFileField`, `recordWriteFileChange` and `formatRecordWriteFile`.
