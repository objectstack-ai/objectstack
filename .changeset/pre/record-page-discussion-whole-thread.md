---
'@objectstack/rest': patch
---

fix(rest): the record page payload serves the whole discussion past the data page size

Clause-②: no
Metadata-protocol: none

`POST /data/{object}/{id}/page` with `discussion: true` now returns every comment of the record's thread and every reaction of those comments on a deployment that sets a data page size (`OS_DATA_DEFAULT_PAGE_SIZE` or `OS_DATA_MAX_PAGE_SIZE`), as the record page contract declares ("the whole thread"). Before, it returned only the deployment's first page of each, with nothing in the answer to say rows were missing. The server now reads the next page while the data door answers `hasMore`, ordered by `created_at` and then `id` so rows that share a timestamp are neither repeated nor skipped across pages.

On a deployment that also sets a query row budget (`OS_DATA_QUERY_ROW_BUDGET`), the last page is cut to end at the budget. A thread with more rows than the budget is answered with the data door's own refusal (`QUERY_ROW_BUDGET_EXCEEDED`, status 400), in the discussion part for the comments or in its `reactions` for the reactions. It is never answered with the rows read so far. A deployment that sets only a row budget already answered this way. Deployments that set none of these limits see no change.
