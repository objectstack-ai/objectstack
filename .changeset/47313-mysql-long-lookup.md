---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a lookup longer than its external MySQL column is refused before the write, and a missing number key is answered as missing

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what an external MySQL table does with a long lookup or a missing key

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a write whose lookup is longer than its text column in an external MySQL table, and the caller widens the column or sends a value that fits it -->

**BREAKING** In an external MySQL table, a `lookup` (or another field that holds a related record's id) longer than its text column is refused with `400 VALIDATION_FAILED` and `max_length` on the field, and nothing is stored. This holds for `create`, `bulkCreate`, `upsert`, `update`, `updateMany`, `bulkUpdate` and `incrementById`. Without strict mode, MySQL stored the value cut to the column and the write answered success, so the record could point at another one. With strict mode, MySQL refused it already.

FROM a column shorter than the ids it holds TO one that is long enough: widen the column (`ALTER TABLE … MODIFY … VARCHAR(…)`), or send an id that fits. The driver sees a widened column within ten seconds, without a reconnect. An id that the platform fills in, such as the one of the user in a declared `created_by` lookup, is judged too.

- The length is counted as MySQL counts it: characters in a `char` or `varchar` column, bytes in a binary column (`varbinary`, `binary`, `blob`) and in a `text` one. The bytes are those of the connection's character set in a binary column, and of the column's own in a `text` one. They are counted for UTF-8; for another character set the characters are counted, so nothing that fits is refused. Spaces at the end of a text are not counted, but in a binary column they are.
- A lookup that holds several ids is stored as one text of JSON, and that text is judged.
- The same count now applies to a record's own `id`, so a number, or a text in a binary column, is judged as well.

A create that leaves out a number `id` which has no `AUTO_INCREMENT`, no default and no trigger now answers `required` on `id` and says to send one. It answered `invalid_number`, about a value that nobody sent. The status is still 400, and nothing is stored, as before. An `id` that was sent and is no number is still answered with `invalid_number`.

PostgreSQL, SQLite, Turso, SQL Server, Oracle and the tables that the platform makes are unchanged.
