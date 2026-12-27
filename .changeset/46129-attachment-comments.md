---
'@objectstack/plugin-audit': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

feat(app-shell,fields,plugin-audit)!: comments on an attachment

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is who may change another person's comment on a file, and whether a file on an object without comments takes a new one -->

Each file in a record's Attachments list has its own comments. A button on the row shows how many threads are open and opens the file with the comments beside it; on a phone they are a page of their own. It works for a file that has no preview too. Whoever can read the record can read and write them, with the replies, mentions, reactions and resolving a record's comments have. A mention or reply notice, and its e-mail, open the record at the file with the comment in view.

**BREAKING** accept-set narrowing of the `sys_comment` write doors, for comments that hang off an attachment (`thread_id` `sys_attachment:ID`) only. The Console never wrote such comments before this release; an integration may have. No switch restores the old behaviour.

- Editing or deleting another person's comment now asks whether the caller may edit the record the file is on. It asked about the attachment row before, so a member holding an edit grant on `sys_attachment` could change others' comments on files of records they may only read. Fix: give the moderator edit access to the record. The author still changes their own.
- A new comment, or one moved there, is refused with `FEEDS_DISABLED` (403) when the file is on a record whose object sets `enable.feeds: false`, as it is on the record itself. Fix: turn `enable.feeds` on for the object. Comments already there stay.

`FilePreviewDialog` takes an optional `panel`: a side panel about the file shown, opened from a button in the dialog. `useRecordCounts` is also exported from `@object-ui/plugin-detail/core`.
