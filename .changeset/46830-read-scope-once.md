---
"@objectstack/objectql": patch
---

Clause-②: no
Metadata-protocol: none

A report over records read through their parent (`sharingModel: 'controlled_by_parent'`) no longer applies the reader's read scope twice in one statement. The analytics service and the security middleware each add it, and SQLite builds every copy of its `IN (SELECT …)` in full, so a person without View All paid for the same list twice, on each report. The engine now keeps the first copy and leaves an identical one out. The records a person reads do not change, on any database.
