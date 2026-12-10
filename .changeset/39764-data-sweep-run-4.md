---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(spec): a query refusal inside an aliased slot names the key the caller sent, with the right code

Clause-②: no
Metadata-protocol: none

A data query that sends a slot under a transport spelling (`$filter`, `filter`, `filters`, `$expand`, `populate`, `$top`, and the other aliases of a query slot) and carries a wrong-kind value inside it is still refused `400 VALIDATION_FAILED`. Two things in the refusal's `fields[]` entry change:

- `field` names the key the caller sent, not the canonical slot it folds onto. FROM: `query.where.$and` for `{ $filter: { $and: 42 } }`. TO: `query.$filter.$and`.
- `code` is `invalid_type`, since the value is present. FROM: `required`. TO: `invalid_type`. The same body under `where` already answered `invalid_type` at `query.where.$and`, and still does.

A value the transport lowering reshapes first (the `FilterArray` sugar, a sort record, a numeric page-window string) keeps its canonical path, because the rest of the path describes the lowered value. The accept set does not change: every body that parsed still parses, and every body that was refused is still refused.

`@objectstack/rest` and `@objectstack/runtime`: tests only. Four work-calendar organization rules are pinned at the data doors, and the query door's aliased-slot refusal is pinned on both doors. Nothing these packages publish changes.
