---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: on MySQL an id that is not a number no longer reaches row 0, or the row its first digits name, of an external table

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that names a number key with a text that is no number, and the caller sends the key's digits instead -->

**BREAKING** for a caller that names a number key of an external MySQL table with a text that is not a number.

MySQL compares such a text with a number column as the number it starts with, or as 0. On an external object that declares `id` as text over a number key, a read by `"1abc"` answered row `1`, and a read by an empty id, a space or `"abc"` answered row `0`. A bulk update by an id of one space changed row `0` and reported success. Where the server runs without strict mode, a PATCH or a DELETE by `"1abc"` changed or removed row `1`.

- FROM an id that is empty or is not a number reaching a row of a MySQL table whose key column is an integer, a decimal or a float, or answering 500, TO `400`, with nothing read or written: `INVALID_FILTER` from a filter, and `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id. The fix is to send the key as its digits.
- A filter on a lookup whose remote column is a number follows the same rule, an empty text included. To find records without a related record, compare the lookup with `null`.
- A number keeps reaching its row with a sign, leading zeros or spaces around it. A decimal key still takes any spelling of its number.
- A table whose key is really text is unchanged: `"1abc"` is an ordinary key there. So are the platform's own tables, and the other databases.

On MySQL the driver reads the column types of an external table from the database's catalog, the first time a request carries a text that is not a number. It reads them once per table; if the catalog does not answer, the next such request asks again.
