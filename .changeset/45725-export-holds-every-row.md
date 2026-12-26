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

Clause-②: yes (narrowing) — an export whose file would be larger than 150 MB, which `limit=50000` over wide records could be, is answered `413 PAYLOAD_TOO_LARGE` and no file is made; and on a deployment with a row budget (`OS_DATA_QUERY_ROW_BUDGET`) an export of more records than the budget, unless its `limit` is within the budget, is answered `400 QUERY_ROW_BUDGET_EXCEEDED`, where it could get its first 10,000 or 50,000 rows. The published surface also widens: an export without `limit` holds 1,000,000 rows where it stopped at 10,000, a larger `limit` counts up to that number, and the exports named at the end are new.
Metadata-protocol: none
Skills-docs: updated here — content/docs/api/data-api.mdx, content/docs/api/error-catalog.mdx, content/docs/protocol/kernel/error-handling.mdx, content/docs/ui/views.mdx; no file under skills/** teaches the size of an export

<!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes changes and no stored row is rewritten: the limit bounds the file one export request makes, and the caller asks for fewer rows or columns -->

**BREAKING** for a caller whose export makes a file larger than 150 MB: that request is now answered `413 PAYLOAD_TOO_LARGE` instead of a file.

- **Who moves.** A person or a program that exports so many wide records: about 50,000 of 3 KB each. An explicit `limit` up to 50,000 got the whole file before. Without `limit` the file held the first 10,000 rows and nothing said that others were missing; now it is every row or the refusal. Export in parts, by a `filter` that matches fewer records, or name fewer columns in `fields`. The list and the grid of the Console say the same in the language of the user. There is no setting that raises the limit.
- **On a deployment that sets `OS_DATA_QUERY_ROW_BUDGET`**, an export of more records than the budget is now refused with `400 QUERY_ROW_BUDGET_EXCEEDED`, unless its `limit` is within the budget. Two such exports got a short file before, without a word: one without `limit`, on a budget of 10,000 or more, its first 10,000 rows; and one with a `limit` above 50,000, on a budget of 50,000 or more, its first 50,000. Export by a `filter`, or name a `limit` within the budget. A source that gives no count, such as some OData services, is also refused at exactly as many records as the budget; and when the first read of its export already reaches the budget, the file ends there and does not say that others are missing.

A list of 12,000 records was exported as a file of 10,000 rows, and nothing said that 2,000 were missing.

- **`GET` and `POST /api/v1/data/:object/export` without `limit`** now write every matching row, up to 1,000,000 (`EXPORT_MAX_ROWS`). They stopped at 10,000 before, and an explicit `limit` at 50,000. A caller of the API that relies on the old number writes `limit=10000`. A file of up to 10,000 rows is byte for byte the one of before; only its `X-Export-Limit` header says 1000000. A workbook of more rows has no option colours, as it had none with a larger `limit`.
- **One file holds at most 150 MB.** It waits in the memory of the server until it is complete, and a million rows of thirty columns with long texts are 3 GB. The door stops reading at the limit.
- **Records that are added while the file is written repeat no others.** After the first page the server lists the ids of all matching records once, in the order of the file, and then reads the records by id. It read them page by page before, and each record added in front moved the pages by one: 120,000 records read that way held 7,800 of them twice. A record that is deleted meanwhile, or no longer matches, is left out. Records that carry no `id` for the caller, and those of an object with an `external` binding, are read page by page as before.
- **A deployment with a maximum page size** keeps its exports: the reads stay within `OS_DATA_MAX_PAGE_SIZE`, also where it is below the 500 rows of one read, which refused every export before.
- A large export is faster where the ids are listed in one read, on a deployment without read limits: read the old way, 120,000 rows as csv take 23 seconds, and now 5.
- **The list and the grid say both numbers** after the download when the file holds fewer records than match, for example: "The exported file holds 500 of 12,000 records. To export the others, filter the list and export again." They say it for the 1,000,000, for a view's own `maxRecords`, and for `streaming: false`, which writes only the rows that are loaded.
- **A read that fails while the file is written answers its error.** The answer was a 200 with the rows so far that never ended, and the list went on exporting for ever. The server's log line for such an export names the status that was sent.
- **A grid that stands on a page of its own exports what it shows.** Its file held every record in the order of the view, also after a search in its own box or a click on a column header. Now the search and that order go with the export.
- The text of `exportOptions.maxRecords` says what 0 or absent means: every matching record, up to the most one file holds.

New: `EXPORT_MAX_ROWS` in `@objectstack/spec/api` and `@objectstack/spec/browser-safe`; `exportRowLimit`, `exportedFewerText` and `exportTooLarge` in `@object-ui/core`; the texts `view.exportFewerRecords` and `view.exportTooLarge` in `@object-ui/i18n`.
