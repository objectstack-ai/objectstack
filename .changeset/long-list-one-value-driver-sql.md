---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a list of more than 1,000 values no longer runs into the database's parameter limit on PostgreSQL and SQLite

Clause-②: no
Metadata-protocol: none

A filter with a very long `$in` or `$nin`, or a read of the records shared with a very large number of business units, was refused with `DATABASE_ERROR` (500) once the statement carried more than 65,535 values on PostgreSQL or 32,766 on SQLite. A list of more than 1,000 values is now sent as one value, so the statement stays small and the read answers. The rows are the same, also where a column stores a field in another type than it is declared with. A list of 1,000 values or fewer, and every list on MySQL, is sent exactly as before.

Not covered, and still sent with one value per member: a list compared with a `datetime` field, a list on SQLite that mixes text and numbers or has a number with more than four decimals, a list with a fraction compared with an integer column on PostgreSQL, and remote Turso.
