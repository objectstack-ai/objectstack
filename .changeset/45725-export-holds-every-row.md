---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@objectstack/plugin-hono-server': patch
'@object-ui/types': patch
'@object-ui/core': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

feat(rest,plugin-list,plugin-grid): an export holds every record of the list, up to 1,000,000, each of them once, and the list says so when it holds fewer

Clause-②: yes (widening)
Metadata-protocol: none

A list of 12,000 records was exported as a file of 10,000 rows, and nothing said that 2,000 were missing.

- **`GET` and `POST /api/v1/data/:object/export` without `limit`** now write every matching row, up to 1,000,000 (`EXPORT_MAX_ROWS`). They stopped at 10,000 before, and an explicit `limit` at 50,000. A caller of the API that relies on the old number writes `limit=10000`. A file of up to 10,000 rows is byte for byte the one of before; only its `X-Export-Limit` header says 1000000. A workbook of more rows has no option colours, as it had none with a larger `limit`.
- **One file holds at most 150 MB.** It waits in the memory of the server until it is complete, and a million rows of thirty columns with long texts are 3 GB. The door stops reading and answers `413 PAYLOAD_TOO_LARGE`; the list and the grid say to filter or to show fewer columns.
- **Records that are added while the file is written repeat no others.** After the first page the server lists the ids of all matching records once, in the order of the file, and then reads the records by id. It read them page by page before, and each record added in front moved the pages by one: 120,000 records read that way held 7,800 of them twice. A record that is deleted meanwhile, or no longer matches, is left out. An object whose records have no `id` is read page by page as before.
- A large export is faster, because no page is searched from the start again: read the old way, 120,000 rows as csv take 23 seconds, and now 5.
- **The list and the grid say both numbers** after the download when the file holds fewer records than match, for example: "The exported file holds 500 of 12,000 records. To export the others, filter the list and export again." They say it for the 1,000,000, for a view's own `maxRecords`, and for `streaming: false`, which writes only the rows that are loaded.
- **A read that fails while the file is written answers its error.** The answer was a 200 with the rows so far that never ended, and the list went on exporting for ever. The server's log line for such an export names the status that was sent.
- **A grid that stands on a page of its own exports what it shows.** Its file held every record in the order of the view, also after a search in its own box or a click on a column header. Now the search and that order go with the export.
- The text of `exportOptions.maxRecords` says what 0 or absent means: every matching record, up to the most one file holds.

New: `EXPORT_MAX_ROWS` in `@objectstack/spec/api` and `@objectstack/spec/browser-safe`; `exportRowLimit`, `exportedFewerText` and `exportTooLarge` in `@object-ui/core`; the texts `view.exportFewerRecords` and `view.exportTooLarge` in `@object-ui/i18n`.
