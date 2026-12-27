---
'@objectstack/plugin-audit': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/components': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(app-shell,fields,plugin-audit): comments on an attachment

Clause-②: yes (widening)
Metadata-protocol: none

Each file in a record's Attachments list has its own comments. A button on the row shows how many threads are open and opens the file with the comments beside it; on a phone they are a page of their own. It works for a file that has no preview too. Whoever can read the record can read and write them, with the replies, mentions, reactions and resolving a record's comments have. A mention or reply notice, and its e-mail, open the record at the file with the comment in view.

An object with `enable.feeds: false` takes no comments on its files either: the button is not shown, and a new comment is refused with `FEEDS_DISABLED` (403).

Editing or deleting another person's comment on an attachment now asks whether the caller may edit the record the file is on. It asked about the attachment row before, so a member holding an edit grant on `sys_attachment` could change others' comments on files of records they may only read.

`FilePreviewDialog` takes an optional `panel`: a side panel about the file shown, opened from a button in the dialog. A `page:tabs` strip follows a `defaultTab` its host changes after it is drawn. `useRecordCounts` is also exported from `@object-ui/plugin-detail/core`.
