---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: on SQL Server an id with a fraction no longer reaches the row of the rounded number, and on PostgreSQL a text key is no longer judged by a number column whose name differs in case only

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says which ids an external table takes; `content/docs/data-modeling/external-datasources.mdx` does and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that names a number key of an external SQL Server table with a fraction or an exponent the column does not hold, or with digits that are not a plain number, and the caller sends the key's digits instead -->

**BREAKING** for a caller that names a number key of an external SQL Server table with a number the column does not hold, or with digits that are not a plain number.

SQL Server turns such a text into the column's own type, and a `decimal`, `numeric` or `money` column rounds it. On an external object that declares `id` as text over a `decimal(20,0)` key, a find, an update or a delete by `"1.4"` answered, changed or removed the row whose key is `1`, and reported success.

- An id with more digits after the point than the key column keeps no longer reaches the row of the rounded number. It answers `400`, with nothing read or written: `INVALID_FILTER` from a filter, and `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id. The fix is to send the key as the record answers it.
- The same `400` replaces the `500` SQL Server answered for a fraction or an exponent over a whole-number or `bit` key, and for an exponent over a `decimal`, `numeric` or `money` key. Over a `float` or `real` key, a fraction or an exponent that no JavaScript number holds, or that is too small for the type, is refused. Over a `real` key, so is one with more than six digits that is not the key as the record answers it.
- Over a `decimal`, `numeric`, `money`, `float` or `real` key, a text of digits and signs that is not a plain number is refused with the same `400`, also where it was accepted before, such as an amount with a sign or separators. The fix is to send the digits alone.
- A filter on a lookup whose remote column is a number follows the same rule.
- A number the column holds is still found in any plain spelling: `"1.50"` and `"1.500"` over a `decimal(10,2)`, `"1.0"` over a `decimal(20,0)`. A table whose key is text is unchanged. So is a whole number: over a `bit` key every one but `0` still names `1`.

On PostgreSQL, a table may hold a text column and a number column whose names differ in case only, such as `"ID"` and `id`. An object whose `id` maps to the text one answered `400` for a key such as `"1.0"`, though a row has it. Each column is now judged by its own type.

The driver asks SQL Server for the table's column types the first time a request carries a fraction, an exponent or another text of digits and signs that is not a plain number, once per table. A whole id costs no extra statement.
