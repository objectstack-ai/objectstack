---
'@objectstack/driver-sql': patch
'@objectstack/types': patch
---

fix(driver-sql)!: the same mistake on an external table answers the same client error on PostgreSQL, MySQL, SQL Server and Oracle

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what an external table refuses; `content/docs/data-modeling/external-datasources.mdx` does and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that names a uniqueidentifier key of an external SQL Server table with a uuid followed by other characters, and the caller sends the uuid as the record answers it instead -->

**BREAKING** for a caller that names a `uniqueidentifier` key of an external SQL Server table with a UUID followed by other characters.

- FROM a UUID followed by other characters reaching the row of the UUID alone, in a find, an update and a delete, because SQL Server reads the first 36 characters and drops the rest, TO `400`, with nothing read or written. The fix is to send the UUID as the record answers it. Braces around it and blanks after it are still taken.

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
text or a number that is no UUID. They are read again before a value is refused by
a reading ten seconds old, so a column changed from `uniqueidentifier` to text needs
no new connection pool. On Oracle they are read once before the first write.
