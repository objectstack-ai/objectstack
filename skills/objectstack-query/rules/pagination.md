# Pagination Rules

The REST block is a wire-shape fragment, so `check:skill-examples` skips it.

## Strategies Overview

| Strategy | Best For | Pros | Cons |
|:---------|:---------|:-----|:-----|
| Offset | UI page navigation, small datasets | Simple, random page access | Slow on large offsets, drift on inserts |
| Keyset (manual `where`) | Infinite scroll, real-time feeds | Consistent results, O(1) performance | No random page access |

> ⛔ `cursor` is a removed key (see the removal table in `SKILL.md`), and
> `QueryBuilder.cursor()` is gone with it. Implement keyset pagination with a
> `where` filter on the sort key (pattern below).

## Offset Pagination

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
// Page 1 (first 20 records)
const page1: QueryInput = {
  object: 'post',
  where: { published: true },
  orderBy: [{ field: 'created_at', order: 'desc' }],
  limit: 20,
  offset: 0
};

// Page 3 (records 41–60)
const page3: QueryInput = {
  object: 'post',
  where: { published: true },
  orderBy: [{ field: 'created_at', order: 'desc' }],
  limit: 20,
  offset: 40
};
```

### OData Compatibility

`top` is an alias for `limit` (for OData-style APIs):

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
// These are equivalent
const byLimit: QueryInput = { object: 'post', limit: 20 };
const byTop: QueryInput = { object: 'post', top: 20 };
```

## Keyset Pagination (Manual)

Keyset pagination uses the last record's sort key value to fetch the next
page, as a `where` filter on the sort field:

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
// First page
const first: QueryInput = {
  object: 'post',
  orderBy: [{ field: 'created_at', order: 'desc' }],
  limit: 20
};

// Next page — filter past the last record's sort key value
const next: QueryInput = {
  object: 'post',
  where: { created_at: { $lt: '2025-01-15T10:30:00Z' } },  // last seen value
  orderBy: [{ field: 'created_at', order: 'desc' }],
  limit: 20
};
```

**⚠️ CRITICAL:** The keyset `where` field MUST match the `orderBy` field, and
the comparison direction must match the sort order (`$lt` for `desc`, `$gt`
for `asc`). ❌ `where: { name: { $gt: 'John' } }` under an `orderBy` on
`created_at` is wrong: `name` is not the sort key.

Prefer a unique (or near-unique) sort key such as `created_at` or `id`;
duplicate key values can skip or repeat rows at page boundaries.

A sort by a single-value `select` / `radio` field follows the declared option
order, not the stored code: `desc` reverses it, and codes no option lists, then
empty values, come last either way. `$gt` / `$lt` still compare the stored
code, so no keyset matches that sort: page it by `offset`. A multi-value field
sorts by what it stores.

## Sorting with Pagination

**⚠️ CRITICAL:** Always combine `orderBy` with pagination for stable results.
❌ `{ object: 'user', limit: 20, offset: 0 }` has no `orderBy`: its results are
non-deterministic.

### Multi-field Sorting

<!-- os:check -->
```typescript
import type { QueryInput } from '@objectstack/spec/data';
// Sort by status (asc), then by created date (newest first)
const query: QueryInput = {
  object: 'task',
  orderBy: [
    { field: 'status', order: 'asc' },
    { field: 'created_at', order: 'desc' }
  ],
  limit: 50
};
```

## REST API Pagination Pattern

The list route takes the page as query parameters:

```typescript
// GET /api/v1/data/post?limit=20&offset=40&sort=-created_at
// Maps to:
{
  object: 'post',
  limit: 20,
  offset: 40,
  orderBy: [{ field: 'created_at', order: 'desc' }]
}

// Response (`count=false` omits `total`)
{
  object: 'post',
  records: [...],
  total: 150,
  hasMore: true
}
```

## Common Mistakes

### ❌ Wrong: Large offset values

`offset: 100000` makes the DB scan and discard the rows it skips. Use manual
keyset pagination (above) for deep pagination.

### ❌ Wrong: Forgetting limit (unbounded queries)

`{ object: 'user', where: { status: 'active' } }` has no `limit` — it returns ALL
records. Always set a `limit` for list queries.

## DISTINCT Queries

> ⛔ `distinct` is a removed key (see the removal table in `SKILL.md`), and
> `QueryBuilder.distinct()` is gone with it. Group by the fields instead: each
> unique combination becomes one result row.

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
// ✅ groupBy collapses duplicates
const rows = await engine.aggregate('order', {
  groupBy: ['customer_id', 'product_category'],
  aggregations: [{ function: 'count', alias: 'n' }],
});
```
