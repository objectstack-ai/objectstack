---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(spec): a query refusal inside an aliased filter names the key the caller sent, with the right code

Clause-②: no
Metadata-protocol: none

A data query that sends its filter under one of the `where` slot's transport spellings (`$filter`, `filter` or `filters`) and carries a wrong-kind value inside it is still refused `400 VALIDATION_FAILED`. Two things in the refusal's `fields[]` entry change:

- `field` names the key the caller sent, not the canonical `where` slot it folds onto. FROM: `query.where.$and` for `{ $filter: { $and: 42 } }`. TO: `query.$filter.$and`. Nested paths follow (`query.$filter.$and.1`).
- `code` is `invalid_type` where the value is present but of the wrong kind. FROM: `required`. TO: `invalid_type`. An entry with another code moves its `field` and keeps its code (`{ $filter: { name: { $in: 5 } } }`: `query.where.name.$in invalid_value` becomes `query.$filter.name.$in invalid_value`). The same body under `where` already answered `invalid_type` at `query.where.$and`, and still does.

No other spelling changes. A wrong-kind value under `$expand`, `populate`, `$top`, `top`, `$skip`, `skip`, `$select`, `select`, `$orderby`, `sort`, `$search`, `$searchFields` or `$count` is answered, exactly as before, either by that key's own transport-member declaration before the fold (already at the key the caller sent) or by the fold itself. A refusal the fold raises itself (two spellings in conflict, a page-window string that is no count, a filter array that cannot be lowered) still sits at the canonical slot and quotes the sent spelling in its message: `{ $top: 'abc' }` still answers `query.limit invalid_value`. A filter value the transport lowering reshapes first (the `FilterArray` sugar) keeps its canonical path, because the rest of the path describes the lowered value. A caller parsing `QueryWithTransportSchema` or `FindDataRequestSchema` directly sees the same move on `issue.path`. The accept set does not change: every body that parsed still parses, and every body that was refused is still refused.

`@objectstack/rest` and `@objectstack/runtime`: tests only. Four work-calendar organization rules are pinned at the data doors, and the query door's aliased-slot refusal is pinned on both doors. Nothing these packages publish changes.
