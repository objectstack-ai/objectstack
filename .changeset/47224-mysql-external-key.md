---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a MySQL key that the table does not store as sent, or that nobody can answer, is refused before the write

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says which keys an external MySQL table fills; `content/docs/data-modeling/external-datasources.mdx` does and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a write whose own id is left out where MySQL cannot say which key the row got or cannot hold the platform's id, or is longer than its column, and the caller sends an id instead -->

**BREAKING** In an external MySQL table, a create that leaves out the `id` is answered, in two cases, with `400 VALIDATION_FAILED` and `required` on `id`, with and without strict mode, by `create`, `bulkCreate` and `upsert`. Nothing is stored.

- **The key column cannot hold the platform's id**, a text of 16 characters: a shorter text column, or a `year`, `date`, `bit`, `enum` or `BINARY(20)` one. Without strict mode, MySQL stored the id cut short, or 0 or 255, and the create answered a 500; an `upsert` answered success with the id that was not stored. FROM a create without an `id` TO one that sends an `id` the column can hold. An `upsert` without an `id` that matches a stored record by another field worked without strict mode for such a table, and is now refused as strict mode refuses it: send the `id`.
- **A default or a trigger fills a number key.** This was refused before too, as `invalid_number`, though no number was sent. The code is now `required`, and the message says that MySQL does not say which key the new row got. FROM a create without an `id` TO one that sends it, or make the column `AUTO_INCREMENT`, which works as before, a trigger that sets the key included.

A sent `id` longer than its text key column is refused with `max_length` without strict mode too. MySQL stored it cut to the column.

Also: an import (`newKeyMaker`) no longer says that MySQL makes a key filled by a default or a trigger, so it marks such a key as required. A `char` or `varchar` key of 36 characters or more with the default `(uuid())` gets a UUID instead of the platform's 16-character id.

PostgreSQL, SQLite, SQL Server and Oracle are unchanged.
