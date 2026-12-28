---
'@objectstack/service-storage': patch
'@objectstack/spec': minor
---

feat(storage): upload a new version of an attachment

Clause-②: yes
Metadata-protocol: added

`POST /api/v1/storage/upload/complete` takes `newVersionOf: { attachmentId, note?, expectedFileId? }`. The caller's upload becomes the next version of that attachment, and the file it had is kept as an earlier version. Upgrading changes nothing for existing attachments, and there is nothing to migrate.

- The attachment keeps its id, uploader, time and place in the list, and names the new file. The answer carries `attachmentId` and `versionNumber`.
- Whoever may attach a file to the record may upload a new version of an attachment on it. The checks and refusals are those of `attachTo`. An attachment the caller cannot read answers `404 RECORD_NOT_FOUND`, as an id that names none does.
- Of two uploads made at once, one becomes the next version and the other is refused `409 ATTACHMENT_VERSION_CHANGED`. The refused upload stays pending and can be completed again. `expectedFileId` gets the same refusal when the attachment names another file by now.
- An attachment keeps 100 versions, the current one included. The next one removes the oldest and reclaims its file, unless something else names that file.
- On an attachment that has versions, a direct write of `file_id` through the data API is refused `409 ATTACHMENT_HAS_VERSIONS`. On one without versions it works as before.
- `ICallerFileAttachmentService` has a new method, `uploadNewVersionAs`. A class of your own that implements the interface must add it.

**Rolling back.** Once a new version was uploaded, do not run a release older than the one that introduced the `sys_attachment_version` object. An older release does not know that a version holds its file:

- a direct write of an attachment's `file_id` puts the prior file on the way to deletion even when a version names it;
- deleting an attachment leaves its version rows, and the files they name are kept and never reclaimed;
- a file already on the way to deletion that only a version names is deleted at the end of its 30 days.
