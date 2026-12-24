---
'@objectstack/driver-sql': patch
'@objectstack/driver-memory': patch
'@objectstack/driver-mongodb': patch
'@objectstack/driver-odata': patch
'@objectstack/objectql': patch
---

feat(drivers): the drivers can sort an option field in the order its options are declared

Clause-②: no
Metadata-protocol: none

A sort on a single-choice field (`select`, `radio`) follows the stored codes, so a priority list reads high, low, normal. This is the first of three steps to the declared order: the drivers learn it, and nothing asks them for it yet, so **no list changes its order in this release**.

- **`driver-sql`, `driver-memory`, `driver-mongodb`.** When the engine hands a `find` the declared codes of a sorted field, ascending is the declared order and descending its reverse. A value that is no longer an option comes after every listed one, and an empty value comes last, in both directions. On SQL the database computes the order, so a page is still cut by the database. A read without the codes runs the statement it ran before.
- **External datasources served by a plugin driver.** The engine orders their rows in memory by the same rule, and does not pass the codes to the driver.
- **`driver-odata`.** `$orderby` can only name a property. On a datasource the engine does not order for (`schemaMode: 'managed'`), a sort that carries the codes is refused with `INVALID_SORT` (400) instead of answering the order of the stored codes.

The codes travel on a symbol key that only the engine can set. No request, metadata key or exported name changes.
