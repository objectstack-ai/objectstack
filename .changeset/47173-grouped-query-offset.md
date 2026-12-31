---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/driver-sql': patch
---

fix(metadata-protocol)!: a grouped query skips `offset` groups before `limit` cuts them, and its pages follow one order

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up #47172

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that asked for a later page and was given the first one -->

A query with `groupBy` or `aggregations` and a non-zero `offset` (or `skip`) was answered `200` with the first page again: the key was accepted and dropped. This holds wherever a caller's query reaches the data protocol's `findData`: `POST /api/v1/data/OBJECT/query`, and the runtime's `query` and `find` data actions.

Now the statement that groups also skips:

- `offset` groups of the ordered answer are skipped, then `limit` counts. Without `limit`, every group after them is answered.
- The order is the query's `orderBy`, then the grouped fields it does not name. Without `orderBy` it is the grouped fields alone, ascending, a group with no value last. Pages neither repeat nor miss a group while the data stays the same.
- `total` counts every group whatever the page, and `hasMore` says whether groups follow it. An `offset` past the last group answers no records and the true `total`.

**A grouped query with a `limit` and no `orderBy` now takes that order too**, so that its first page agrees with the second. It used to answer the first groups in whatever order the database gave them, so which groups a small `limit` keeps can change. It is still one statement, and it is never refused for this: where the database cannot order the groups in that statement, it is answered as before. Name an `orderBy` to choose the order. Without `limit` and `offset` nothing changes.

**BREAKING** for a grouped query with a non-zero `offset` that was answered with the first page and is now refused:

- `400 INVALID_QUERY`, where the database cannot skip groups in its own statement: beside a `having`, beside a date bucket, time zone or measure filter the database does not compute, on an object whose driver does not sort groups in its statement, on a server without window functions (MySQL before 8.0, MariaDB before 10.2), and where an aggregation alias is `__os_total_groups`. Leave `offset` out, or leave out the part the message names.
- `400 QUERY_ROW_BUDGET_EXCEEDED`, only where `OS_DATA_QUERY_ROW_BUDGET` is set and `offset` plus the page is over it, as for a list of records. Ask for a smaller window.

**On a server without window functions**, a grouped query with an `orderBy` is refused with the same `400 INVALID_QUERY` and its reason. It failed there before, with a server error. The driver asks a MySQL-family server for a window function when it connects.

A grouped query with a `limit` or an `orderBy` answers its columns under the names the query gives them. Two names that differ only by case came back renamed on SQLite when the query had an `orderBy`.

`@objectstack/objectql` and `@objectstack/driver-sql`: the in-process order-and-cut request takes `offset`. Absent, nothing changes. `SqlDriver` gains the read-only `serverWindowFunctions`.
