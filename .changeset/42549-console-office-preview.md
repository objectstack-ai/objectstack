---
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(fields): the file preview dialog shows Word, Excel and PowerPoint files as the PDF copy the storage preview door converts; with no converter configured they stay download-only, exactly as before

Clause-②: no
Metadata-protocol: none

The console's file preview (a record's attachments and a file field's value) now asks the storage preview door (`GET /api/v1/storage/files/:fileId/preview/url`, or the redirecting `…/preview` route) for an Office file's PDF copy and draws it in the existing PDF view. On a phone the copy opens in a new tab, as a PDF does.

The door keeps the list of types it converts; the dialog keeps no copy of it. Every file no other view takes, HTML excepted, is asked of the door, and its answer decides:

- `PREVIEW_NOT_CONFIGURED` and `PREVIEW_TYPE_UNSUPPORTED` draw the same "cannot be previewed, please download" state and sentence as before. A server that predates the door (no such route) is treated the same way.
- While the door converts, the dialog says it is generating the preview.
- `PREVIEW_SOURCE_TOO_LARGE`, `PREVIEW_PASSWORD_PROTECTED`, `PREVIEW_CONVERSION_FAILED` / `PREVIEW_CONVERTER_TIMEOUT`, and `PREVIEW_CONVERTER_BUSY` / `PREVIEW_CONVERTER_UNREACHABLE` each draw their own state with the download; the busy state also offers a retry.
- A refusal by the download gate is shown with the download's own copy.

The download button always downloads the original file, never the PDF copy. `FilePreviewDialog` takes a new optional `resolvePreviewUrl(file, index)` prop: a rejection carrying a `PREVIEW_*` `code` draws that code's state. The new copy (`fields.filePreview.generating`, `passwordProtected`, `previewFailed`, `converterBusy`, `retry`) ships in every console locale.
