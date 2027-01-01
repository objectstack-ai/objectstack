---
"@objectstack/objectql": patch
"@objectstack/driver-sql": patch
---

feat(objectql,driver-sql): a grouped query takes `orderBy`, `offset` and `limit` beside `having`

Clause-②: yes (widening)
Metadata-protocol: none

"The top five regions with more than 10,000 in sales" is now one query, and one statement in the database: `POST /api/v1/data/OBJECT/query` with `groupBy`, `having`, `orderBy` and `limit` answered `400 INVALID_QUERY`, and so did an `offset` beside `having`. The order, the page, `total` and `hasMore` are of the groups `having` keeps.

- It works for a `having` that compares number columns of the row (a count, a sum, an average, the smallest or largest number) with numbers, or tests any column for a value, under `$and`, `$or` and `$not`.
- Beside any other `having`, such as a condition on text, a date or another column, an `orderBy` or an `offset` is still refused, and the message names the condition. Put a condition on a grouped field in `where`.
- A `limit` alone beside a `having` of the first kind now answers the first groups by the grouped fields, ascending, as it does without `having`, so it agrees with the pages an `offset` reads after it. It answered them as the database gave them before.
