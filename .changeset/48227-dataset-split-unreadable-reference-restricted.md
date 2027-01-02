---
'@objectstack/service-analytics': patch
---

A chart, report or `query_dataset` answer split by a lookup says `(restricted)`, not a bare id, for a record the person may not read

Clause-②: yes (narrowing)
Metadata-protocol: none
Ruling-ref: 8307342192

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the text one cell of a dataset answer shows -->

**BREAKING** for a caller of `POST /analytics/dataset/query` or of the MCP tool `query_dataset` that reads the record's id out of `rows`. It concerns a dimension on a lookup or user field without `referenceNameVisible: true`, asked by somebody a read rule keeps from the record.

FROM `rows[i].worker` TO `drillRawRows[i].worker`: the stored id is there, at the same index, over both doors, as it was before. For a grouping of `totals`, read `drillRawTotals`.

- Each such record keeps its own row and its own drill-down, also with `compareTo`. Rows of hidden records are not put together.
- A sort or a top-N by the field puts them where the word `(restricted)` sorts, and by id among themselves.
- For such a person a record that no longer exists reads the same, so the answer does not tell which ids are records. A person no read rule restricts still sees the id of a deleted record.
- A field that declares `referenceNameVisible: true` shows the name, or `Record #` and the id where the name is kept from the person.
- To show the names to everybody who can read the row, declare `referenceNameVisible: true` on the field.
- Where the note on declared names in this release says that a row keeps the id (a field without the declaration, a name past the 200), it now reads `(restricted)`.
