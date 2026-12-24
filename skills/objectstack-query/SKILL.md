---
name: objectstack-query
description: >
  Write an ObjectQL query over ObjectStack records: filter, sort, paginate,
  aggregate by group, expand related records, full-text search. Use when writing
  a query in app code or a hook, or choosing a pagination strategy. Not for a
  business question answered from the app's records: a number, ranking or
  governed metric (objectstack-ask); adding objects or fields
  (objectstack-data); a list view's filter or a dashboard dataset
  (objectstack-ui); an API endpoint (objectstack-api).
license: Apache-2.0
compatibility: Requires @objectstack/spec 19.x (Zod v4 schemas)
metadata:
  author: objectstack-ai
  version: "19.0.0"
  domain: query
  tags: query, filter, sort, paginate, aggregate, ObjectQL, full-text
---

# Query Design — ObjectStack Query DSL

## First checks

1. **Version.** Where the installed `@objectstack/spec` version differs from this skill's
   `compatibility` line, the installed contract is right.
2. **Read what exists**: the object's fields (declared or platform-injected; a query invents
   none), which of them are relation fields, and its `searchableFields`.
3. **Read the contract; never recall a key or an operator.**
   [references/_index.md](./references/_index.md) lists the query and filter schemas;
   `data/data-engine.zod.ts` beside them holds each engine method's option keys.
