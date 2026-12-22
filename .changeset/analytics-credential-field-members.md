---
'@objectstack/service-analytics': patch
---

fix(service-analytics)!: the analytics doors judge a credential-typed field by the data door's rule

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the answer of a query door, whose refused request has no rewritten form -->

**BREAKING** for a query or dataset that names a `secret` or `password` field as a dimension, a time dimension, a measure's input, an order key or in a filter — as the field compared (an empty list included), as the `{ $field }` another field is compared with, or inside a condition on a related record — directly or through a lookup. It is refused `400 INVALID_FIELD`, naming the object and the field: the answer `POST /api/v1/data/:object/query` gives for the same field (ADR-0100). The rule holds for every caller, on `/analytics/query`, `/analytics/sql`, `/analytics/dataset/query`, its batch form, a draft preview and the MCP dataset tools.

- A `{ $field }` comparand is judged like every other field a query names: one that names an `internal: true` field, or a field the caller may not read, is refused with that field's own answer.
- A condition on a related record (`{ owner: { region: 'NA' } }`), through any reference field (`lookup`, `master_detail`, `user`, `tree`), asks the related object's API exposure first, as the data door does, then the caller's read grant on it, so one on an object the API does not serve is refused with that object's own answer.
- A draft preview reads a dataset's filters as the published dataset does: a filter key is the object's field even when a dimension or measure shares its name, and a filter the published dataset refuses is refused in the preview. A preview that filtered on such a key could show other numbers than the published dataset.
- Still served: a count over the object, every other field, and a has-a-value check on the credential field in a filter (`{ pin: null }`, `$null`, `$exists`, `$empty`).
- A saved dataset that names such a field keeps loading and answers its other members. Selecting the member, or any query of a dataset whose own `filter` compares the field, is refused naming the field, and `list_datasets` leaves the member out. Point the member at another field, or make the filter a has-a-value check.
