---
'@objectstack/service-storage': minor
'@objectstack/spec': minor
'@objectstack/client': minor
'@object-ui/fields': patch
'@object-ui/app-shell': patch
---

feat(service-storage): Office previews are converted in the background; the preview door answers "generating" instead of holding the request

Clause-②: yes (widening)
Metadata-protocol: added

Opening an Office file that has no PDF copy yet used to hold the request until the converter finished, up to the 25 s timeout, and everyone queued behind it waited too. The preview door now starts the conversion in the background of the process and answers at once. No released version carries the earlier shape of these routes.

- **`GET /api/v1/storage/files/:fileId/preview/url`** answers one of two successes, declared as `FilePreviewUrlResponseSchema`: `200 { status: 'ready', url, truncation? }`, or `202 { status: 'generating', retryAfterSeconds, giveUpAfterSeconds }` while the copy is being made. Ask again after `retryAfterSeconds`; stop `giveUpAfterSeconds` after the first ask (the conversion timeout plus 15 s) and offer the download. A file that cannot be previewed is still an error answer with its `PREVIEW_*` code.
- **`GET /api/v1/storage/files/:fileId/preview`** has no link to redirect to while the copy is being made: it answers the new code `409 PREVIEW_GENERATING` with `Retry-After`, then the 302 as before.
- **`client.storage.getPreviewUrl(fileId)`** resolves to that answer, `{ status: 'ready', url, … }` or `{ status: 'generating', … }`, not to a bare string.
- **The file preview dialog** (`@object-ui/fields`) says it is generating the preview and asks again until the copy is there, the door refuses, or the time runs out; then it shows the busy state with its retry and the download. Closing the dialog or moving to another file stops the asking; the conversion goes on, and the next open finds the copy. `resolvePreviewUrl` may return the door's `data` as it came, `generating` included (the new `FilePreviewGenerating` type). Without that prop the dialog now reads the JSON route, not the redirecting one, so a workbook opened from a file field also says when it shows only its first rows.
- **One conversion per file.** `sys_file.preview_state` says `generating` while a conversion runs, so a request that lands on another process starts nothing; a stamp older than the timeout plus 15 s was left by a process that died, and the next request starts again. Two conversions run at once per process and 20 more wait; past that a request is answered `PREVIEW_CONVERTER_BUSY`. An outcome that is not recorded on the file (a busy or unreachable converter, a first timeout, a storage fault) is answered from memory for 10 s, so asking again does not send the file again each time.
- **A changed limit takes effect on stored copies.** A copy or a recorded failure now holds for the converter version, the page cap and, for an `.xlsx`, the row limits it was made with. Changing `OS_STORAGE_PREVIEW_MAX_PAGES`, `OS_STORAGE_PREVIEW_MAX_SHEET_ROWS` or `OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS` converts a file once more when it is next opened. Before, only a new converter version did.
- **A converter that is down no longer hides copies already made.** The converter's version is read beside requests, never while one waits, and the last version read is kept when a read fails.
