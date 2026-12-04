---
'@objectstack/spec': patch
---

fix(spec): a list page's or a related list's `columns` array that mixes field names and column objects is refused with a sentence that names the mix

Clause-②: no
Metadata-protocol: none

A list page's own `interfaceConfig.columns` and a `record:related_list` element's `columns` take one spelling per list, as a list view's `columns` does: every entry a field name (`['name', 'amount']`), or every entry a column object (`[{ field: 'name' }, { field: 'amount', width: 120 }]`). A mixed array such as `['name', { field: 'amount' }]` was already refused, and still is, but the refusal read only `Invalid input`, with a branch detail such as `columns.0: expected string, received object` that sounds as if column objects were not allowed. Both now answer with the list view's sentence: the array mixes the two spellings, and the fix is to write the plain entries as objects too (`'name'` becomes `{ field: 'name' }`). Every array that parsed before still parses, and every other `columns` refusal reads as before.
