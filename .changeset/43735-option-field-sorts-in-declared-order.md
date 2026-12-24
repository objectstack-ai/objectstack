---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/driver-sql': minor
'@objectstack/driver-turso': minor
---

feat(objectql)!: a list sorted by a select or radio field follows the order its options are declared in

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: follow-up owed — skills/objectstack-query, skills/objectstack-ui/rules/list-views.md

<!-- adr-0087: registered option-field-sorts-in-declared-order -->

**Behaviour change for every sort by a single-choice field.** `orderBy` on a `select` or `radio` field used to compare the stored codes, so a priority sorted high, low, normal. It now follows the declared options, the field's own or its shared picklist's: `asc` is the order of the dropdown and `desc` its reverse. A code the options no longer list comes after every listed one, and an empty value after those, in both directions and on every built-in driver.

It holds for every caller of `find` and `findOne`: list views, the Data API, MCP, flows and hooks, and the order that picks each group's row in a latest-per read. On a datasource served by a plugin driver with `schemaMode: 'external'`, the engine orders the rows itself. With `schemaMode: 'managed'` it does not, and a plugin driver that does not know the declared order keeps the order of the stored codes.

Unchanged: `$gt`, `$lt` and `$between`, which compare the stored code; a sort by a multi-value choice field; a dashboard's `sortBy`; and the order of an aggregation.

**BREAKING**, one sort is refused: on a plugin OData datasource whose `schemaMode` is `managed` (the default when the key is left out), a sort by an option field answers `400 INVALID_SORT`, because the service can only sort by the stored code. The documented setup, `schemaMode: 'external'`, refuses nothing.

## Migration

- A list in the wrong order: reorder the field's options. The options' order is the sort order.
- A client that pages such a sort by `where: { priority: { $gt: last.priority } }`: page by `limit` and `offset` instead.
- An OData datasource that answers `INVALID_SORT`: FROM `schemaMode: 'managed'` TO `schemaMode: 'external'`.
- A database index on the field no longer serves the sort. On a large object, combine the sort with a filter.
