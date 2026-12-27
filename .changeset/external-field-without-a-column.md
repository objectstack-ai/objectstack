---
'@objectstack/driver-sql': patch
---

fix(driver-sql)!: a field of an external object never stands for a remote column that is mapped to another field

Clause-②: yes (narrowing) — narrowed: a filter, a group, a distinct or a write on an external field whose remote column `external.columnMap` gives to another field is refused
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or accepted value changes and no stored row is rewritten; what narrows is the driver's answer for a field the map leaves without a remote column, and the fix is one entry in the object's own `external.columnMap` -->

GHSA-vp75-486p-363f. A field that `external.columnMap` names no column for stands for the remote column of its own name. When the map gives that column to another field, the field has no remote column. A filter, a group or a distinct over it is then refused (400), as for any column the remote table does not have. A write that names it, or that finds its rows by it, is refused (400, `INVALID_FIELD` where the field is written) and stores nothing. A read presents the column under the field the map gives it to, and under no other.

SQLite, MySQL and SQL Server resolve a column name without regard to case, so there the map is matched that way when a row is read and when a filter or a write names a field. PostgreSQL and Oracle match it exactly. Spell a column in the map as the remote table does: `distinct` on SQLite and the answer of a create on MySQL still look the column up by the map's own spelling.

To use such a field, name its own remote column in `external.columnMap`, or take the entry of the other field out. A field the object declares can also be removed. This includes the built-in `id`: an object whose map gives the remote `id` column to another field can no longer create a record, nor update, delete or upsert one by its id, until the entry is taken out or `id` is mapped to a key column of its own.
