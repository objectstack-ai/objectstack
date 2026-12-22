---
'@objectstack/service-storage': minor
'@objectstack/spec': minor
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(service-storage): a large .xlsx is cut to each sheet's first rows before its preview copy is converted

Clause-②: yes (widening)
Metadata-protocol: added

Before the storage preview door converts a `.xlsx` to its PDF copy, it now writes a cut copy of the workbook that keeps the first 1,000 rows of each sheet and 10,000 rows across the workbook, and converts that copy instead. A workbook with tens of thousands of rows used to run past the converter's 25 s timeout and answer `PREVIEW_FAILED`; its preview now comes back in about a second. The original file and its download are never changed.

- **The answer says so.** `GET /api/v1/storage/files/:fileId/preview/url` answers `{ url, truncation: { maxSheetRows, maxWorkbookRows } }` when the copy was cut, and `{ url }` as before when it was not. The answer is declared as `FilePreviewUrlResponseSchema` in `@objectstack/spec/api`. The redirecting `…/preview` route is unchanged.
- **What is cut.** Only rows past the limits, inside each worksheet's `<sheetData>`. Styles, shared strings, tables, charts, merged ranges and the other parts of the workbook are copied byte for byte. A workbook whose sheets together inflate to 2 MiB or less is converted as it is.
- **What is left alone.** A `.xlsx` the cut cannot read (zip64, encrypted parts, prefixed sheet elements, a broken archive) or that passes its memory bounds (more than 512 MiB of sheet XML inflated, or more than 16 MiB kept from one sheet or 64 MiB from the workbook), and a workbook whose kept rows hold a formula with no saved value (it would be recalculated over the kept rows only), is converted as it came, as before. `.xls`, `.ods` and the other Office types are not cut.
- **The limits.** `OS_STORAGE_PREVIEW_MAX_SHEET_ROWS` (default 1000) and `OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS` (default 10000), or the `maxSheetRows` / `maxWorkbookRows` options of the preview converter config. A value that is not a positive whole number refuses at boot, like the other preview settings.
- **The preview says so.** The file preview dialog (`@object-ui/fields`) says when a workbook's preview shows only its first rows. `resolvePreviewUrl` may now return the preview door's answer as it came, `{ url, truncation }`, as well as a bare URL (the new `FilePreviewCopy` type). When `truncation` is there, a line above the PDF copy reads "Showing the first 1000 rows of each sheet. Download the file for the full content." (on a phone, beside the new-tab button), in all ten `@object-ui/i18n` language packs. The record attachments panel (`@object-ui/app-shell`) passes the answer of `GET …/files/:fileId/preview/url` through, so its previews show the line. A resolver returning a string draws the dialog as before (objectstack#42573).
