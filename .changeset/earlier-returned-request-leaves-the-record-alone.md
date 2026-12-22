---
'@objectstack/plugin-approvals': patch
---

fix(approvals): an approval that ends without approving leaves the record to another approval that opened on it since

Clause-②: no
Metadata-protocol: none

When a request is rejected, recalled or closed because its run ended, the record's values stay as they are if another approval opened on the record after this approval began, and that one was approved or is still open. If the other one was itself rejected or recalled, or there is none, the record is put back, as before. A returned request that is closed writes its status field only where no newer approval writes the same one; a pending request writes its own.
