---
'@objectstack/driver-memory': patch
---

fix(driver-memory): a grouped row carries the output names the query gives

Clause-②: no
Metadata-protocol: none

A grouped read of `InMemoryDriver` (`find` with `groupBy` or `aggregations`, and `aggregate` with a query) now writes every column of a row under exactly its output name: `alias`, or the field when a grouping entry has no alias. A name with a dot in it is one name, as an alias is in the SQL drivers and as any name is in the engine's own in-memory grouping: `groupBy: [{ field: 'status', alias: 'delivery.status' }]` answers `{ 'delivery.status': 'open' }`, where this driver used to answer `{ delivery: { status: 'open' } }`. `orderBy` and `fields` on a grouped `find` name the same columns. A name without a dot is answered as before, and an ungrouped read is unchanged. A field name in a grouping, an order or a field list reads what the record itself holds.
