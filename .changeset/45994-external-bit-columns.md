---
"@objectstack/spec": patch
"@objectstack/driver-sql": patch
"@objectstack/service-datasource": patch
---

fix(datasource): a column of several bits is imported as text, and the SQL driver reads, filters and writes it as its digits

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** for an import of an external table with a column of several bits.

- **The import.** FROM: every `bit` column became a yes/no field, so `bit(8)` with `00000101` read as `true`. TO: a column of one bit is still yes/no. A wider one, and PostgreSQL's `bit varying`, becomes a text field, and its value reads `00000101`.
- **The driver.** It reports the width of such a column: `bit(8)`, where it said `bit`. A text field over it reads, filters, searches, sorts into groups and is written as its digits, on MySQL and on PostgreSQL. Before, MySQL answered raw bytes and matched no filter on the digits, and PostgreSQL answered an error to "contains" and "starts with". On MySQL a write, and on PostgreSQL a write to a `bit(n)`, that is not exactly that many digits is refused with the field's name.
- **"Contains" and the other text filters on PostgreSQL** work on every external column that is not text, such as `uuid`. Before, they answered an error, and so did a search of the object.
- **The check of a binding.** A yes/no field over a column of several bits is now reported as lossy. It does not stop a start or a write.

An object imported before keeps its yes/no field and its answers, also when its table is imported again; the import's `review` then names the field. To read the digits, change that field's type to `text`.

<!-- adr-0087: not-required (no-migration-prescription) a yes/no field over such a column stays valid and answers as before; whether a field has one depends on the width of a column in the external database, which no rewrite of the metadata can read -->
