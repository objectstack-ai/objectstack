---
'@objectstack/plugin-audit': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(app-shell,fields,plugin-audit): comments on an attachment

Clause-②: yes (widening)
Metadata-protocol: none

Each file in a record's Attachments list has its own comments. A button on the row shows how many threads are open and opens the file with the comments beside it; on a phone they are a page of their own. It works for a file that has no preview too. Whoever can read the record can read and write them, with the replies, mentions, reactions and resolving a record's comments have. An object with `enable.feeds: false` shows no such button.

Editing or deleting another person's comment on an attachment now asks whether the caller may edit the record the file is on. It asked about the attachment row before, so a member holding an edit grant on `sys_attachment` could change others' comments on files of records they may only read.

`FilePreviewDialog` takes an optional `panel`: a side panel about the file shown, opened from a button in the dialog. `useRecordCounts` is also exported from `@object-ui/plugin-detail/core`.
