---
'@objectstack/driver-sql': patch
---

fix(driver-sql): the column map of an external object is applied to the whole row at once

Clause-②: no
Metadata-protocol: none

GHSA-vp75-486p-363f. Every field of an external object carries the value of the remote column that `external.columnMap` names for it. The whole row is computed once, from the row the remote table answered, so the order of the map's entries does not matter and a remote column may be spelled as another field, for example `columnMap: { alpha: 'beta', beta: 'alpha' }`.

This holds for every call that answers rows: a read, and the row that a create, an update or an upsert answers with. Nothing to change in the metadata, and the stored rows are not touched.
