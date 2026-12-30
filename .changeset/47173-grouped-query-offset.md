---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/driver-sql': patch
---

fix(metadata-protocol)!: a grouped query skips `offset` groups before `limit` cuts them, or is refused without `orderBy`

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up #47172

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that asked for a later page and was given the first one -->

**BREAKING** for a request that sends a non-zero `offset` (or `skip`) with `groupBy` or `aggregations` to `POST /api/v1/data/OBJECT/query`. The door accepted the key and dropped it: page 2 was page 1 again, with a `200`.

With `orderBy`, now served in the statement that groups, on SQLite, PostgreSQL and MySQL:

- `offset` groups of the sorted answer are skipped, then `limit` counts. Without `limit`, every group after them is answered.
- Groups that are equal in the order asked for follow the grouped fields, so pages neither repeat nor miss one.
- `total` counts every group whatever the page, and `hasMore` says whether groups follow it. An `offset` past the last group answers no records and the true `total`.

Now refused, before anything is read:

- `400 INVALID_QUERY`: a non-zero `offset` without `orderBy`, because groups without an order come in no fixed one. Add `orderBy` over a grouped field or an aggregation alias, or leave `offset` out. `offset: 0` is answered as before.
- `400 QUERY_ROW_BUDGET_EXCEEDED`, only where `OS_DATA_QUERY_ROW_BUDGET` is set: `offset` counts towards the budget, as it does for a list of records.

What a grouped query with `orderBy` was already refused for is refused with `offset` too: beside a `having`, beside a date bucket the database does not compute, and on an object whose driver does not sort groups in its own statement.

`@objectstack/objectql` and `@objectstack/driver-sql`: the in-process order-and-cut request takes `offset`. Absent, nothing changes.
