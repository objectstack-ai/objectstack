---
"@objectstack/driver-turso": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

On a remote Turso datasource, a column name is one quoted name in every statement the driver builds, whatever characters it holds: in a sort, a projection, a filter, an insert, an update and an upsert's conflict target. A dropped table's name is quoted the same way, and a sort direction is always ascending or descending. No name that worked before is refused, and the statement for a plainly named column is unchanged.
