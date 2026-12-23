---
'@objectstack/driver-sql': patch
'@objectstack/driver-sqlite-wasm': patch
---

fix(driver-sql)!: a key text the database would round no longer reaches the neighbouring row of an external table

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that spells an integer key with a fraction, an exponent or more than 64 bits, and the caller sends the digits instead -->

**BREAKING** for a caller that writes the integer key of an external table with a fraction or an exponent.

On an external object that declares `id` as text over an integer key, the database rounded such an id to another key. By `"9007199254740993.0"` a GET, PATCH or DELETE reached row `9007199254740992` on SQLite, by `"9007199254740993.5"` row `9007199254740994` on SQLite and MySQL, and each reported success. PostgreSQL answered 500. On SQLite the same happened for the 1024 integers just below the smallest 64-bit one, whatever `id` was declared.

- FROM an id with a fraction, an exponent, or more digits than 64 bits hold reaching a row of a table whose key column is an integer, or answering 500, TO `400`, with nothing read or written: `INVALID_FILTER` from a filter, and `VALIDATION_FAILED` naming `id` where a row is created or the driver is called by id. The fix is to send the key as its digits.
- `"1.0"` and `"1e0"` are refused there too. They reached row `1` on SQLite and MySQL.
- A filter on a lookup whose remote column is an integer follows the same rule.
- On MySQL, which reads the number a text starts with, `"9007199254740993.5x"` is refused like `"9007199254740993.5"`.
- Over a floating-point key column, and over a decimal one on SQLite, only a fraction or an exponent that no JavaScript number holds is refused. A SQLite decimal declared with no fraction digits follows the integer rule.
- A decimal key on MySQL and PostgreSQL is unchanged. The database compares it with a single text exactly, so `"1.00"` names the key 1.00 and `"1.004"` names none.
- A table whose key is really text is unchanged: `"1.0"` and `"7e22"` are ordinary keys there. So are the platform's own tables, and SQL Server and Oracle.

The driver reads the column types from the database's catalog, once per table, the first time a request carries such a text.
