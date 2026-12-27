---
'@objectstack/driver-sql': patch
---

fix(driver-sql): on PostgreSQL, a filter with a decimal on a rating returns rows instead of a 500

Clause-②: no
Metadata-protocol: none

On PostgreSQL, a filter that compared a `rating` field with a number that has a fraction, such as "rating greater than 3.5", answered `500 DATABASE_ERROR`. So did the same filter on a number field of an external table whose column is `smallint`, `integer` or `bigint`. SQLite and MySQL answered the matching rows.

PostgreSQL now returns the same rows as SQLite and MySQL, for `$eq`, `$ne`, `$gt`, `$gte`, `$lt`, `$lte`, `$in`, `$nin` and `$between`. This holds wherever a filter is accepted: a list, a count, a distinct list, a report measure's own filter, and an update or delete by filter.

A filter with a whole number runs the same statement as before and still uses an index on the column. A filter with a fraction on an integer column cannot use that index. The first such filter on a table also reads the column types from the PostgreSQL catalog.
