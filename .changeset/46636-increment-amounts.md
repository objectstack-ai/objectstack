---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

Clause-②: no
Metadata-protocol: none

An `increment` with an amount its field cannot take is answered `400 VALIDATION_FAILED` with the field named, as an ordinary write is, instead of 500 or the database's own words:

- a decimal amount on a field that stores whole numbers, such as a rating (`invalid_number`);
- an amount or a sum past the range of the column, on PostgreSQL and MySQL (`max_value` or `min_value`). Where one write adds to several fields of one kind, PostgreSQL does not say which sum was too large, and no field is named.

On MySQL a `min` or `max` past that range no longer fails the statement: it is always met, or never, as on the other databases.
