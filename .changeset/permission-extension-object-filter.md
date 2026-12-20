---
'@objectstack/rest': patch
---

fix(rest): ?object= on /meta/permission_extension filters by the keys of objects, like permission

Clause-②: no
Metadata-protocol: none

`GET /api/v1/meta/permission_extension?object=NAME` now narrows the list to the adjustments whose own `objects` entries name `NAME` (or the `'*'` wildcard), read exactly as the `permission` list reads a permission set. The set an adjustment names in `extend` is not read. Before, the parameter was admitted and ignored on this list, so it answered every adjustment.
