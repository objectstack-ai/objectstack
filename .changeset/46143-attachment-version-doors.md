---
'@objectstack/service-storage': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(storage): list the versions of an attachment and restore one

Clause-②: yes
Metadata-protocol: none

- `GET /api/v1/attachments/:id/versions` lists the versions of an attachment, newest first, to whoever can read the attachment: number, file id, name, type, size, uploader, time, note, and which one is current. An attachment that never got a new version lists one, number 1. An old version is downloaded and previewed by its file id, as any file.
- `POST /api/v1/attachments/:id/versions/:number/restore` makes an old version the current one again. It adds a new version that names the same file: nothing is copied, and the versions in between stay. Whoever may upload a new version may restore one, and `note` and `expectedFileId` work as they do on an upload.
- Both answer the same on a kernel with no HTTP server of its own, through the dispatcher's `/attachments` domain.
- The `501` of that domain on a kernel without the storage service now says "the attachment doors", in its four languages.

Nothing changes for existing attachments, and there is nothing to migrate.
