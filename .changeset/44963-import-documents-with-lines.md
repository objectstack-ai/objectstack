---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/rest': minor
'@objectstack/platform-objects': minor
'@object-ui/plugin-grid': patch
---

Clause-②: yes (widening)
Metadata-protocol: added

One import file can bring a document together with its lines, such as an order with its products (objectstack#44963).

- A `mapping` takes `children`: one child object, with the columns of a line. Each row of the file is one line, and the columns of the mapping's own `fieldMapping` name the document it belongs to. The file may repeat the document on each row, or write it once above its lines.
- A document and its lines are written in one transaction, whole or not at all. When a row is wrong, nothing of its document is written, the other rows of the document name the row at fault, and the import goes on with the next document.
- In `upsert` and `update` mode a stored document is found by its `upsertKey`, and the lines of the file replace its stored lines (`absentLines: 'delete'`). A document the app has closed for changes is refused and stays as it is.
- The report of such an import has two more counts, `documents` and `lines`, on the response, on the job and in `sys_import_job.document_counts`.
- `defineStack` refuses a mapping whose lines object is not a `master_detail` of the document, or whose columns do not exist. A database that cannot undo a write answers `501 NOT_IMPLEMENTED`.

The import wizard does not list a mapping with `children` yet: use the import route. A mapping without `children` imports as before.
