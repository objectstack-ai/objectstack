---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@object-ui/core': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

feat(rest,plugin-list): an export holds every record of the list, up to 50,000, and the list says so when it holds fewer

Clause-②: yes (widening)
Metadata-protocol: none

A list of 12,000 records was exported as a file of 10,000 rows, and nothing said that 2,000 were missing.

- **`GET` and `POST /api/v1/data/:object/export` without `limit`** now write every matching row, up to 50,000. They stopped at 10,000 before. A caller of the API that relies on the old number writes `limit=10000`. A file of up to 10,000 rows is byte for byte the one of before; only its `X-Export-Limit` header says 50000. A workbook of more rows has no option colours, as it had none with a larger `limit`.
- **The list and the grid say both numbers** after the download when the file holds fewer records than match: "The exported file holds 50,000 of 120,000 records. To export the others, filter the list and export again." They say it for the 50,000, for a view's own `maxRecords`, and for `streaming: false`, which writes only the rows that are loaded.
- **A read that fails while the file is written answers its error.** The answer was a 200 with the rows so far that never ended, and the list went on exporting for ever.

New: `EXPORT_MAX_ROWS` in `@objectstack/spec/api` and `@objectstack/spec/browser-safe`; `exportRowLimit` and `exportedFewerText` in `@object-ui/core`; the text `view.exportFewerRecords` in `@object-ui/i18n`.
