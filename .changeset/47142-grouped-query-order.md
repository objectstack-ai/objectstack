---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(metadata-protocol)!: a grouped query sorts its groups by `orderBy` before `limit` cuts them, or is refused

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up #47172

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a request that asked for an order it was never given -->

**BREAKING** for a request that sends `orderBy` with `groupBy` or `aggregations` to `POST /api/v1/data/OBJECT/query`. The door accepted the key and dropped it: the groups came back in one order whatever was asked, and with `limit` a "top 5" held five groups that were not the top five, with a `200`.

Now served, in the statement that groups, on SQLite, PostgreSQL and MySQL:

- `orderBy` names a column of the answered row: a grouped field, a group's `alias`, or an aggregation's `alias` (which was refused `400 INVALID_SORT`).
- The groups are sorted, then `limit` cuts them. `total` counts every group and `hasMore` says whether some were cut.
- A `select` or `radio` group sorts in the order its options are declared, as a list of records does. A group with no value comes last in both directions.

Now refused, before anything is read, where the answer was `200` in an order nobody asked for:

- `400 INVALID_SORT`: `orderBy` names a field that is neither grouped nor an alias. The message lists the columns there are.
- `400 INVALID_QUERY`, with the reason: `orderBy` beside a `having`; beside a date bucket the database does not compute, which on SQLite and MySQL is every date bucket for a caller whose time zone is not UTC, and on PostgreSQL one for a caller whose time zone is a bare offset such as `+08:00`; or on an object whose driver does not sort groups in its own statement (in-memory, MongoDB, OData, Turso's remote mode).

If a request is refused, leave `orderBy` out and sort the answered groups yourself; with a `limit`, leave that out too, because an unsorted cut keeps arbitrary groups. A grouped query without `orderBy` is answered as before.

`@objectstack/objectql`: the in-process order-and-cut request (`AggregateOrderCutRequest`) takes `declaredOptionOrder`, which sorts a `select` or `radio` group key by its declared options. Absent, nothing changes.
