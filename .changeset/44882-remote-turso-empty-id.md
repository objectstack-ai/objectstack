---
'@objectstack/driver-turso': patch
'@objectstack/driver-sql': patch
---

fix(driver-turso): a row created without a usable `id` in an external table on a remote Turso database gets the key its column holds

Clause-②: yes (widening)
Metadata-protocol: none

A create that sent `id: null` or `id: ''` was stored under no key or under an empty text, and no id opened, changed or deleted the row afterwards. A create that sent no `id` was refused with a datatype mismatch where the key is an `INTEGER PRIMARY KEY`. The remote face now asks the table's column type and answers as the local one does.

On an external object of a remote Turso database, for `create`, `bulkCreate` and `upsert`:

- FROM `id: null` or `id: ''` being stored as sent, TO the same call without an `id`: the row gets a key. An `upsert` with `id: ''` therefore adds a row, and no longer reaches one stored under an empty text.
- FROM a row without an `id` being refused on an `INTEGER PRIMARY KEY`, TO the database's own number, read back into the answer.
- FROM the platform's text id on a key column declared `uuid`, TO a uuid.
- The column type is read once per table and connection, and only for a row that has no key. If that read fails, the call ends with a `500` and nothing is written.

The platform's own tables, and an `id` that is sent, are unchanged. `@objectstack/driver-sql` exports `assignInsertKeys` for a driver that sends its own INSERT.
