---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a record of an external MySQL table keyed by a `BINARY(16)` uuid opens, changes and deletes by the id its list shows, and no create stores a row with an empty key

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that compares a BINARY(16) column with, or writes to it, a value that is no uuid, and the caller sends the uuid instead -->

**BREAKING** for a caller that filters or writes a `BINARY(16)` column of an external MySQL or MariaDB table with a value that is not a uuid, or that reads such a column as a `Buffer`.

MySQL has no uuid type, so many tables keep one as its 16 bytes. The driver answered those bytes as a `Buffer` and compared a uuid with them as text, so a list showed a record that no id could open, change or delete, and a create without an id stored 16 characters of a platform id as the key.

- FROM a `BINARY(16)` column of an external object, key or not, reading as a `Buffer`, TO the lower-case uuid with hyphens, in a row, a `distinct` list, a group key, a `min` and a `max`.
- FROM a uuid matching nothing there, TO its row. A filter, an id and a written value take the uuid with hyphens or as 32 hex digits, in either case. Server code may still send the 16 bytes.
- FROM any other value being compared or stored as padded text, TO `400`, with nothing read or written: `INVALID_FILTER` from a filter, `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id, and `VALIDATION_ERROR` for another written field.
- A create without an id on such a key makes a uuid.
- `VARBINARY(16)`, binary columns of another width and the platform's own tables are unchanged. The driver reads the column types from the database's catalog, so on MySQL each external table now costs one catalog read per connection pool.

On an external table of any SQL database:

- FROM a create that sends `id: null` being stored without a key where the column allows it, or failing with a 500, TO the same create without an `id`: the row gets a key, or a `400` where nothing can make one. On Oracle an empty text counts as `null` too.
- FROM a create that sends a number as the id being refused with "id is required" on SQL Server and Oracle, where the key is a number column that may be empty, TO the row stored under that id.
