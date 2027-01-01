---
'@objectstack/driver-sql': patch
'@objectstack/service-analytics': patch
'@objectstack/core': patch
'@objectstack/objectql': patch
---

Small data fixes.

Clause-②: no
Metadata-protocol: none

- `@objectstack/driver-sql`: on an external MySQL table, a `VARBINARY` lookup beside a `BINARY(16)` key is compared as it is stored, so the database can use its index. The rows are the same as before.
- `@objectstack/driver-sql`: a lookup, or a record's own `id`, whose column on an external MySQL table is an `enum` or a `set` is refused with `400 VALIDATION_FAILED` on the field when the column has no such member. Without strict mode MySQL stored an empty text there and reported success. In every mode it read a number as the place of a member, so `2` in an `enum('a','b')` was stored as `b`.
- `@objectstack/driver-sql`: when the organization the platform writes on a new row does not fit its column in an external table, the message no longer tells the caller to send another key. It says to change the type of the column.
- `@objectstack/service-analytics`: when a date splits the rows only through its `timeDimensions` entry (with a `granularity`, and not named in `dimensions`), `drillRanges` and `compareDrillRanges` hold each row's own bucket. They held the whole period, so a click on one month listed the records of all of them.
- `@objectstack/core`: an import makes the id of a new row in an external object whose `id` is declared both `required` and `readonly`, as a create does. Only a `required` one that the caller may write has to be in the file.
- `@objectstack/objectql`: the note of `os migrate owning-companies` on a source object that is not loaded says that a record can take the company of its next source document or of its owner. It said that it does, which is not so where there is neither.