4. **Verify**: `os validate` reads no query in code, so run it (`os data query` or a vitest
   test); it judges query metadata (a list view's filter, a dashboard dataset).

## Calling convention

`object` is the FIRST ARGUMENT of an engine call, never a key of the bag:

<!-- os:check -->
```typescript
import type { IDataEngine } from '@objectstack/spec/contracts';
declare const engine: IDataEngine;
declare const name: string;
const rows = await engine.find('task', {
  where: { status: { $in: ['open', 'blocked'] }, title: { $icontains: 'launch' } },
  fields: ['title', 'status', 'owner_id'], // owner_id, the record owner ("assignee"), is the key `expand` reads
  orderBy: [{ field: 'priority', order: 'desc' }, { field: 'created_at', order: 'desc' }],
  limit: 20,
  expand: { owner_id: { object: 'user', fields: ['name', 'email'] } },
});
const [dup] = await engine.find('project', { where: { name }, limit: 1, context: { isSystem: true } });
const perRegion = await engine.aggregate('deal', {
  where: { stage: 'closed_won' },
  groupBy: ['region'],
  aggregations: [
    { function: 'sum', field: 'amount', alias: 'total' },
    { function: 'count_distinct', field: 'owner_id', alias: 'owners' },
    { function: 'count', alias: 'large', filter: { amount: { $gte: 10000 } } },
  ],
});
```

Each method's keys are a **closed set**: a key outside it is refused by name with the legal
list, never ignored. An `aggregate` bag takes no `fields`, `orderBy` or `limit`: grouped
fields are selected for you, and each measure is read, and named in `having`, under its
`alias`. A literal that carries `object` is a `QueryAST`: an `expand` value or the protocol's
`findData` `query`, never an engine bag.

Operators, one example each in [filter rules](./rules/filters.md#operator-reference): `$eq`
`$ne` `$gt` `$gte` `$lt` `$lte` `$in` `$nin` `$between` `$contains` `$notContains`
`$startsWith` `$endsWith` `$icontains` `$like` `$ilike` `$null` `$exists` `$empty`. A bare
value is equality, sibling keys AND, `$and` / `$or` take arrays and `$not` one condition.

## Traps

Each is accepted and answers, wrong or slow, with no error.

1. **A read with no `context` runs as whatever identity the caller carried.** In a hook, job
   or endpoint the org-scoping hooks then return **fewer rows**, indistinguishable from
   "there is no data". Pass `{ isSystem: true }` for a system read, otherwise the caller's
   own context. On a read it may also be a trailing `{ context }` argument, which wins.
2. **`$contains`, `$notContains`, `$startsWith` and `$endsWith` compare CASE-SENSITIVELY.**
   Text a user typed wants `$icontains` (ASCII folding only):
   `{ email: { $icontains: '@company.com' } }`. `$like` / `$ilike` match the WHOLE value and
   you write the `%`: `{ name: { $like: 'acme' } }` is an exact match.
3. **A column with no value fails every ordering test**, in `where`, a measure's `filter` and
   `having` alike: `{ amount: { $lte: 0 } }` skips the rows with no amount. Say
   `{ $or: [{ amount: { $lte: 0 } }, { amount: { $null: true } }] }`. And `$null` misses a
   text field saved blank: `{ notes: { $empty: true } }` judges by the declared type (null,
   plus `''` on text, `[]` on a multi-value field).
4. **`expand` reads the foreign key off each row.** A projection that drops it returns rows
   with no related data. A key is a relation field (`lookup`, `master_detail`, `user`,
   `tree`); the engine skips any other. Of a nested value only `fields`, `where` and a
   further `expand` (three levels) take effect: to page or sort related records, query the
   related object.
5. **A page needs `orderBy`, and a keyset must match it.** Deep or infinite scroll is keyset
   paging, a `where` on the sort key past the last row seen, in the sort's direction (`$lt`
   under `desc`, `$gt` under `asc`), plus `limit`:
   `{ where: { created_at: { $lt: lastSeen } }, orderBy: [{ field: 'created_at', order: 'desc' }], limit: 20 }`.
   An `offset` still scans the rows it skips. A `select` / `radio` sort follows the declared
   option order (`desc` reverses it; codes no option lists, then empty values, last either
   way), while `$gt` / `$lt` compare the stored code: page that sort by `offset`.
6. **`where` scopes the rows before grouping; `having` filters the groups; a measure's own
   `filter` scopes that measure.** A total and a conditional count share one call. A date
   bucket is `groupBy: [{ field: 'closed_at', dateGranularity: 'month' }]`, never bucketed
   by hand. Under a non-UTC `timezone` it runs in the database only on a driver declaring
   `supports.zonedDateBucketing` (PostgreSQL) with an area/location zone (`Asia/Taipei`);
   `+08:00`, or any other driver, keeps the whole call in memory (the same buckets).
7. **A date computed at module load freezes into the built artifact.** In filter metadata,
   and in a hand-issued query, write a token: `'{today}'`, `'{30_days_ago}'`,
   `'{current_user_id}'`. `'{current_iso_week}'` is a week key for a text field; a date
   field takes `{ $gte: '{current_week_start}', $lte: '{current_week_end}' }` (`*_end`
   covers the whole day). Now, shifted by days a number field of the record holds, is a
   comparand, `{ due_at: { $lt: { $now: true, addDays: { $field: 'grace_days_offset' } } } }`,
   never a stored formula field ([filter rules](./rules/filters.md#now-anchored-comparands)).

## Full-Text Search

`search` is a bare string, with `searchFields` beside it to narrow:
`engine.find('article', { search: 'machine learning', searchFields: ['title', 'content'] })`.
Whitespace-separated terms are AND-ed, each an `$icontains` across the fields; a
`select` / `status` field matches by option *label*. Omitted, `searchFields` is the object's
`searchableFields` or its default set; it only narrows. `count` and `aggregate` take the
same pair.

- **`search` never traverses**: a dotted path (`project_id.name`) is refused at the protocol
  door and when it stands alone; beside real fields the engine drops it silently. A
  relation condition in `where` is a filter, not a search. To search by a related record's
  title, mirror it into a **stored** field of the queried object (**objectstack-data →
  Search Fields**) and name that: `searchFields: ['title', 'project_name']`.
- **Six knobs validate, then do nothing**: `fuzzy`, `boost`, `operator`, `minScore`,
  `language`, `highlight` of the object form `search: { query, fields }`.

## Removed keys

`tsc` types all six `never`, and a query carrying one is refused with the replacement
(retirement procedure: **objectstack-upgrade**).

| Removed | Write |
|:--|:--|
| `query.cursor` | keyset paging (trap 5) |
| `query.joins` | `expand` to display; to filter, a condition under the relation field: `{ customer: { country: 'US' } }` |
| `query.distinct` | `groupBy` the fields: one row per unique combination |
| `query.windowFunctions` | report or dashboard metadata, or rank in app code |
| aggregation `distinct: true` | `count_distinct` |
| `array_agg` / `string_agg` | read the rows with `fields` and shape them in the caller |

## Where to go

| Need | Open |
|:-|:-|
| `$like` reach, two columns compared (`{ $field }`), relation filters and their limits, the token vocabulary | [rules/filters.md](./rules/filters.md) |
| Functions, date buckets, `having`, per-measure `filter`, ranking, running totals | [rules/aggregation.md](./rules/aggregation.md) |
| Offset and keyset patterns | [rules/pagination.md](./rules/pagination.md) |
| The whole language with examples | https://objectstack.ai/docs/protocol/objectql/query-syntax |
| A list view's or nav item's `filter` (`VIEW_FILTER_OPERATORS`: `equals`, `icontains`, `is_null`, …), a dataset measure's `filter`, dashboards, reports | **objectstack-ui** |
| Fields, indexes for sort keys, `searchableFields` | **objectstack-data** |
