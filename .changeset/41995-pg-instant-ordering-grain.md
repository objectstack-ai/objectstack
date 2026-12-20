---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a before/after filter on a date-time value you read back now agrees with that value on PostgreSQL

Clause-②: no
Metadata-protocol: none

A read presents a `datetime` value to the millisecond, but PostgreSQL stores it to the microsecond. So on PostgreSQL a row stored at `10:00:00.123456` and read as `10:00:00.123` still matched `$gt: '10:00:00.123'`, and was missed by `$lte` and by `$between` with that value as either end. SQLite and MySQL store the millisecond itself, so they answered the other way.

`driver-sql` now compares `$gt`, `$gte`, `$lt`, `$lte` and `$between` on a declared `datetime` column at the millisecond a read presents, on every dialect, as it already does for `$eq`, `$in`, `$ne` and `$nin`:

- `$gt t` matches values from the next millisecond on, and `$lte t` matches values up to the end of `t`'s millisecond.
- `$gte t` and `$lt t` start or stop at the start of `t`'s millisecond.
- `$between [a, b]` matches from the start of `a`'s millisecond to the end of `b`'s.
- A comparand with digits past the millisecond is read as the millisecond it falls in.

What changes for you on PostgreSQL: a delta read such as `updated_at > <the last value you read>` no longer returns the row you read again. A row written later within that same millisecond is not returned either, which is what SQLite and MySQL already did. On SQLite and MySQL the rows returned do not change. A comparand that is not an instant (`null`, or text that is not a date-time) compiles as it did before.
