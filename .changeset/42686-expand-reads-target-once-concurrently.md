---
'@objectstack/objectql': patch
---

perf(objectql): `$expand` reads each target object once, and every target at the same time

Clause-②: no
Metadata-protocol: none

A read that expands several reference fields used to resolve them one after another, awaiting one full read of the target object per field. Fields that point at the same object (an owner, a reviewer and a watcher list, all `sys_user`) read that object once each. A record page's follow-up request expands the reference fields of every related list, so it paid dozens of reads in series.

The engine now reads once for every field that asks the same target the same question (the same filter, projection, order and nested expand), over the union of their ids, and runs the reads of different targets concurrently. The exception is a read inside a transaction: there every read carries the same transaction handle, and a driver may not run two operations on one handle at once (MongoDB refuses parallel operations inside one transaction), so the reads of different targets run one after another, as before. Each read still goes through the engine's own read path with the expansion marker, so the referenced object's permission, row-level and field-level rules judge the merged batch row by row as they judged each field's batch: a row the caller may not read stays a bare id, and a masked field stays masked. A failed read still leaves the bare ids of every field it served.

Nothing an author or API caller writes changes, and the expanded answer is the same.
