---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: on an external table, a blank or rounded lookup value is refused, and is no longer stored as another record's id

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says which lookup values an external table takes

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a driver write whose lookup, or whose own id, is a text the number column would store as another id, and the caller sends the key's digits or null instead -->

**BREAKING** for server code that writes to an external table through the driver, where a lookup column is a number and the lookup is sent as a text the column cannot hold.

SQL Server stores `0` for an empty lookup, a space or a lone sign, and so does MySQL without strict mode. The row was then linked to the record whose key is `0`, and the write reported success. A `decimal(20,0)` column stored `"1.4"` as `1` on SQL Server, MySQL and PostgreSQL.

- FROM a lookup of `""`, `" "` or `"+"` stored as `0` in a number column, and `"1.4"` stored as `1` in a `decimal(20,0)` column, and on MySQL in a whole-number one, TO `400 VALIDATION_FAILED` naming the field, with nothing written. This holds for `create`, `bulkCreate`, `upsert`, `update`, `updateMany` and `bulkUpdate`. One such row refuses its whole batch. The fix is to send the related record's key as its digits, or `null` for no related record.
- Where SQL Server refused such a text itself, with an error that left as a 500, the answer is the same `400` now.
- A new row's own `id` follows the same rule over a MySQL `decimal` and a PostgreSQL `numeric` that declare a scale: `"1.4"` was stored as the key `1` there.
- The rule is the one a filter and a record's own id already follow, so a lookup over a whole-number column takes digits only: `"1.0"` is refused there too. On SQLite the same holds for a fraction over a whole-number column.
- Unchanged: a number sent as a number, a number text the column holds (`"12"`, `"1.50"` over a `decimal(10,2)`, `"1.4"` over a `float`), `null`, a lookup whose column is text, filters, and every table the platform made.

On MySQL a write costs no extra statement. On SQL Server, PostgreSQL and SQLite the driver reads the table's column types the first time a row carries such a text in a lookup or its `id`, once per table.
