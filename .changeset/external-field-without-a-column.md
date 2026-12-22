---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a field of an external object never stands for a remote column that is mapped to another field

Clause-②: yes (narrowing) — narrowed: a filter, a group, a distinct or a write on an external field whose remote column `external.columnMap` gives to another field is refused
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value changes and no stored row is rewritten; what narrows is the driver's answer for a field the map leaves without a remote column, and the fix is one entry in the object's own `external.columnMap` -->

GHSA-vp75-486p-363f. A field that `external.columnMap` names no column for stands for the remote column of its own name. When the map gives that column to another field, the field has no remote column. A filter, a group or a distinct over it is then refused (400), as for any column the remote table does not have, and a write that names it is refused with `INVALID_FIELD` (400) before it stores anything.

To use such a field, name its own remote column in `external.columnMap`. Otherwise remove it from the object.
