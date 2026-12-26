---
"@objectstack/objectql": patch
---

The check that runs before a delete, for records that still point at the deleted one, reads only the id and the reference of each such record instead of its whole row. What it refuses, the count it gives and its message are unchanged.

Clause-②: no
Metadata-protocol: none
