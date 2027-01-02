# Aggregation Rules

Answering a user's question over MCP (`aggregate_records`), not writing a query in code: see **objectstack-ask**.

## Aggregation Functions

| Function | SQL Equivalent | Purpose | Requires `field` |
|:---------|:---------------|:--------|:-----------------|
| `count` | `COUNT(*)` / `COUNT(field)` | Count rows | Optional |
| `sum` | `SUM(field)` | Sum numeric values | Yes |
| `avg` | `AVG(field)` | Average numeric values | Yes |
| `min` | `MIN(field)` | Minimum value | Yes |
| `max` | `MAX(field)` | Maximum value | Yes |
| `count_distinct` | `COUNT(DISTINCT field)` | Count unique values | Yes |

> ✅ **All six are portable.** `count_distinct` lowers to `COUNT(DISTINCT x)`
> on `driver-sql` and turso's remote transport.
> `distinct: true`, `array_agg` and `string_agg` are removed keys — see the
> removal table in `SKILL.md`.

## Basic Aggregation

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
// SQL: SELECT COUNT(*) AS total_orders FROM order
const query: QueryInput = {
  object: 'order',
  aggregations: [
    { function: 'count', alias: 'total_orders' }
  ]
};
```

## Aggregation with GROUP BY

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
// SQL: SELECT region, SUM(amount) AS total, AVG(amount) AS average
//      FROM sale GROUP BY region
const rows = await engine.aggregate('sale', {
  groupBy: ['region'],
  aggregations: [
    { function: 'sum', field: 'amount', alias: 'total' },
    { function: 'avg', field: 'amount', alias: 'average' },
  ],
});
```

Never list the grouped fields in `fields`: each is in the result rows already,
and `engine.aggregate()` refuses that key by name.

## Date-Bucketed Grouping (dateGranularity)

`groupBy` entries can be structured objects that bucket a date/timestamp
field into uniform periods — this is the supported way to build time-series
aggregations (never bucket by hand in app code):

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
// Revenue per quarter per region
const query: QueryInput = {
  object: 'deal',
  groupBy: [
    'region',
    { field: 'closed_at', dateGranularity: 'quarter' }
  ],
  aggregations: [
    { function: 'sum', field: 'amount', alias: 'revenue' }
  ]
};
// Result rows: { region: 'us', closed_at: '2025-Q1', revenue: 42000 }, ...
```

- Granularities: `day`, `week`, `month`, `quarter`, `year` (weeks are
  ISO-8601, starting Monday).
- Optional `alias` renames the projected column, never the buckets:
  `{ field: 'closed_at', dateGranularity: 'quarter', alias: 'quarter' }`
  puts the bucket under `quarter` instead of `closed_at`. Read the
  result under `alias ?? field`, and use that same name in `having` and `orderBy`.
- The engine pushes bucketing down to the driver (`to_char` / `date_format` /
  `strftime`, never `date_trunc`) when the dialect supports
  that granularity, and transparently falls back to in-memory bucketing
  otherwise — results are correct either way, **including the column keys**.

## HAVING Clause

> ✅ **Enforced.** The engine applies `having` AFTER aggregation
> (both the native-driver path and the in-memory fallback), referencing the
> **aggregated row's columns** — aggregation aliases and groupBy projections.
> Ordinary FilterCondition operators plus `$and`/`$or`/`$not`; an unknown
> operator is rejected loudly, never ignored.

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
// ✅ Only customers with more than 5 orders
const rows = await engine.aggregate('order', {
  groupBy: ['customer_id'],
  aggregations: [{ function: 'count', alias: 'order_count' }],
  having: { order_count: { $gt: 5 } },
});
```

`having` filters *groups*; `where` filters the *input rows* before grouping —
use `where` to shrink the scan, `having` to threshold the aggregates. `avg` /
`min` / `max` over no values is `null`, and no value fails every ordering test
([filter rules](./filters.md)): `having: { average: { $lte: 0 } }` drops it.

