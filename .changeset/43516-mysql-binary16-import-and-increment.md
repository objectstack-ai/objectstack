---
'@objectstack/spec': minor
'@objectstack/driver-sql': patch
---

fix(spec,driver-sql): an external MySQL table keyed by a `BINARY(16)` uuid is imported with a text key, and `incrementById` finds its rows

Clause-②: yes (widening)
Metadata-protocol: semantic

A MySQL or MariaDB table often keeps a uuid as the 16 bytes of a `BINARY(16)` column. Importing such a table drafted that column as a `file` field and marked nothing for review, and an object that declared a `lookup` over it did not validate. The column is now drafted as `text` and marked for review, because `$contains` and the other pattern operators do not match the uuid as it reads. A `lookup`, `master_detail` or `user` field over it validates. `BINARY` of another width and `VARBINARY(16)` are drafted as before.

An object imported earlier, with a `file`, `image` or `signature` field on such a column, still validates, with a warning for each such field except `id`, which validation does not compare. Change the field to `text`, or to a `lookup` for a related record's key.

`incrementById`, which changes a number by an amount in one statement, answered "no such record" for every row of such a table. It now takes the uuid in every spelling the other calls take.

The driver's introspection reports a MySQL `BINARY` column with its width, `binary(16)` where it said `binary`.
