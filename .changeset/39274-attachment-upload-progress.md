---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the record Attachments panel shows each upload — a drop hint, a progress row per file, an Uploaded mark with a toast, and a failed row with Retry and Remove

Clause-②: yes
Metadata-protocol: none

Before this, a drop or a click on **Upload** in a record's Attachments tab showed only a small spinner on the Upload button until every file had finished, and a failure was one line under the header with no way to retry that file. Now:

- **While dragging files over the tab**, the whole panel shows a dashed outline and a centred hint, "Drop to upload", with "You can drop several files" under it.
- **While uploading**, each dropped or picked file gets its own row at the top of the list: its name, the uploaded / total size, a progress bar, the percentage and a cancel button. Until the upload reports progress the bar is indeterminate and no percentage is shown. The header's Upload button reads "Uploading N files" and is disabled, so the same files are not sent twice.
- **When a file is attached**, the list's row for it is marked "Uploaded" for a few seconds, and when nothing is uploading any more one toast counts the batch ("1 attachment uploaded", "3 attachments uploaded").
- **When a file fails**, its row turns red and says why — "This file is over the size limit." for the server's `413 PAYLOAD_TOO_LARGE`, the existing friendly copy for the attach refusals — with Retry and Remove on that row. The other files carry on.

Each file uploads on its own, through the ObjectStack upload adapter's existing `onProgress` and abort `signal` options (`UploadOptions`); the adapter contract is unchanged. A cancel aborts that file's byte upload and removes its row; nothing is attached. Once every byte is sent the cancel goes away, since the server may already be attaching the file. Moving to another record, or closing the panel, does not abort an upload still in flight: it carries on and attaches the file to the record it was dropped on, with its own toast, while the record shown next gets no row for it and no re-read.

`@object-ui/i18n` adds, in every locale pack, `detail.attachmentsDropTitle`, `detail.attachmentsDropSeveral`, the count families `detail.attachmentsUploading` and `detail.attachmentsUploaded` (every plural category each language selects), `detail.attachmentUploadedMark`, `detail.attachmentUploadProgress`, `detail.cancelAttachmentUpload`, `detail.removeFailedUpload` and `detail.attachmentTooLarge`. `TranslationKeys` grows by those keys.
