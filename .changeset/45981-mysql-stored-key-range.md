---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: on an external MySQL table, a record's key the column cannot hold is refused, and is no longer stored as another record's id

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says which keys an external table takes; `content/docs/data-modeling/external-datasources.mdx` does and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a write whose lookup, or whose own id, is a number the column cannot hold, a null in a NOT NULL column, or left out of a new row where that column has no default, and the caller sends the related record's key instead -->

**BREAKING** for a save on an external MySQL table that does not run in strict mode, where a lookup or the record's own id holds a value its column cannot store, or where a new row leaves out a lookup its column requires.

Without strict mode MySQL stores `3000000000` in an `int` column as 2147483647. It stores `null` in a `NOT NULL` column as 0 by an insert of several rows and by an update, and 0 for such a column that a new row does not name and that has no default. The record was then linked to another one, and the save reported success.

- FROM a lookup or an own `id` outside the range of its number column stored as the nearest number, TO `400 VALIDATION_FAILED` naming the field (`max_value` or `min_value`), with nothing written. A number is judged as well as a text. The fix is to widen the remote column to the type of the key it refers to. Strict mode already answered this.
- FROM `null` in a lookup whose column is `NOT NULL` stored as 0, or as an empty value in a text column, by a bulk create of several rows or by an update, TO `400 VALIDATION_FAILED` naming the field (`required`), with nothing written. The fix is to send the related record, or to make the column nullable. An insert of one row is left to MySQL, which refuses the `null` itself in every mode.
- FROM a new row that leaves out a lookup whose column is `NOT NULL` with no default stored with 0 there, TO the same `400` naming the field (`required`), in a create, a bulk create and an upsert. An upsert is refused even if the row exists, as strict mode does. An organization the driver stamps itself is not missing. The fix is to send the related record, to give the column a default, or to make it nullable.
- The two above hold without strict mode. Under `STRICT_TRANS_TABLES` alone, which is MySQL's default, they hold only for a bulk create of several rows and an update by a filter, on a table whose engine has no transactions, where MySQL changes every row after the first, and on a view, whose engine the driver cannot see.
- A table with a `BEFORE` trigger that fills in the lookup: the writes the two rules above name are refused before the trigger runs, where the trigger filled the lookup in before. Everywhere else the trigger still fills it in: in strict mode, and for a `null` in one new row in every mode. The fix is to send the value, or to make the column nullable.
- FROM an organization the driver stamps on a new row stored as another key, because its id is one the declared lookup's column cannot hold (`org_abc` in an `int` column is 0 without strict mode), TO `400 VALIDATION_FAILED` naming the field. The stamped id is judged as one the caller sends, on every database whose lookups are judged. The fix is to give the column the type of the organization's id.
- `incrementById` judges the lookups in its `set` as `update` does, on MySQL, PostgreSQL and SQLite. So it also refuses the texts `update` refuses, such as `"1.4"` for a whole-number key.
- Unchanged: every other field, which stores what MySQL stores; a lookup an update does not name, or a new row does not name where the column has a default or takes a null; a record's own `id` that is left to the database; filters; every table the platform made; and rows already stored.

In strict mode, a `null` that MySQL refuses now names the field where `external.columnMap` gives its column another name. It named the remote column, and a row of a bulk update answered `INTERNAL_ERROR`. A new row that leaves out a field whose column is `NOT NULL` with no default answers `400 VALIDATION_FAILED` naming the field (`required`), where it answered `500 DATABASE_ERROR`.

A write that is stored costs no extra statement: the driver already reads the table's column types once. Before a row is refused by a reading ten seconds old or older, the catalog is read again, so a changed column counts without a reconnect.
