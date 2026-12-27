---
'@objectstack/spec': patch
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
---

feat(drivers): a SQL driver can change a number by an amount, with a bound, in one statement

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none: only a driver's own caller can reach this. The option an app writes comes with the engine's half, and is taught then.

`IDataDriver` gains an optional member, `incrementById(object, id, change, options?)`. "Take 3 if there are 3" is one statement: `driver.incrementById('stock', id, { increment: { qty: { by: -3, min: 0 } } })`. The database adds and checks, so 20 buyers of 10 units get 10 sales, where reading the number and writing it back sells more than there is.

- `min` and `max` are optional and inclusive. Several fields, and ordinary values in `set`, are written together or not at all. `where` adds a condition on the stored row.
- It answers the row it wrote, or `null` when nothing was written: no such row, a bound, an empty field (never read as 0), or the condition.
- Decimals come out as decimals: taking 0.1 three times from 0.3 leaves 0 on every database. Whole numbers are exact up to 2^53.

`@objectstack/driver-sql` implements it on PostgreSQL, MySQL and SQLite (`@objectstack/driver-sqlite-wasm` inherits it). SQL Server, Oracle and remote Turso answer `NOT_IMPLEMENTED` / 501 and write nothing. So does a 4-byte float column (PostgreSQL `real`, MySQL `FLOAT`), which old tables may still hold: it keeps about 7 digits, so 20000000 less 1 would be stored as 20000000. Convert the column to a decimal type first. A driver that does not have the member is unaffected.

New exported types in `@objectstack/spec/contracts`: `DriverIncrement`, `DriverIncrementChange`.
