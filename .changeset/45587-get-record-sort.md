---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@objectstack/lint': minor
'@object-ui/app-shell': minor
---

feat(automation): a `get_record` step reads its records in the order `sort` names

Clause-②: yes (widening)
Metadata-protocol: added

A `get_record` node takes an optional `sort`, the query's own list of `{ field, order }` entries: `sort: [{ field: 'line_no', order: 'asc' }]`. `order` is `asc` when absent, and each later entry decides the ties of the ones before it. A `loop` over the result visits the records in that order, `limit` keeps the first records of it, and a read of one record returns the first. A node without `sort` is unchanged.

- **`@objectstack/spec`**: `GetRecordConfigSchema` declares `sort`. Each entry names one field of the object read, by its field name: an entry that is not one field name (a blank, or a path to a related record's field) is refused when the flow is saved, and by the step before it reads. An empty list is refused, and `orderBy` or `sortBy` on the node is refused with a pointer to `sort`.
- **`@objectstack/lint`**: three rule ids, reported where a flow is saved and by `os validate`, `os lint` and `os compile`. `flow-read-sort-field-unknown` (error) refuses a name the object does not have: the run would read the records in no particular order and report success. `flow-read-sort-field-unsortable` (error) refuses a `formula` field, which is never stored. `flow-read-sort-field-unprovisioned` (warning) names a system column an external object has no storage for. An object the stack does not define is not judged.
- **`@objectstack/service-automation`**: the step refuses a sort of `sys_metadata` or `sys_metadata_history` by the stored body or a content hash, as it refuses a filter on them.
- **Studio**: the node's form edits the sort as rows of a field and a direction.
