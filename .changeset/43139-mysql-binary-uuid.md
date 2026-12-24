---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a record of an external MySQL table keyed by a `BINARY(16)` uuid opens, changes and deletes by the id its list shows, and no create stores a row with an empty key

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that compares a BINARY(16) column with, or writes to it, a value that is no uuid, and the caller sends the uuid instead -->

**BREAKING** for a caller that filters or writes a `BINARY(16)` column of an external MySQL or MariaDB table with a value that is not a uuid, or that reads such a column as a `Buffer`; and for a caller that creates a row of an external table of any SQL database with an empty `id`.

MySQL has no uuid type, so many tables keep one as its 16 bytes. The driver answered those bytes as a `Buffer` and compared a uuid with them as text, so a list showed a record that no id could open, change or delete, and a create without an id stored 16 characters of a platform id as the key.

- FROM a `BINARY(16)` column of an external object, key or not, reading as a `Buffer`, TO the lower-case uuid with hyphens, in a row, a `distinct` list, a group key, a `min` and a `max`.
- FROM a uuid matching nothing there, TO its row. A filter, an id and a written value take the uuid with hyphens or as 32 hex digits, in either case. Server code may still send the 16 bytes.
- FROM any other value being compared or stored as padded text, TO `400`, with nothing read or written: `INVALID_FILTER` from a filter, `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id, and `VALIDATION_ERROR` for another written field.
- A create without an id on such a key makes a uuid.
- FROM a statement whose filter reads the records shared with a user being run although the table's column types could not be read from the catalog, TO `INTERNAL_ERROR` / `500` with nothing run, as on PostgreSQL. The next statement reads the catalog again; a table once read is not affected.
- `VARBINARY(16)`, binary columns of another width and the platform's own tables are unchanged. The driver reads the column types from the database's catalog, so on MySQL each external table now costs one catalog read per connection pool.

On an external table of any SQL database:

- FROM a create, single or in a batch, or a driver `upsert` that sends `id: null` or `id: ''` being stored without a key, under an empty text or as row 0, or failing with a 500, TO the same call without an `id`: the row gets a key. An `upsert` with `id: ''` therefore no longer reaches a row stored under an empty text, but adds one. An `_id` sent beside the empty `id` is ignored, as before.
- Where the key is a number nothing fills in, that create answers a `400`, except on SQLite, which stores the platform's text id. Both are what a create without an `id` answers. An Oracle login that inserts by `INSERT ANY TABLE`, with no `INSERT` grant on the table, is not refused beforehand, because Oracle can hide from it a trigger that fills the key. Where nothing fills it, the row is stored without a key and the create answers a `500`, as before the key was checked.
- FROM a create that sends a number as the id being refused with "id is required" on SQL Server and Oracle, where the key is a number column that may be empty, TO the row stored under that id.
