---
'@objectstack/spec': patch
---

fix(spec): a list view `columns` array that mixes field names and column objects is refused with a sentence that names the mix

Clause-②: no
Metadata-protocol: none

A list view's `columns` takes one spelling per list: every entry a field name (`['name', 'amount']`), or every entry a column object (`[{ field: 'name' }, { field: 'amount', width: 120 }]`). A mixed array such as `['name', { field: 'amount' }]` was already refused, and still is, but the refusal read `columns.0: Invalid input: expected string, received object`, which sounds as if column objects were not allowed. The refusal at `columns` now says that the array mixes the two spellings and how to fix it: write the plain entries as objects too (`'name'` becomes `{ field: 'name' }`). Every array that parsed before still parses, and every other `columns` refusal reads as before.
