---
"@objectstack/objectql": patch
"@objectstack/metadata-protocol": patch
---

feat(objectql): a grouped query takes `orderBy`, `offset` and `limit` beside `having`

Clause-②: yes (widening)
Metadata-protocol: none

"The top five regions with more than 10,000 in sales" is now one query: `POST /api/v1/data/OBJECT/query` with `groupBy`, `having`, `orderBy` and `limit` answered `400 INVALID_QUERY`, and so did an `offset` beside `having`. The database orders the groups, `having` keeps some of them, and `offset` and `limit` take their part of the kept groups; `total` and `hasMore` count the kept groups.

- Every condition `having` takes works beside an order, on SQLite, PostgreSQL and MySQL alike: the same filter decides which groups stay.
- A `limit` alone beside `having` now answers the first groups by the grouped fields, ascending, as it does without `having`, so it agrees with the pages an `offset` reads after it. It answered them as the database gave them before.
- Each page reads every group the query forms, as a `having` with no order does. Put a condition on the rows in `where`, not in `having`, when it can go there.
- Unchanged: an order is still refused on a driver or a database server that does not order groups, and on an aggregate computed in the application.
