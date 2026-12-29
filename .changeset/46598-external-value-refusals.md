---
'@objectstack/driver-sql': patch
'@objectstack/types': patch
---

The same mistake on an external table answers the same client error on PostgreSQL, MySQL, SQL Server and Oracle

An id or a filter value that is no UUID, over a UUID column of an external
PostgreSQL or SQL Server table, answered `500 DATABASE_ERROR`. It answers
`400 INVALID_FILTER`, as over MySQL and Oracle.

On an external Oracle table a duplicate answers `409 UNIQUE_VIOLATION`, and
names its field where the database lists one column (23ai). On Oracle and SQL
Server a missing required value, a value of the wrong type and one too long for
its column answer `400 VALIDATION_FAILED` with the field. All of them were a
`500`. What a trigger of the remote table could not store stays a `500`.

On SQL Server the column types of an external table are read once per table and
connection pool, before its first write and before the first comparison with a
text or a number that is no UUID. A UUID followed by other characters, which SQL
Server cut to the UUID, is refused.

Clause-②: no

Metadata-protocol: none
