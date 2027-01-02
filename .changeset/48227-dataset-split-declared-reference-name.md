---
'@objectstack/service-analytics': patch
'@objectstack/spec': patch
---

A chart, report or `query_dataset` answer split by a lookup shows the record's name, not its id, to a person who may not read that record, where the field declares `referenceNameVisible: true`

Clause-②: yes (widening)
Metadata-protocol: none

`referenceNameVisible` already made `$expand` name such a record. A dataset split by the same field did not follow it, so the same person read the name on the record page and a bare id on the dashboard.

- The name is the one `$expand` serves that person, field-level rules included: where the name field is kept from them, the row reads `Record #` and the id.
- Totals take the same names, and a sort or a top-N by the field goes by the names shown. Drill-down keeps the ids.
- A field reached through a relationship is judged by its own declaration.
- An object the person may not read at all no longer fails the whole query when a dataset is split by a reference to it. A declared field shows the name; any other shows the id.
- A field that does not declare the key shows the id, as before.
- Where the source object declares its own text `id` field, at most 200 such names are looked up for one query; rows past that keep the id, and the server logs a warning.
