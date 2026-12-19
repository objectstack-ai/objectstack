---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: the item face says not deletable at an unrelated package's row that declares `overrides`, as its delete is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or public export changes; what narrows is the deletable flag a read reports at one address, to the verdict the delete door already gives there -->

**BREAKING** narrowing of a display answer: the read envelope's `deletable`, at one address. No write changes.

A package stores a row of an item another package ships, and the row's body declares `overrides` of that package, while the storing package is no pair of the shipper and has no claim on it. A read of the item addressed to the storing package (`GET /api/v1/meta/:type/:name?package=...`, the by-name and the layered read) used to report `deletable: true`. The delete addressed there is refused `403 NOT_OVERRIDABLE` and keeps the row, because the delete door judges that row as a customization of the shipped item, never the package's own item. The read now reports `deletable: false` for the types whose overlay does not merge at read (`flow`, `action`, `hook`, `webhook`, `mapping`, `connector`, `analytics_cube`, `agent`), so `lock` reads `no-delete` there. Where the overlay merges at read, the delete removes the row as repair and the read still says `deletable: true`.

Unchanged: a package's own item beside an item of the same name a package it has no claim on ships (no `overrides` in its row) still reads editable and deletable at its address, and its save and delete land; a read naming no package; `editable`, which stays the verdict the save door gives a body sent to that address.
