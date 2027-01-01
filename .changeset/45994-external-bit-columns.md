---
"@objectstack/spec": patch
"@objectstack/driver-sql": patch
"@objectstack/service-datasource": patch
---

fix(datasource): a column of several bits is imported as text, and the SQL driver reads, filters and writes it as its digits

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** for an external table with a column of several bits: for an import of it, and on MySQL for a text field already bound to one by hand.

- **The import.** FROM: every `bit` column became a yes/no field, so `bit(8)` with `00000101` read as `true`. TO: a column of one bit is still yes/no. A wider one, and PostgreSQL's `bit varying`, becomes a text field, and its value reads `00000101`.
- **The driver.** It reports the width of such a column: `bit(8)`, where it said `bit`. A text field over it reads, filters, searches, sorts into groups and is written as its digits, on MySQL and on PostgreSQL. FROM, on MySQL: such a field, bound by hand, read raw bytes, a filter by the decimal number (`5`) found the row, and a write took a number. TO: it reads `00000101`, a filter by `00000101` finds the row and one by `5` does not, and a write takes the digits. So change such filters and writes to the digits. On PostgreSQL "contains" and "starts with" answered an error before. A write of another number of digits than a `bit(n)` has is refused with the field's name. On MySQL so is every other text; PostgreSQL judges the value itself, so it also reads `x05` as `00000101`, and an empty text for a `bit(n)` is not stored but still answers a `500`.
- **"Contains" and the other text filters on PostgreSQL** work on every external column that is not text, such as `uuid`. Before, they answered an error, and so did a search of the object.
- **The check of a binding.** A yes/no field over a column of several bits is now reported as lossy. It does not stop a start or a write. Two bindings that were refused are now lossy too: a yes/no field over `bit varying`, and a JSON field over `bit(8)`. `canonicalizeSqlType` answers a new class, `bits`, for these columns.

An object imported before keeps its yes/no field and its answers, also when its table is imported again; the import's `review` then names the field. To read the digits, change that field's type to `text`.

<!-- adr-0087: not-required (no-migration-prescription) a yes/no field over such a column stays valid and answers as before; whether a field has one depends on the width of a column in the external database, which no rewrite of the metadata can read -->
