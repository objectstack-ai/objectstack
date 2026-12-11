---
'@objectstack/service-analytics': patch
---

fix(service-analytics)!: the ObjectQL `/analytics/sql` echo refuses a scalar comparison on a multi-value or JSON field, as the query does

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the SQL dry-run door's answer for a filter the query itself already refuses, whose refused request has no rewritten form -->

Who sees it: a report author, or a script or AI agent, asking `POST /api/v1/analytics/sql` for the SQL of a query served by the ObjectQL strategy, whose filter compares a multi-value or JSON-stored field (a `tags` field, a `select` declared `multiple: true`, or a single-value media field still stored as JSON) with `$in`, `$nin`, `$eq`, implicit equality, `$ne`, an ordering, `$between` or `$startsWith` / `$endsWith` / `$icontains`.

**BREAKING** for that dry run: it answered `200` with a plain statement such as `tags IN ($1)`, while the same query is refused `400 INVALID_FILTER` when it runs on a SQL or in-memory datasource, so the printed SQL described a query nothing runs. It now answers `400 INVALID_FILTER` with the sentence the native SQL strategy and the draft preview already give, naming the field and prescribing `$contains`.

- **Before:** the native SQL strategy refused the filter and the ObjectQL strategy printed SQL for it, so one `/analytics/sql` request answered `400` or `200` depending on which strategy served the cube.
- **After:** both strategies refuse it with one sentence, on every dialect. On a MongoDB datasource, whose driver answers such a filter, the query keeps its answer and only the dry run refuses.
- Unchanged: `$contains` / `$notContains` and the null predicates on such a field, and every operator on a scalar field, still print SQL; `/analytics/query` is unchanged.
- To get SQL for such a filter, write it as a membership test (`{ tags: { $contains: 'a' } }`).
