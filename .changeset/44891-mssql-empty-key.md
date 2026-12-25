---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: on SQL Server an empty or blank id no longer reaches row 0 of an external table keyed by a number

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says which ids an external table takes; `content/docs/data-modeling/external-datasources.mdx` does and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that names a number key with a text holding no letter and no digit, and the caller sends the key's digits instead -->

**BREAKING** for a caller that names a number key of an external SQL Server table with an empty or blank text.

SQL Server reads such a text as 0. On an external object that declares `id` as text over an `int`, `bigint`, `float` or another number key, a find, an update or a delete by `""` or `" "` answered, changed or removed the row whose key is `0`, and reported success. A lone `"-"` did the same over a whole-number key.

- FROM an id with no letter and no digit reaching row `0` of a SQL Server table whose key column is a number, or answering 500 where it is a decimal, TO `400`, with nothing read or written: `INVALID_FILTER` from a filter, and `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id. The fix is to send the key as its digits. MySQL tables answer the same.
- A filter on a lookup whose remote column is a number follows the same rule. To find records without a related record, compare the lookup with `null`.
- A create that sends `id: ''` still counts as one without an id.
- A table whose key is text is unchanged: `""` and `" "` are ordinary keys there. So are a `uniqueidentifier` key, which answers the server's own error, and every other text: `"abc"` over a number key still answers a 500, and `"false"` over a `bit` key still names its `0`.

The driver asks SQL Server for the table's column types the first time a request carries such a text, once per table. An ordinary id costs no extra statement.