### Ordering and paging groups

`engine.aggregate()` takes no `orderBy`, `offset` or `limit`. The data query door
(`POST /api/v1/data/{object}/query`) does, on a SQL database:

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
const query: QueryInput = {
  object: 'sale',
  groupBy: ['region'],
  aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }],
  having: { total: { $gt: 1000 } },
  orderBy: [{ field: 'total', order: 'desc' }],
  limit: 10,
};
```

- An `orderBy` key names a column of the aggregated row; another name is
  `400 INVALID_SORT`. Without `orderBy`, pages follow the group keys, ascending.
  `total` counts every group.
- All three work beside a `having` that compares number columns of the row (a
  count, a sum, an average, the smallest or largest number) with numbers, or tests
  any column for a value (`null`, `$null`, `$exists`). The order, the page and
  `total` are of the groups it keeps.
- Beside any other `having` (text, a date, another column), `orderBy` or `offset`
  is `400 INVALID_QUERY`; a `limit` alone still answers. A condition on a grouped
  field belongs in `where`.
- So it is when the database cannot order the groups: date buckets computed in
  memory, remote Turso, MySQL before 8.0, MariaDB before 10.2.

## Filtered Aggregation (FILTER WHERE)

> ✅ **Enforced.** A per-aggregation `filter` scopes that one measure, so a
> total and a conditional count share ONE call. A driver that declares
> `supports.aggregationFilter` (`driver-sql`; `driver-turso` outside remote
> mode) runs it in the database whenever the aggregate itself is pushed down
> (a date bucket the driver does not bucket natively keeps the whole call in
> memory; so does one under a non-UTC `timezone`, unless the driver declares
> `supports.zonedDateBucketing` — PostgreSQL via `driver-sql` — and the zone
> resolves to an area/location: `Asia/Taipei` buckets in the database,
> `+08:00` or `EST5EDT` never), compiled as that datasource's
> `where` is: it answers what the same condition answers there (text by the
> database collation) and is refused where it is — a `{ $field }` comparison on
> a column the object does not declare, `INVALID_FILTER` / 400. On any other driver the
> engine reads the scoped rows and evaluates the filter itself. A column with
> no value fails its ordering tests either way ([filter rules](./filters.md)).

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
// ✅ Total and conditional count in one call
const [row] = await engine.aggregate('user', {
  aggregations: [
    { function: 'count', alias: 'total' },
    { function: 'count', alias: 'active_count', filter: { status: 'active' } },
  ],
});
// An unknown operator inside `filter` refuses INVALID_FILTER/400 — it never
// silently answers the unfiltered number.
```

## Window Functions

`windowFunctions` is a removed key (see the removal table in `SKILL.md`). Two
working alternatives:

### Ranking / Top-N per Group

Model rankings in report/dashboard metadata (groupings + measures + sort),
or fetch the ordered rows and rank in app code:

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
// Top products per category — order the rows, rank in app code
const rows = await engine.find('product', {
  fields: ['name', 'category', 'sales'],
  orderBy: [
    { field: 'category', order: 'asc' },
    { field: 'sales', order: 'desc' },
  ],
});
// Assign category_rank while iterating: reset the counter when category changes.
```

### Running Total

Fetch the ordered rows and accumulate in app code:

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
const txns = await engine.find('transaction', {
  fields: ['date', 'amount'],
  orderBy: [{ field: 'date', order: 'asc' }],
});
let runningTotal = 0;
const withTotals = txns.map((t) => ({ ...t, running_total: (runningTotal += t.amount) }));
```

### Period-over-Period

Dashboard widgets declare it: **objectstack-ui → Period-over-period —
`compareTo`**. For ad-hoc comparisons, run two date-bucketed aggregations over
the two periods and join the buckets in app code.

## Common Mistakes

### ❌ Wrong: Aggregation without alias

`{ function: 'count' }` — `alias` is required: `{ function: 'count', alias: 'total' }`.
