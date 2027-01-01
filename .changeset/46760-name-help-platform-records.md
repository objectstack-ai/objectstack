---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/i18n': patch
---

docs(fields): the help of "Show Name When Unreadable" names the platform records it does not cover

Clause-②: no
Metadata-protocol: none

The help under a lookup or user field's "Show Name When Unreadable" (`referenceNameVisible`) said that a reader sees the referenced record's name even when they may not open that record. For a record of some platform tables that reader sees `Record #` and the id, with the setting on too. The help now says so and names them: the activity stream, comments and their reactions, attachments and their versions, sent and received mail and its links to records, in-app notifications, and a person's devices and chat-workspace links. It changes in the field form (all eleven languages) and in Studio's field panel (English and Chinese). What the server answers is unchanged.
