---
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

The file preview dialog says when a workbook's preview shows only its first rows. `resolvePreviewUrl` may now return the preview door's answer as it came, `{ url, truncation }`, as well as a bare URL (the new `FilePreviewCopy` type). When `truncation` is there, a line above the PDF copy reads "Showing the first 1000 rows of each sheet. Download the file for the full content." (in all ten language packs) (on a phone, beside the new-tab button). The record attachments panel passes the answer of `GET …/files/:fileId/preview/url` through, so its previews show the line. A resolver returning a string draws the dialog as before (objectstack#42573).
