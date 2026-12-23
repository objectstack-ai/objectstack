---
'@objectstack/service-analytics': patch
---

fix(service-analytics): on PostgreSQL, a report filtered by a rating with a decimal answers instead of a 500

Clause-②: no
Metadata-protocol: none

On PostgreSQL, a report or dataset that compared a `rating` field with a number that has a fraction, such as "rating greater than 3.5", answered `500 DATABASE_ERROR`. SQLite and MySQL answered the right numbers.

PostgreSQL now answers the same numbers. This holds for a dataset's own filter, a measure's filter, a filter the viewer adds, an analytics query's `where`, a rating reached through a lookup, and an access rule on the object or on a joined one.

A filter with a whole number runs the same statement as before and still uses an index on the column. A filter with a fraction on a rating cannot use that index.
