---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a filter on a date-time value you read back now finds the row on PostgreSQL

Clause-②: no
Metadata-protocol: none

A read presents a `datetime` value to the millisecond, but PostgreSQL stores it to the microsecond, so a filter such as `where: { updated_at: <the value a read returned> }` matched no row there. The same applied to `$eq`, `$in`, `$ne` and `$nin`, and to any value the database stamped itself (`updated_at` on every update, a `NOW()` default). SQLite and MySQL store the millisecond itself, so they already matched.

`driver-sql` now compares an instant on a declared `datetime` column at the millisecond a read presents, on every dialect:

- `$eq`, and the bare `{ field: value }` form, match the whole millisecond: `col >= t AND col < t + 1 ms`.
- `$in` matches any of its members' milliseconds.
- `$ne` and `$nin` are the exact complements. As with every negative operator, a row with no value matches them.

On SQLite and MySQL the rows returned do not change. A comparand that is not an instant (`null`, or text that is not a date-time) compiles as it did before. `$gt`, `$gte`, `$lt`, `$lte` and `$between` are not changed.
