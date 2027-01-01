---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a lookup that is no member of its `enum` or `set` column in an external MySQL table is refused before the write

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what an external MySQL table does with a lookup in an `enum` or `set` column

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a write whose lookup is no member of its enum or set column in an external MySQL table, and the caller sends a member or changes the column -->

**BREAKING** In an external MySQL table, a `lookup` (or another field that holds a related record's id), or a record's own `id`, whose column is an `enum` or a `set` is refused with `400 VALIDATION_FAILED` and `invalid_type` on the field when the column has no such member, and the row is not written. This holds for `create`, `bulkCreate`, `upsert`, `update`, `updateMany`, `bulkUpdate` and `incrementById`.

- Without strict mode, MySQL stored an empty text for a value that is no member, left it out of a list in a `set`, and the write answered success. With strict mode, MySQL refused it already.
- In every mode, MySQL reads a number, and digits that are no member, as the place of a member: `2` in an `enum('a','b')` was stored as `b`, so the record pointed at another one. That is refused too, in strict mode as well.

FROM a value the column has no member for TO one it has: send a member as the column spells it, or change the column (`ALTER TABLE … MODIFY …`) to hold the id. The driver sees a changed column within ten seconds, without a reconnect.

Only a value that the column's collation cannot take for a member is refused, so `A` finds `a` where case does not count. What only the server can judge is left to it, and is answered as before: a value or a member with characters other than plain ASCII (`ß` finds `s` under `utf8mb4_general_ci`), a backtick or a `~`, and any text but digits in a Lithuanian, Latvian (`_lv_`), Hungarian, Roman, Romanian (`romanian`) or Latin collation or one of `macce`. A number is judged in every collation, and so are digits sent as text, unless a member has a number character outside plain ASCII (`½`). A column of the `binary` character set keeps the spaces at the end of a text. An empty text and `null` pass as before. PostgreSQL, SQLite, Turso, SQL Server, Oracle and the tables that the platform makes are unchanged.
