---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a list of more than 1,000 values no longer runs into the database's parameter limit on PostgreSQL and SQLite

Clause-②: no
Metadata-protocol: none

A filter with a very long `$in` or `$nin`, or a read of the records shared with a very large number of business units, was refused with `DATABASE_ERROR` (500) once the statement carried more than 65,535 values on PostgreSQL or 32,766 on SQLite. A list of more than 1,000 values is now sent as one value, so the statement stays small and the read answers. The rows are the same. A list of 1,000 values or fewer, and every list on MySQL, is sent exactly as before.

Not covered: a list compared with a `datetime` field, a list of numbers compared with a text column on SQLite, a list with a fraction compared with an integer column on PostgreSQL, and remote Turso. These keep one value per member.
